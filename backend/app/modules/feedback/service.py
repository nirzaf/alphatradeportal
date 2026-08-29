from __future__ import annotations

import hashlib
import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING, cast

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.feedback.artifacts import canonicalize_screenshot
from app.modules.feedback.diagnostics import canonicalize_diagnostics
from app.modules.feedback.models import FeedbackAttachment, FeedbackEntry
from app.modules.feedback.schemas import (
    FeedbackCategory,
    FeedbackSource,
    FeedbackStatus,
    FeedbackSubmissionIn,
    FeedbackSubmissionOut,
    ScreenshotCaptureFailureCode,
)
from app.modules.notifications.public import queue_email
from app.platform.auth.identity import AuthenticatedUser
from app.platform.concurrency import run_cpu_bound
from app.platform.observability.observability import log_event
from app.platform.settings.config import Settings
from app.platform.storage.object_storage import delete_storage_object, put_storage_object

if TYPE_CHECKING:
    from app.modules.buyers.public import User

    FeedbackSubmitter = AuthenticatedUser | User
else:
    FeedbackSubmitter = AuthenticatedUser


def _feedback_url(settings: Settings, feedback_id: int) -> str | None:
    base = settings.super_admin_portal_url.strip().rstrip("/")
    if not base.startswith(("http://", "https://")):
        return None
    return f"{base}/?section=feedback&feedbackId={feedback_id}"


def _http_error(code: str) -> HTTPException:
    status_code = (
        status.HTTP_503_SERVICE_UNAVAILABLE
        if code == "ARTIFACT_STORAGE_UNAVAILABLE"
        else status.HTTP_422_UNPROCESSABLE_CONTENT
    )
    return HTTPException(
        status_code=status_code,
        detail={"code": code, "message": "Feedback attachments could not be accepted."},
    )


async def create_feedback(
    db: AsyncSession,
    submitter: FeedbackSubmitter,
    source_portal: FeedbackSource,
    body: FeedbackSubmissionIn,
    app_settings: Settings,
    *,
    diagnostics_raw: bytes,
    screenshot_raw: bytes | None,
    screenshot_failure_code: ScreenshotCaptureFailureCode | None,
    client_release_sha: str | None,
    request_id: str | None,
) -> FeedbackEntry:
    if not diagnostics_raw:
        raise _http_error("DIAGNOSTICS_REQUIRED")
    if len(diagnostics_raw) > app_settings.feedback_diagnostics_max_bytes:
        raise _http_error("DIAGNOSTICS_TOO_LARGE")
    if screenshot_raw is None and screenshot_failure_code not in {
        "SCREENSHOT_CAPTURE_UNSUPPORTED",
        "SCREENSHOT_CAPTURE_FAILED",
    }:
        raise _http_error("SCREENSHOT_REQUIRED")
    if screenshot_raw is not None and screenshot_failure_code:
        raise _http_error("SCREENSHOT_INVALID")

    entry = FeedbackEntry(
        source_portal=source_portal,
        category=body.category,
        subject=body.subject,
        message=body.message,
        page_path=body.page_path,
        status="new",
        submitter_user_id=submitter.id,
        submitter_auth_user_id_snapshot=submitter.auth_user_id,
        submitter_name_snapshot=submitter.contact_name,
        submitter_email_snapshot=submitter.email,
        submitter_role_snapshot=submitter.role,
        submitter_business_name_snapshot=submitter.business_name,
        artifact_status="diagnostics_only" if screenshot_raw is None else "complete",
        screenshot_capture_failure_code=screenshot_failure_code,
        client_release_sha=(client_release_sha or "unknown")[:128],
    )
    db.add(entry)
    await db.flush()
    created_at = entry.created_at or datetime.now(timezone.utc)
    uploaded: list[str] = []
    try:
        diagnostic_bytes, document, event_count, error_count = await run_cpu_bound(
            canonicalize_diagnostics,
            diagnostics_raw,
            source_portal=source_portal,
            request_id=request_id,
            submitter_user_id=submitter.id,
            server_release_sha=app_settings.release_sha,
            feedback_created_at=created_at,
            max_bytes=app_settings.feedback_diagnostics_max_bytes,
        )
        if len(diagnostic_bytes) > app_settings.feedback_diagnostics_max_bytes:
            raise _http_error("DIAGNOSTICS_TOO_LARGE")
        entry.diagnostic_event_count = event_count
        entry.diagnostic_error_count = error_count
        entry.diagnostics_schema_version = document.schemaVersion
        diagnostic_key = f"feedback/{entry.id}/{uuid.uuid4()}/diagnostics.json"
        if not await put_storage_object(
            diagnostic_bytes,
            diagnostic_key,
            bucket=app_settings.feedback_storage_bucket,
            content_type="application/json",
        ):
            raise _http_error("ARTIFACT_STORAGE_UNAVAILABLE")
        uploaded.append(diagnostic_key)
        diagnostic_filename = f"feedback-{entry.id}-diagnostics.json"
        diagnostic_sha256 = hashlib.sha256(diagnostic_bytes).hexdigest()
        db.add(
            FeedbackAttachment(
                feedback_id=entry.id,
                kind="diagnostics",
                bucket_name=app_settings.feedback_storage_bucket,
                object_key=diagnostic_key,
                filename=diagnostic_filename,
                mime_type="application/json",
                size_bytes=len(diagnostic_bytes),
                sha256=diagnostic_sha256,
            )
        )

        if screenshot_raw is not None:
            screenshot = await run_cpu_bound(
                canonicalize_screenshot,
                screenshot_raw,
                upload_max_bytes=app_settings.feedback_screenshot_upload_max_bytes,
                stored_max_bytes=app_settings.feedback_screenshot_stored_max_bytes,
            )
            screenshot_key = f"feedback/{entry.id}/{uuid.uuid4()}/screenshot.webp"
            if not await put_storage_object(
                screenshot.content,
                screenshot_key,
                bucket=app_settings.feedback_storage_bucket,
                content_type=screenshot.mime_type,
            ):
                raise _http_error("ARTIFACT_STORAGE_UNAVAILABLE")
            uploaded.append(screenshot_key)
            db.add(
                FeedbackAttachment(
                    feedback_id=entry.id,
                    kind="screenshot",
                    bucket_name=app_settings.feedback_storage_bucket,
                    object_key=screenshot_key,
                    filename=f"feedback-{entry.id}-screenshot.webp",
                    mime_type=screenshot.mime_type,
                    size_bytes=len(screenshot.content),
                    sha256=screenshot.sha256,
                    width=screenshot.width,
                    height=screenshot.height,
                )
            )

        await queue_email(
            db,
            "feedback-notification",
            app_settings.feedback_notification_email,
            {
                "name": "Administrator",
                "feedbackId": str(entry.id),
                "submittedAt": created_at.isoformat(),
                "sourcePortal": source_portal,
                "category": body.category,
                "status": entry.status,
                "subject": body.subject,
                "message": body.message,
                "submitterName": submitter.contact_name,
                "submitterEmail": submitter.email or "",
                "submitterRole": submitter.role,
                "submitterUserId": str(submitter.id),
                "businessName": submitter.business_name,
                "pagePath": body.page_path or "",
                "screenshotStatus": "captured" if screenshot_raw is not None else "not available",
                "diagnosticsStatus": "captured",
                "diagnosticEventCount": str(event_count),
                "clientReleaseSha": entry.client_release_sha or "unknown",
                "url": _feedback_url(app_settings, entry.id) or "",
                "_attachments": [
                    {
                        "bucket": app_settings.feedback_storage_bucket,
                        "objectKey": diagnostic_key,
                        "filename": diagnostic_filename,
                        "contentType": "application/json",
                        "sizeBytes": len(diagnostic_bytes),
                        "sha256": diagnostic_sha256,
                    }
                ],
            },
            entity_type="feedback",
            entity_id=entry.id,
            language="en",
        )
    except HTTPException:
        for key in uploaded:
            await delete_storage_object(key, app_settings.feedback_storage_bucket)
        raise
    except ValueError as exc:
        for key in uploaded:
            await delete_storage_object(key, app_settings.feedback_storage_bucket)
        raise _http_error(str(exc)) from exc
    except Exception as exc:
        for key in uploaded:
            await delete_storage_object(key, app_settings.feedback_storage_bucket)
        log_event(
            action="feedback.submission_failed",
            status=503,
            level="WARN",
            component="feedback",
            error_type=type(exc).__name__,
            message="Feedback submission failed",
        )
        raise _http_error("FEEDBACK_SUBMISSION_FAILED") from exc
    log_event(
        action="feedback.submitted",
        status=201,
        component="feedback",
        feedback_id=entry.id,
        source_portal=source_portal,
        submitter_user_id=submitter.id,
        artifact_status=entry.artifact_status,
        diagnostic_event_count=entry.diagnostic_event_count,
        message="Portal feedback accepted",
    )
    return entry


def to_submission_out(entry: FeedbackEntry) -> FeedbackSubmissionOut:
    source_portal = cast(FeedbackSource, entry.source_portal)
    category = cast(FeedbackCategory, entry.category)
    status_value = cast(FeedbackStatus, entry.status)
    return FeedbackSubmissionOut(
        id=entry.id,
        sourcePortal=source_portal,
        category=category,
        subject=entry.subject,
        status=status_value,
        createdAt=entry.created_at,
    )


__all__ = ["create_feedback", "to_submission_out"]

from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated, Literal, cast

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.feedback.models import FeedbackAttachment, FeedbackEntry
from app.modules.feedback.schemas import (
    FeedbackAttachmentOut,
    FeedbackCategory,
    FeedbackDetail,
    FeedbackListItem,
    FeedbackListOut,
    FeedbackSource,
    FeedbackStatus,
    FeedbackUpdateIn,
)
from app.platform.auth.access import RecentSuperAdmin, SuperAdmin
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.database.search import LIKE_ESCAPE, contains_pattern
from app.platform.observability import audit as audit_service
from app.platform.settings.config import settings
from app.platform.storage.object_storage import delete_storage_object, read_storage_object

router = APIRouter(prefix="/api/v1/super-admin/feedback", tags=["super-admin-feedback"])


def _list_item(entry: FeedbackEntry) -> FeedbackListItem:
    return FeedbackListItem(
        id=entry.id,
        sourcePortal=cast(FeedbackSource, entry.source_portal),
        category=cast(FeedbackCategory, entry.category),
        subject=entry.subject,
        status=cast(FeedbackStatus, entry.status),
        submitterName=entry.submitter_name_snapshot,
        submitterEmail=entry.submitter_email_snapshot,
        submitterBusinessName=entry.submitter_business_name_snapshot,
        createdAt=entry.created_at,
        updatedAt=entry.updated_at,
    )


def _detail(
    entry: FeedbackEntry, attachments: list[FeedbackAttachment] | None = None
) -> FeedbackDetail:
    item = _list_item(entry)
    return FeedbackDetail(
        **item.model_dump(),
        message=entry.message,
        pagePath=entry.page_path,
        submitterUserId=entry.submitter_user_id,
        submitterAuthUserId=entry.submitter_auth_user_id_snapshot,
        submitterRole=entry.submitter_role_snapshot,
        internalNotes=entry.internal_notes,
        resolvedAt=entry.resolved_at,
        resolvedByUserId=entry.resolved_by_user_id,
        artifactStatus=getattr(entry, "artifact_status", "legacy_missing") or "legacy_missing",
        screenshotCaptureFailureCode=getattr(entry, "screenshot_capture_failure_code", None),
        clientReleaseSha=getattr(entry, "client_release_sha", None),
        diagnosticEventCount=getattr(entry, "diagnostic_event_count", 0) or 0,
        diagnosticErrorCount=getattr(entry, "diagnostic_error_count", 0) or 0,
        diagnosticsSchemaVersion=getattr(entry, "diagnostics_schema_version", None),
        attachments=[
            FeedbackAttachmentOut(
                id=item.id,
                kind=cast(Literal["screenshot", "diagnostics"], item.kind),
                filename=item.filename,
                mimeType=item.mime_type,
                sizeBytes=item.size_bytes,
                sha256=item.sha256,
                width=item.width,
                height=item.height,
                createdAt=item.created_at,
            )
            for item in (attachments or [])
        ],
    )


@router.get("", response_model=FeedbackListOut)
async def list_feedback(
    db: Annotated[AsyncSession, Depends(get_db)],
    super_admin: SuperAdmin,
    page: int = Query(1, ge=1),
    limit: int = Query(25, ge=1, le=100),
    status_filter: FeedbackStatus | None = Query(default=None, alias="status"),
    source_portal: FeedbackSource | None = None,
    category: FeedbackCategory | None = None,
    search: str | None = Query(default=None, max_length=190),
    date_from: datetime | None = None,
    date_to: datetime | None = None,
) -> FeedbackListOut:
    filters = []
    if status_filter:
        filters.append(FeedbackEntry.status == status_filter)
    if source_portal:
        filters.append(FeedbackEntry.source_portal == source_portal)
    if category:
        filters.append(FeedbackEntry.category == category)
    if search and search.strip():
        term = contains_pattern(search.strip())
        filters.append(
            or_(
                FeedbackEntry.subject.ilike(term, escape=LIKE_ESCAPE),
                FeedbackEntry.message.ilike(term, escape=LIKE_ESCAPE),
                FeedbackEntry.submitter_name_snapshot.ilike(term, escape=LIKE_ESCAPE),
                FeedbackEntry.submitter_email_snapshot.ilike(term, escape=LIKE_ESCAPE),
                FeedbackEntry.submitter_business_name_snapshot.ilike(term, escape=LIKE_ESCAPE),
            )
        )
    if date_from:
        filters.append(FeedbackEntry.created_at >= date_from)
    if date_to:
        filters.append(FeedbackEntry.created_at <= date_to)
    where = tuple(filters)
    total = int(
        (
            await db.execute(select(func.count()).select_from(FeedbackEntry).where(*where))
        ).scalar_one()
    )
    rows = (
        (
            await db.execute(
                select(FeedbackEntry)
                .where(*where)
                .order_by(FeedbackEntry.created_at.desc(), FeedbackEntry.id.desc())
                .offset((page - 1) * limit)
                .limit(limit)
            )
        )
        .scalars()
        .all()
    )
    return FeedbackListOut(
        items=[_list_item(row) for row in rows],
        page=page,
        limit=limit,
        totalCount=total,
        nextPage=page + 1 if page * limit < total else None,
    )


@router.get("/{feedback_id}", response_model=FeedbackDetail)
async def get_feedback(
    feedback_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    _: SuperAdmin,
) -> FeedbackDetail:
    entry = await db.get(FeedbackEntry, feedback_id)
    if not entry:
        raise HTTPException(status_code=404, detail="FEEDBACK_NOT_FOUND")
    attachments = (
        (
            await db.execute(
                select(FeedbackAttachment)
                .where(FeedbackAttachment.feedback_id == feedback_id)
                .order_by(FeedbackAttachment.id)
            )
        )
        .scalars()
        .all()
    )
    return _detail(entry, list(attachments))


@router.patch("/{feedback_id}", response_model=FeedbackDetail)
async def update_feedback(
    feedback_id: int,
    body: FeedbackUpdateIn,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> FeedbackDetail:
    entry = (
        await db.execute(
            select(FeedbackEntry).where(FeedbackEntry.id == feedback_id).with_for_update()
        )
    ).scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="FEEDBACK_NOT_FOUND")
    previous_status = entry.status
    previous_notes_present = bool(entry.internal_notes)
    if "status" in body.model_fields_set:
        new_status = body.status
        if new_status is not None:
            entry.status = new_status
        if new_status == "resolved":
            entry.resolved_at = datetime.now(timezone.utc)
            entry.resolved_by_user_id = super_admin.id
        else:
            entry.resolved_at = None
            entry.resolved_by_user_id = None
    if "internal_notes" in body.model_fields_set:
        entry.internal_notes = body.internal_notes
    entry.updated_at = datetime.now(timezone.utc)
    await audit_service.record_event(
        db,
        event_type="super_admin_feedback_updated",
        actor_id=super_admin.id,
        target_type="feedback",
        target_id=str(entry.id),
        previous={
            "status": previous_status,
            "internal_notes": "present" if previous_notes_present else "absent",
        },
        new={
            "status": entry.status,
            "internal_notes": "present" if entry.internal_notes else "absent",
        },
        reason="Super Admin updated feedback",
        request_id=request.headers.get("x-correlation-id") or request.headers.get("x-request-id"),
        ip_address=request.client.host if request.client else None,
        user_agent=None,
    )
    attachments = (
        (
            await db.execute(
                select(FeedbackAttachment)
                .where(FeedbackAttachment.feedback_id == feedback_id)
                .order_by(FeedbackAttachment.id)
            )
        )
        .scalars()
        .all()
    )
    return _detail(entry, list(attachments))


@router.delete("/{feedback_id}", status_code=204)
async def delete_feedback(
    feedback_id: int,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    super_admin: RecentSuperAdmin,
) -> Response:
    entry = (
        await db.execute(
            select(FeedbackEntry).where(FeedbackEntry.id == feedback_id).with_for_update()
        )
    ).scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="FEEDBACK_NOT_FOUND")
    attachments = (
        (
            await db.execute(
                select(FeedbackAttachment).where(FeedbackAttachment.feedback_id == feedback_id)
            )
        )
        .scalars()
        .all()
    )
    for attachment in attachments:
        if not await delete_storage_object(attachment.object_key, attachment.bucket_name):
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "FEEDBACK_ARTIFACT_DELETE_FAILED",
                    "message": "Feedback artifacts could not be deleted.",
                },
            )
    await audit_service.record_event(
        db,
        event_type="super_admin_feedback_deleted",
        actor_id=super_admin.id,
        target_type="feedback",
        target_id=str(feedback_id),
        previous={"status": entry.status, "attachment_count": len(attachments)},
        reason="Super Admin deleted feedback",
        request_id=request.headers.get("x-request-id") or request.headers.get("x-correlation-id"),
        user_agent=None,
    )
    await db.delete(entry)
    return Response(status_code=204)


@router.get("/{feedback_id}/attachments/{attachment_id}")
async def get_feedback_attachment(
    feedback_id: int,
    attachment_id: int,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    super_admin: SuperAdmin,
) -> Response:
    attachment = (
        await db.execute(
            select(FeedbackAttachment).where(
                FeedbackAttachment.id == attachment_id,
                FeedbackAttachment.feedback_id == feedback_id,
            )
        )
    ).scalar_one_or_none()
    if attachment is None:
        raise HTTPException(status_code=404, detail="FEEDBACK_ATTACHMENT_NOT_FOUND")
    try:
        content, _ = await read_storage_object(
            attachment.object_key,
            bucket=attachment.bucket_name,
            max_bytes=settings.feedback_screenshot_stored_max_bytes
            if attachment.kind == "screenshot"
            else settings.feedback_diagnostics_max_bytes,
        )
    except Exception as exc:
        raise HTTPException(status_code=404, detail="FEEDBACK_ATTACHMENT_UNAVAILABLE") from exc
    await audit_service.record_event(
        db,
        event_type="super_admin_feedback_attachment_accessed",
        actor_id=super_admin.id,
        target_type="feedback",
        target_id=feedback_id,
        new={"attachment_kind": attachment.kind},
        request_id=request.headers.get("x-request-id") or request.headers.get("x-correlation-id"),
        user_agent=None,
    )
    filename = f"feedback-{feedback_id}-{'screenshot.webp' if attachment.kind == 'screenshot' else 'diagnostics.json'}"
    disposition = "inline" if attachment.kind == "screenshot" else "attachment"
    content_type = (
        attachment.mime_type
        if attachment.kind == "screenshot"
        else "application/json; charset=utf-8"
    )
    headers = {
        "Cache-Control": "private, no-store",
        "Pragma": "no-cache",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": f'{disposition}; filename="{filename}"',
        "Content-Type": content_type,
    }
    return Response(content=content, headers=headers)

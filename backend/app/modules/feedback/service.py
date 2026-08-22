from __future__ import annotations

from datetime import datetime, timezone
from urllib.parse import urlsplit

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.modules.feedback.models import FeedbackEntry
from app.modules.feedback.schemas import FeedbackSubmissionIn
from app.modules.notifications.public import queue_email
from app.platform.observability.observability import log_event
from app.platform.settings.config import Settings


def _feedback_url(settings: Settings, feedback_id: int) -> str | None:
    base = settings.super_admin_portal_url.strip().rstrip("/")
    parsed = urlsplit(base)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    return f"{base}/?section=feedback&feedbackId={feedback_id}"


async def create_feedback(
    db: AsyncSession,
    submitter: User,
    source_portal: str,
    body: FeedbackSubmissionIn,
    app_settings: Settings,
) -> FeedbackEntry:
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
    )
    db.add(entry)
    await db.flush()

    await queue_email(
        db,
        "feedback-notification",
        app_settings.feedback_notification_email,
        {
            "feedbackId": str(entry.id),
            "submittedAt": datetime.now(timezone.utc).isoformat(),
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
            "url": _feedback_url(app_settings, entry.id) or "",
        },
        entity_type="feedback",
        entity_id=entry.id,
        language="en",
    )
    log_event(
        action="feedback.submitted",
        status=201,
        component="feedback",
        feedback_id=entry.id,
        source_portal=source_portal,
        category=body.category,
        submitter_user_id=submitter.id,
        message="Portal feedback accepted",
    )
    return entry


def to_submission_out(entry: FeedbackEntry):
    from app.modules.feedback.schemas import FeedbackSubmissionOut

    return FeedbackSubmissionOut(
        id=entry.id,
        sourcePortal=entry.source_portal,
        category=entry.category,
        subject=entry.subject,
        status=entry.status,
        createdAt=entry.created_at,
    )

"""Transactional email outbox (spec §11.2).

Business emails are enqueued inside the same DB transaction as the business
change, so order creation never fails because SMTP is down. Delivery is
best-effort immediate with retry tracking (max 5 attempts).
"""
from datetime import datetime, timezone
import logging
import time
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.email_outbox import EmailOutbox
from app.security.observability import get_context, log_event
from app.security.redaction import redact_text
from app.services.mail_service import send_business_mail

MAX_ATTEMPTS = 5
logger = logging.getLogger("alphatrade.outbox")


async def backlog_snapshot(
    db: AsyncSession,
    *,
    job_id: str | None = None,
    job_type: str | None = None,
    attempt: int | None = None,
) -> dict[str, int | bool]:
    """Return queue depth and emit a structured warning above safe thresholds."""
    from app.config import settings

    pending = (
        await db.execute(select(func.count()).select_from(EmailOutbox).where(EmailOutbox.status == "pending"))
    ).scalar_one()
    failed = (
        await db.execute(select(func.count()).select_from(EmailOutbox).where(EmailOutbox.status == "failed"))
    ).scalar_one()
    warning = pending >= settings.outbox_pending_warning_threshold or failed >= settings.outbox_failed_warning_threshold
    payload = {
        "service": "backend",
        "event": "email_outbox_backlog",
        "pending": int(pending),
        "failed": int(failed),
        "warning": warning,
    }
    log_event(
        action="email.outbox.backlog",
        status=200,
        level="WARN" if warning else "INFO",
        message="Email outbox backlog snapshot",
        status_code=200,
        job_id=job_id,
        job_type=job_type,
        attempt=attempt,
        event="email_outbox_backlog",
        pending=int(pending),
        failed=int(failed),
        warning=warning,
    )
    return payload


async def queue_email(
    db: AsyncSession,
    template: str,
    recipient: str | None,
    data: dict[str, Any],
    *,
    entity_type: str | None = None,
    entity_id: str | int | None = None,
    job_id: str | None = None,
    job_type: str | None = None,
    attempt: int | None = None,
) -> EmailOutbox | None:
    if not recipient:
        return None

    trace_start = time.perf_counter()
    context = get_context()
    entry = EmailOutbox(
        template=template,
        recipient=recipient,
        data_json=data,
        status="pending",
        retry_count=0,
        correlation_id=job_id or context.correlation_id,
        request_id=context.request_id,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
    )
    db.add(entry)
    log_event(
        action="email.outbox.queued",
        status=200,
        level="INFO",
        status_code=200,
        message="Email queued for delivery",
        job_id=job_id or context.correlation_id,
        job_type=job_type,
        attempt=attempt,
        template=template,
        entity_type=entity_type,
        entity_id=entity_id,
        template_recipient=recipient,
        duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
    )
    return entry


async def try_deliver(
    entry: EmailOutbox,
    *,
    job_id: str | None = None,
    job_type: str | None = None,
    attempt: int | None = None,
) -> bool:
    """Attempt delivery once; update entry status/retry count in place."""
    trace_start = time.perf_counter()
    attempt_id = job_id or entry.correlation_id
    log_event(
        action="email.delivery.started",
        status=200,
        level="DEBUG",
        status_code=200,
        message="Email outbox delivery attempt started",
        job_id=attempt_id,
        job_type=job_type or "outbox_delivery",
        attempt=attempt,
        template=entry.template,
        entity_type=entry.entity_type,
        entity_id=entry.entity_id,
        recipient=entry.recipient,
    )
    try:
        await send_business_mail(entry.template, entry.recipient, entry.data_json or {})
        entry.status = "sent"
        entry.sent_at = datetime.now(timezone.utc)
        entry.last_error = None
        log_event(
            action="email.delivery.sent",
            status=200,
            level="INFO",
            status_code=200,
            message="Email sent",
            job_id=attempt_id,
            job_type=job_type or "outbox_delivery",
            attempt=attempt,
            outbox_id=entry.id,
            entity_type=entry.entity_type,
            entity_id=entry.entity_id,
            recipient=entry.recipient,
            duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
        )
        return True
    except Exception as exc:  # noqa: BLE001 - outbox must absorb mailer failures
        entry.retry_count += 1
        entry.last_error = redact_text(str(exc))[:2000]
        entry.status = "failed" if entry.retry_count >= MAX_ATTEMPTS else "pending"
        log_event(
            action="email.delivery.failed",
            status=500 if entry.retry_count >= MAX_ATTEMPTS else 200,
            level="WARN" if entry.retry_count < MAX_ATTEMPTS else "ERROR",
            status_code=500 if entry.retry_count >= MAX_ATTEMPTS else 200,
            message="Email delivery failed",
            job_id=attempt_id,
            job_type=job_type or "outbox_delivery",
            attempt=attempt,
            template=entry.template,
            outbox_id=entry.id,
            entity_type=entry.entity_type,
            entity_id=entry.entity_id,
            recipient=entry.recipient,
            retry_count=entry.retry_count,
            error=str(exc),
            duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
        )
        return False


async def flush_pending(db: AsyncSession, max_items: int = 20) -> int:
    """Deliver pending outbox entries (called by the background loop and maintenance)."""
    trace_start = time.perf_counter()
    context = get_context()
    job_id = context.correlation_id
    log_event(
        action="email.outbox.process_started",
        status=200,
        level="DEBUG",
        status_code=200,
        message="Email outbox flush started",
        job_id=job_id,
        job_type="outbox_flush",
        max_items=max_items,
    )
    result = await db.execute(
        select(EmailOutbox)
        .where(EmailOutbox.status == "pending", EmailOutbox.retry_count < MAX_ATTEMPTS)
        .order_by(EmailOutbox.created_at.asc())
        .limit(max_items)
        .with_for_update(skip_locked=True)
    )
    entries = result.scalars().all()
    sent = 0
    for entry in entries:
        if await try_deliver(entry, job_id=job_id, job_type="outbox_delivery"):
            sent += 1
    log_event(
        action="email.outbox.process_completed",
        status=200,
        level="INFO",
        status_code=200,
        message="Email outbox flush completed",
        job_id=job_id,
        job_type="outbox_flush",
        sent=sent,
        checked=len(entries),
        duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
    )
    return sent


async def queue_and_try_send(
    db: AsyncSession,
    template: str,
    recipient: str | None,
    data: dict[str, Any],
    *,
    entity_type: str | None = None,
    entity_id: str | int | None = None,
) -> None:
    """Enqueue and attempt immediate delivery; failures stay pending for retry."""
    entry = await queue_email(
        db, template, recipient, data, entity_type=entity_type, entity_id=entity_id
    )
    if entry is None:
        return
    await try_deliver(entry)

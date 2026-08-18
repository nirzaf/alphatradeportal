"""Transactional email outbox (spec §11.2).

Emails are queued inside request transactions and drained by background workers.
"""
from datetime import datetime, timedelta, timezone
import time
from typing import Any

from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import async_session
from app.modules.notifications.email_outbox import EmailOutbox
from app.platform.observability.observability import get_context, log_event
from app.platform.observability.redaction import redact_text
from app.platform.email.service import send_business_mail

MAX_ATTEMPTS = 5
STALE_PROCESSING_MINUTES = 10
RETRY_BASE_SECONDS = 15
RETRY_MAX_SECONDS = 300


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _next_attempt_at(retry_count: int, now: datetime | None = None) -> datetime:
    delay = min(RETRY_MAX_SECONDS, RETRY_BASE_SECONDS * (2 ** max(retry_count - 1, 0)))
    return (now or _utcnow()) + timedelta(seconds=delay)


async def backlog_snapshot(
    db: AsyncSession,
    *,
    job_id: str | None = None,
    job_type: str | None = None,
    attempt: int | None = None,
) -> dict[str, int | bool]:
    """Return queue depth and emit a structured warning above safe thresholds."""
    from app.platform.settings.config import settings

    pending = (
        await db.execute(select(func.count()).select_from(EmailOutbox).where(EmailOutbox.status == "pending"))
    ).scalar_one()
    failed = (
        await db.execute(select(func.count()).select_from(EmailOutbox).where(EmailOutbox.status == "failed"))
    ).scalar_one()
    processing = (
        await db.execute(select(func.count()).select_from(EmailOutbox).where(EmailOutbox.status == "processing"))
    ).scalar_one()
    warning = pending >= settings.outbox_pending_warning_threshold or failed >= settings.outbox_failed_warning_threshold
    payload = {
        "service": "backend",
        "event": "email_outbox_backlog",
        "pending": int(pending),
        "failed": int(failed),
        "processing": int(processing),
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
        processing=int(processing),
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
        entry.sent_at = _utcnow()
        entry.last_error = None
        entry.claimed_at = None
        entry.next_attempt_at = None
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
        entry.claimed_at = None
        entry.next_attempt_at = None if entry.status == "failed" else _next_attempt_at(entry.retry_count)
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


async def _recover_stale_processing_rows(
    *,
    stale_minutes: int = STALE_PROCESSING_MINUTES,
    job_id: str | None = None,
    attempt: int | None = None,
) -> int:
    threshold = _utcnow() - timedelta(minutes=stale_minutes)
    async with async_session() as session:
        reset_stmt = (
            update(EmailOutbox)
            .where(
                and_(
                    EmailOutbox.status == "processing",
                    EmailOutbox.claimed_at.is_not(None),
                    EmailOutbox.claimed_at < threshold,
                )
            )
            .values(status="pending", claimed_at=None, next_attempt_at=None)
            .returning(EmailOutbox.id)
        )
        rows = (await session.execute(reset_stmt)).scalars().all()
        await session.commit()
    recovered_count = len(rows)
    if recovered_count:
        log_event(
            action="email.outbox.recovered",
            status=200,
            level="WARN",
            status_code=200,
            message="Recovered stale outbox processing rows",
            job_id=job_id,
            job_type="outbox_recovery",
            attempt=attempt,
            recovered=recovered_count,
        )
    return recovered_count


async def _claim_pending_entries(
    *,
    max_items: int,
    job_id: str | None = None,
    attempt: int | None = None,
) -> list[int]:
    async with async_session() as session:
        candidate_stmt = (
            select(EmailOutbox.id)
            .where(
                EmailOutbox.status == "pending",
                EmailOutbox.retry_count < MAX_ATTEMPTS,
                or_(EmailOutbox.next_attempt_at.is_(None), EmailOutbox.next_attempt_at <= _utcnow()),
            )
            .order_by(EmailOutbox.created_at.asc())
            .limit(max_items)
            .with_for_update(skip_locked=True)
        )
        claim_stmt = (
            update(EmailOutbox)
            .where(EmailOutbox.id.in_(candidate_stmt))
            .values(status="processing", claimed_at=_utcnow())
            .returning(EmailOutbox.id)
        )
        claimed_rows = (await session.execute(claim_stmt)).scalars().all()
        await session.commit()

    claimed_ids = [int(row) for row in claimed_rows]
    if claimed_ids:
        log_event(
            action="email.outbox.claimed",
            status=200,
            level="DEBUG",
            status_code=200,
            message="Email outbox rows claimed for processing",
            job_id=job_id,
            job_type="outbox_delivery_claim",
            attempt=attempt,
            claimed=len(claimed_ids),
        )
    return claimed_ids


async def _deliver_claimed_row(
    entry_id: int,
    *,
    job_id: str | None = None,
    job_type: str | None = None,
    attempt: int | None = None,
) -> bool:
    async with async_session() as session:
        row = (
            await session.execute(
                select(EmailOutbox).where(EmailOutbox.id == entry_id)
            )
        ).scalar_one_or_none()
        if row is None:
            return False
        if row.status != "processing":
            return False

        trace_start = time.perf_counter()
        attempt_id = job_id or row.correlation_id
        log_event(
            action="email.delivery.started",
            status=200,
            level="DEBUG",
            status_code=200,
            message="Email outbox delivery attempt started",
            job_id=attempt_id,
            job_type=job_type or "outbox_delivery",
            attempt=attempt,
            template=row.template,
            entity_type=row.entity_type,
            entity_id=row.entity_id,
            recipient=row.recipient,
        )
        try:
            await send_business_mail(row.template, row.recipient, row.data_json or {})
            row.status = "sent"
            row.sent_at = _utcnow()
            row.last_error = None
            row.claimed_at = None
            row.next_attempt_at = None
            row.retry_count = row.retry_count or 0
            session.add(row)
            await session.commit()
            log_event(
                action="email.delivery.sent",
                status=200,
                level="INFO",
                status_code=200,
                message="Email sent",
                job_id=attempt_id,
                job_type=job_type or "outbox_delivery",
                attempt=attempt,
                outbox_id=row.id,
                entity_type=row.entity_type,
                entity_id=row.entity_id,
                recipient=row.recipient,
                duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
            )
            return True
        except Exception as exc:  # noqa: BLE001 - outbox must absorb mailer failures
            row.retry_count = (row.retry_count or 0) + 1
            row.last_error = redact_text(str(exc))[:2000]
            row.status = "failed" if row.retry_count >= MAX_ATTEMPTS else "pending"
            row.claimed_at = None
            row.next_attempt_at = None if row.status == "failed" else _next_attempt_at(row.retry_count)
            session.add(row)
            await session.commit()
            log_event(
                action="email.delivery.failed",
                status=500 if row.retry_count >= MAX_ATTEMPTS else 200,
                level="WARN" if row.retry_count < MAX_ATTEMPTS else "ERROR",
                status_code=500 if row.retry_count >= MAX_ATTEMPTS else 200,
                message="Email delivery failed",
                job_id=attempt_id,
                job_type=job_type or "outbox_delivery",
                attempt=attempt,
                template=row.template,
                outbox_id=row.id,
                entity_type=row.entity_type,
                entity_id=row.entity_id,
                recipient=row.recipient,
                retry_count=row.retry_count,
                error=str(exc),
                duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
            )
            return False


async def flush_pending(db: AsyncSession, max_items: int = 20) -> int:
    """Deliver pending outbox entries (called by the background loop and maintenance)."""
    trace_start = time.perf_counter()
    context = get_context()
    job_id = context.correlation_id
    attempt = 0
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
    recovered = await _recover_stale_processing_rows(job_id=job_id, attempt=attempt)
    claimed_ids = await _claim_pending_entries(max_items=max_items, job_id=job_id, attempt=attempt)
    sent = 0
    for entry_id in claimed_ids:
        attempt += 1
        if await _deliver_claimed_row(entry_id, job_id=job_id, job_type="outbox_delivery", attempt=attempt):
            sent += 1

    if claimed_ids:
        await backlog_snapshot(db, job_id=job_id, job_type="outbox_flush", attempt=attempt)
    log_event(
        action="email.outbox.process_completed",
        status=200,
        level="INFO",
        status_code=200,
        message="Email outbox flush completed",
        job_id=job_id,
        job_type="outbox_flush",
        sent=sent,
        checked=len(claimed_ids),
        recovered=recovered,
        duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
    )
    return sent

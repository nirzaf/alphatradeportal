"""Transactional email outbox (spec §11.2).

Emails are queued inside request transactions and drained by background workers.
"""

import asyncio
import json
import re
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

from sqlalchemy import and_, case, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.sms_outbox import SmsOutbox
from app.platform.database.database import async_session
from app.platform.email.service import send_business_mail
from app.platform.observability.observability import context as observability_context
from app.platform.observability.observability import get_context, log_event, new_correlation_id
from app.platform.observability.redaction import redact_text
from app.platform.sms.service import send_transactional_sms

MAX_ATTEMPTS = 5
STALE_PROCESSING_MINUTES = 10
RETRY_BASE_SECONDS = 15
RETRY_MAX_SECONDS = 300
STALE_CLAIM_ERROR = "Delivery claim expired before completion"
_CORRELATION_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$")


@dataclass(frozen=True, slots=True)
class ClaimedEmail:
    id: int
    template: str
    recipient: str
    data_json: str
    retry_count: int
    entity_type: str | None
    entity_id: str | None
    correlation_id: str | None
    request_id: str | None
    claimed_at: datetime
    claim_token: str


@dataclass(frozen=True, slots=True)
class ClaimedSms:
    id: int
    recipient: str
    message: str
    purpose: str
    retry_count: int
    entity_type: str | None
    entity_id: str | None
    correlation_id: str | None
    claimed_at: datetime
    claim_token: str


def _safe_correlation_id(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    candidate = value.strip()
    return candidate if _CORRELATION_ID_RE.fullmatch(candidate) else None


async def _send_mail_with_delivery_key(
    template: str, recipient: str, data: dict[str, Any], delivery_key: str
) -> None:
    try:
        await send_business_mail(template, recipient, data, delivery_key=delivery_key)
    except TypeError as error:
        # Test doubles and older platform adapters may still expose the
        # three-argument contract. Production's adapter always accepts keys.
        if "delivery_key" not in str(error):
            raise
        await send_business_mail(template, recipient, data)


async def _send_sms_with_delivery_key(
    recipient: str, message: str, purpose: str, delivery_key: str
) -> None:
    try:
        await send_transactional_sms(recipient, message, purpose, delivery_key=delivery_key)
    except TypeError as error:
        if "delivery_key" not in str(error):
            raise
        await send_transactional_sms(recipient, message, purpose)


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
) -> dict[str, int | float | bool | None]:
    """Return queue depth and emit a structured warning above safe thresholds."""
    from app.platform.settings.config import settings

    email_counts = (
        await db.execute(
            select(
                func.count().filter(EmailOutbox.status == "pending"),
                func.count().filter(EmailOutbox.status == "failed"),
                func.count().filter(EmailOutbox.status == "processing"),
                func.count().filter(
                    (EmailOutbox.status == "pending") & (EmailOutbox.retry_count > 0)
                ),
                func.min(EmailOutbox.created_at).filter(EmailOutbox.status == "pending"),
            ).select_from(EmailOutbox)
        )
    ).one()
    sms_counts = (
        await db.execute(
            select(
                func.count().filter(SmsOutbox.status == "pending"),
                func.count().filter(SmsOutbox.status == "failed"),
                func.count().filter(SmsOutbox.status == "processing"),
                func.count().filter((SmsOutbox.status == "pending") & (SmsOutbox.retry_count > 0)),
                func.min(SmsOutbox.created_at).filter(SmsOutbox.status == "pending"),
            ).select_from(SmsOutbox)
        )
    ).one()
    pending, failed, processing, retrying = (int(value or 0) for value in email_counts[:4])
    sms_pending, sms_failed, sms_processing, sms_retrying = (
        int(value or 0) for value in sms_counts[:4]
    )
    now = _utcnow()

    def pending_age(value: datetime | None) -> float | None:
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return round(max(0.0, (now - value).total_seconds()), 2)

    oldest_pending_age_seconds = pending_age(email_counts[4])
    sms_oldest_pending_age_seconds = pending_age(sms_counts[4])
    warning = (
        pending + sms_pending >= settings.outbox_pending_warning_threshold
        or failed + sms_failed >= settings.outbox_failed_warning_threshold
    )
    payload = {
        "service": "backend",
        "event": "email_outbox_backlog",
        "pending": pending,
        "failed": failed,
        "processing": processing,
        "retrying": retrying,
        "oldest_pending_age_seconds": oldest_pending_age_seconds,
        "sms_pending": sms_pending,
        "sms_failed": sms_failed,
        "sms_processing": sms_processing,
        "sms_retrying": sms_retrying,
        "sms_oldest_pending_age_seconds": sms_oldest_pending_age_seconds,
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
        pending=pending,
        failed=failed,
        processing=processing,
        retrying=retrying,
        oldest_pending_age_seconds=oldest_pending_age_seconds,
        sms_pending=sms_pending,
        sms_failed=sms_failed,
        sms_processing=sms_processing,
        sms_retrying=sms_retrying,
        sms_oldest_pending_age_seconds=sms_oldest_pending_age_seconds,
        warning=warning,
    )
    return payload


async def queue_email(
    db: AsyncSession,
    template: str,
    recipient: str | None,
    data: dict[str, Any],
    *,
    language: str | None = None,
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
    payload = dict(data)
    if language in {"en", "si", "ta"}:
        payload.setdefault("language", language)
    entry = EmailOutbox(
        template=template,
        recipient=recipient,
        data_json=payload,
        status="pending",
        next_attempt_at=_utcnow(),
        retry_count=0,
        correlation_id=_safe_correlation_id(context.correlation_id) or _safe_correlation_id(job_id),
        request_id=_safe_correlation_id(context.request_id)
        or _safe_correlation_id(context.correlation_id),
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
        job_id=_safe_correlation_id(context.correlation_id) or _safe_correlation_id(job_id),
        job_type=job_type,
        attempt=attempt,
        template=template,
        entity_type=entity_type,
        entity_id=entity_id,
        template_recipient=recipient,
        duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
    )
    return entry


async def queue_sms(
    db: AsyncSession,
    recipient: str | None,
    message: str,
    purpose: str = "order-approval",
    *,
    language: str | None = None,
    entity_type: str | None = None,
    entity_id: str | int | None = None,
    job_id: str | None = None,
    job_type: str | None = None,
    attempt: int | None = None,
) -> SmsOutbox | None:
    if not recipient or not message:
        return None

    trace_start = time.perf_counter()
    context = get_context()
    entry = SmsOutbox(
        recipient=recipient.strip(),
        message=message.strip(),
        purpose=purpose,
        language=language if language in {"en", "si", "ta"} else None,
        status="pending",
        next_attempt_at=_utcnow(),
        retry_count=0,
        correlation_id=job_id or context.correlation_id,
        request_id=context.request_id,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
    )
    db.add(entry)
    log_event(
        action="sms.outbox.queued",
        status=200,
        level="INFO",
        status_code=200,
        message="SMS queued for delivery",
        job_id=job_id or context.correlation_id,
        job_type=job_type,
        attempt=attempt,
        purpose=purpose,
        entity_type=entity_type,
        entity_id=entity_id,
        duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
    )
    return entry


async def try_deliver_sms(
    entry: SmsOutbox,
    *,
    job_id: str | None = None,
    job_type: str | None = None,
    attempt: int | None = None,
) -> bool:
    """Attempt SMS delivery once; update entry status/retry count in place."""
    trace_start = time.perf_counter()
    attempt_id = job_id or entry.correlation_id
    delivery_attempt = int(entry.retry_count or 0) + 1
    log_event(
        action="sms.delivery.started",
        status=200,
        level="DEBUG",
        status_code=200,
        message="SMS outbox delivery attempt started",
        job_id=attempt_id,
        job_type=job_type or "sms_delivery",
        attempt=delivery_attempt,
        batch_position=attempt,
        purpose=entry.purpose,
        entity_type=entry.entity_type,
        entity_id=entry.entity_id,
    )
    try:
        await _send_sms_with_delivery_key(
            entry.recipient,
            entry.message,
            entry.purpose,
            f"sms-outbox:{entry.id}",
        )
        entry.status = "sent"
        entry.sent_at = _utcnow()
        entry.last_error = None
        entry.claimed_at = None
        entry.claim_token = None
        entry.next_attempt_at = None
        log_event(
            action="sms.delivery.sent",
            status=200,
            level="INFO",
            status_code=200,
            message="SMS sent",
            job_id=attempt_id,
            job_type=job_type or "sms_delivery",
            attempt=delivery_attempt,
            batch_position=attempt,
            outbox_id=entry.id,
            entity_type=entry.entity_type,
            entity_id=entry.entity_id,
            duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
        )
        return True
    except Exception as exc:  # noqa: BLE001
        entry.retry_count += 1
        entry.last_error = redact_text(str(exc))[:2000]
        entry.status = "failed" if entry.retry_count >= MAX_ATTEMPTS else "pending"
        entry.claimed_at = None
        entry.claim_token = None
        entry.next_attempt_at = (
            None if entry.status == "failed" else _next_attempt_at(entry.retry_count)
        )
        log_event(
            action="sms.delivery.failed",
            status=500 if entry.retry_count >= MAX_ATTEMPTS else 200,
            level="WARN" if entry.retry_count < MAX_ATTEMPTS else "ERROR",
            status_code=500 if entry.retry_count >= MAX_ATTEMPTS else 200,
            message="SMS delivery failed",
            job_id=attempt_id,
            job_type=job_type or "sms_delivery",
            attempt=delivery_attempt,
            batch_position=attempt,
            outbox_id=entry.id,
            entity_type=entry.entity_type,
            entity_id=entry.entity_id,
            retry_count=entry.retry_count,
            error=redact_text(str(exc))[:2000],
            duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
        )
        return False


async def try_deliver(
    entry: EmailOutbox,
    *,
    job_id: str | None = None,
    job_type: str | None = None,
    attempt: int | None = None,
) -> bool:
    """Attempt delivery once; update entry status/retry count in place."""
    trace_start = time.perf_counter()
    worker_cycle_id = _safe_correlation_id(job_id) or new_correlation_id()
    entry_correlation_id = _safe_correlation_id(entry.correlation_id) or worker_cycle_id
    entry_request_id = _safe_correlation_id(entry.request_id) or entry_correlation_id
    attempt_id = entry_correlation_id
    delivery_attempt = int(entry.retry_count or 0) + 1
    log_event(
        action="email.delivery.started",
        status=200,
        level="DEBUG",
        status_code=200,
        message="Email outbox delivery attempt started",
        job_id=attempt_id,
        job_type=job_type or "outbox_delivery",
        attempt=delivery_attempt,
        batch_position=attempt,
        template=entry.template,
        entity_type=entry.entity_type,
        entity_id=entry.entity_id,
        recipient=entry.recipient,
    )
    try:
        # Keep the compatibility helper on the same provider-call trace as
        # the claimed-row path. Production drains claimed rows, but tests and
        # older adapters may still call this direct delivery helper.
        with observability_context(
            correlation_id=entry_correlation_id,
            request_id=entry_request_id,
            parent_correlation_id=worker_cycle_id
            if worker_cycle_id != entry_correlation_id
            else None,
        ):
            if entry.template == "staff-low-stock":
                from app.modules.notifications.low_stock_email import send_selected_admin_alert

                eligible = entry.entity_type == "low_stock" and await send_selected_admin_alert(
                    entry.entity_id,
                    entry.recipient,
                    entry.data_json or {},
                    f"email-outbox:{entry.id}",
                    _send_mail_with_delivery_key,
                )
                if not eligible:
                    entry.status = "failed"
                    entry.last_error = "LOW_STOCK_RECIPIENT_INELIGIBLE"
                    entry.claimed_at = None
                    entry.claim_token = None
                    entry.next_attempt_at = None
                    return False
            else:
                await _send_mail_with_delivery_key(
                    entry.template,
                    entry.recipient,
                    entry.data_json or {},
                    f"email-outbox:{entry.id}",
                )
        entry.status = "sent"
        entry.sent_at = _utcnow()
        entry.last_error = None
        entry.claimed_at = None
        entry.claim_token = None
        entry.next_attempt_at = None
        log_event(
            action="email.delivery.sent",
            status=200,
            level="INFO",
            status_code=200,
            message="Email sent",
            job_id=attempt_id,
            job_type=job_type or "outbox_delivery",
            attempt=delivery_attempt,
            batch_position=attempt,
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
        entry.claim_token = None
        entry.next_attempt_at = (
            None if entry.status == "failed" else _next_attempt_at(entry.retry_count)
        )
        log_event(
            action="email.delivery.failed",
            status=500 if entry.retry_count >= MAX_ATTEMPTS else 200,
            level="WARN" if entry.retry_count < MAX_ATTEMPTS else "ERROR",
            status_code=500 if entry.retry_count >= MAX_ATTEMPTS else 200,
            message="Email delivery failed",
            job_id=attempt_id,
            job_type=job_type or "outbox_delivery",
            attempt=delivery_attempt,
            batch_position=attempt,
            template=entry.template,
            outbox_id=entry.id,
            entity_type=entry.entity_type,
            entity_id=entry.entity_id,
            recipient=entry.recipient,
            retry_count=entry.retry_count,
            error=redact_text(str(exc))[:2000],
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
    recovered_at = _utcnow()
    async with async_session() as session:
        next_retry_count = EmailOutbox.retry_count + 1
        terminal = next_retry_count >= MAX_ATTEMPTS
        reset_stmt = (
            update(EmailOutbox)
            .where(
                and_(
                    EmailOutbox.status == "processing",
                    EmailOutbox.claimed_at.is_not(None),
                    EmailOutbox.claimed_at < threshold,
                )
            )
            .values(
                status=case((terminal, "failed"), else_="pending"),
                retry_count=next_retry_count,
                last_error=STALE_CLAIM_ERROR,
                claimed_at=None,
                claim_token=None,
                next_attempt_at=case((terminal, None), else_=recovered_at),
            )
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
) -> list[ClaimedEmail]:
    now = _utcnow()
    async with async_session() as session:
        candidate_stmt = (
            select(EmailOutbox)
            .where(
                EmailOutbox.status == "pending",
                EmailOutbox.retry_count < MAX_ATTEMPTS,
                EmailOutbox.next_attempt_at <= now,
            )
            .order_by(
                EmailOutbox.next_attempt_at.asc(),
                EmailOutbox.created_at.asc(),
                EmailOutbox.id.asc(),
            )
            .limit(max_items)
            .with_for_update(skip_locked=True)
        )
        rows = (await session.execute(candidate_stmt)).scalars().all()
        claimed_rows: list[ClaimedEmail] = []
        for row in rows:
            claim_token = str(uuid4())
            row.status = "processing"
            row.claimed_at = now
            row.claim_token = claim_token
            claimed_rows.append(
                ClaimedEmail(
                    id=int(row.id),
                    template=row.template,
                    recipient=row.recipient,
                    data_json=json.dumps(
                        row.data_json or {}, separators=(",", ":"), ensure_ascii=False
                    ),
                    retry_count=int(row.retry_count or 0),
                    entity_type=row.entity_type,
                    entity_id=row.entity_id,
                    correlation_id=row.correlation_id,
                    request_id=row.request_id,
                    claimed_at=now,
                    claim_token=claim_token,
                )
            )
        await session.commit()

    if claimed_rows:
        log_event(
            action="email.outbox.claimed",
            status=200,
            level="DEBUG",
            status_code=200,
            message="Email outbox rows claimed for processing",
            job_id=job_id,
            job_type="outbox_delivery_claim",
            attempt=attempt,
            claimed=len(claimed_rows),
        )
    return claimed_rows


async def _finalize_email_claim(
    entry: ClaimedEmail,
    error: Exception | None,
) -> bool:
    retry_count = entry.retry_count + (1 if error else 0)
    status = "sent" if error is None else ("failed" if retry_count >= MAX_ATTEMPTS else "pending")
    values: dict[str, Any] = {
        "status": status,
        "retry_count": retry_count,
        "last_error": None if error is None else redact_text(str(error))[:2000],
        "sent_at": _utcnow() if error is None else None,
        "claimed_at": None,
        "claim_token": None,
        "next_attempt_at": None if status in {"sent", "failed"} else _next_attempt_at(retry_count),
    }
    async with async_session() as session:
        finalized_id = (
            await session.execute(
                update(EmailOutbox)
                .where(
                    EmailOutbox.id == entry.id,
                    EmailOutbox.status == "processing",
                    EmailOutbox.claim_token == entry.claim_token,
                )
                .values(**values)
                .returning(EmailOutbox.id)
            )
        ).scalar_one_or_none()
        await session.commit()
    return finalized_id is not None


async def _release_email_claim(entry: ClaimedEmail) -> None:
    async with async_session() as session:
        await session.execute(
            update(EmailOutbox)
            .where(
                EmailOutbox.id == entry.id,
                EmailOutbox.status == "processing",
                EmailOutbox.claim_token == entry.claim_token,
            )
            .values(status="pending", claimed_at=None, claim_token=None, next_attempt_at=_utcnow())
        )
        await session.commit()


async def _suppress_low_stock_email_claim(entry: ClaimedEmail) -> None:
    async with async_session() as session:
        await session.execute(
            update(EmailOutbox)
            .where(
                EmailOutbox.id == entry.id,
                EmailOutbox.status == "processing",
                EmailOutbox.claim_token == entry.claim_token,
            )
            .values(
                status="failed",
                last_error="LOW_STOCK_RECIPIENT_INELIGIBLE",
                claimed_at=None,
                claim_token=None,
                next_attempt_at=None,
            )
        )
        await session.commit()


async def _deliver_claimed_row(
    entry: ClaimedEmail,
    *,
    job_id: str | None = None,
    job_type: str | None = None,
    batch_position: int | None = None,
) -> bool:
    trace_start = time.perf_counter()
    worker_cycle_id = _safe_correlation_id(job_id) or new_correlation_id()
    entry_correlation_id = _safe_correlation_id(entry.correlation_id) or worker_cycle_id
    entry_request_id = _safe_correlation_id(entry.request_id) or entry_correlation_id
    provider_error: Exception | None = None
    with observability_context(
        correlation_id=entry_correlation_id,
        request_id=entry_request_id,
        parent_correlation_id=worker_cycle_id if worker_cycle_id != entry_correlation_id else None,
    ):
        log_event(
            action="email.delivery.started",
            status=200,
            level="DEBUG",
            message="Email outbox delivery attempt started",
            job_id=entry_correlation_id,
            worker_cycle_id=worker_cycle_id,
            job_type=job_type or "outbox_delivery",
            attempt=entry.retry_count + 1,
            batch_position=batch_position,
            template=entry.template,
            entity_type=entry.entity_type,
            entity_id=entry.entity_id,
            claim_to_send_ms=round((_utcnow() - entry.claimed_at).total_seconds() * 1000, 2),
        )
        try:
            if entry.template == "staff-low-stock":
                from app.modules.notifications.low_stock_email import send_selected_admin_alert

                eligible = entry.entity_type == "low_stock" and await send_selected_admin_alert(
                    entry.entity_id,
                    entry.recipient,
                    json.loads(entry.data_json),
                    f"email-outbox:{entry.id}",
                    _send_mail_with_delivery_key,
                )
                if not eligible:
                    await _suppress_low_stock_email_claim(entry)
                    log_event(
                        action="email.delivery.suppressed",
                        status=200,
                        level="INFO",
                        message="Low-stock recipient no longer eligible",
                        outbox_id=entry.id,
                    )
                    return False
            else:
                await _send_mail_with_delivery_key(
                    entry.template,
                    entry.recipient,
                    json.loads(entry.data_json),
                    f"email-outbox:{entry.id}",
                )
        except asyncio.CancelledError:
            await asyncio.shield(_release_email_claim(entry))
            raise
        except Exception as exc:  # noqa: BLE001 - durable outbox records the failure
            provider_error = exc

        finalized = await _finalize_email_claim(entry, provider_error)
        if not finalized:
            log_event(
                action="email.delivery.claim_lost",
                status=409,
                level="WARN",
                message="Email result ignored because claim ownership changed",
                outbox_id=entry.id,
            )
            return False
        retry_count = entry.retry_count + (1 if provider_error else 0)
        log_event(
            action="email.delivery.sent" if provider_error is None else "email.delivery.failed",
            status=200 if provider_error is None or retry_count < MAX_ATTEMPTS else 500,
            level="INFO"
            if provider_error is None
            else ("WARN" if retry_count < MAX_ATTEMPTS else "ERROR"),
            message="Email sent" if provider_error is None else "Email delivery failed",
            job_id=entry_correlation_id,
            worker_cycle_id=worker_cycle_id,
            job_type=job_type or "outbox_delivery",
            attempt=entry.retry_count + 1,
            batch_position=batch_position,
            template=entry.template,
            outbox_id=entry.id,
            entity_type=entry.entity_type,
            entity_id=entry.entity_id,
            retry_count=retry_count,
            error=redact_text(str(provider_error))[:2000] if provider_error else None,
            provider_latency_ms=round((time.perf_counter() - trace_start) * 1000, 2),
        )
        return provider_error is None


async def _recover_stale_sms_processing_rows(
    *,
    stale_minutes: int = STALE_PROCESSING_MINUTES,
    job_id: str | None = None,
    attempt: int | None = None,
) -> int:
    threshold = _utcnow() - timedelta(minutes=stale_minutes)
    recovered_at = _utcnow()
    async with async_session() as session:
        next_retry_count = SmsOutbox.retry_count + 1
        terminal = next_retry_count >= MAX_ATTEMPTS
        reset_stmt = (
            update(SmsOutbox)
            .where(
                and_(
                    SmsOutbox.status == "processing",
                    SmsOutbox.claimed_at.is_not(None),
                    SmsOutbox.claimed_at < threshold,
                )
            )
            .values(
                status=case((terminal, "failed"), else_="pending"),
                retry_count=next_retry_count,
                last_error=STALE_CLAIM_ERROR,
                claimed_at=None,
                claim_token=None,
                next_attempt_at=case((terminal, None), else_=recovered_at),
            )
            .returning(SmsOutbox.id)
        )
        rows = (await session.execute(reset_stmt)).scalars().all()
        await session.commit()
    recovered_count = len(rows)
    if recovered_count:
        log_event(
            action="sms.outbox.recovered",
            status=200,
            level="WARN",
            status_code=200,
            message="Recovered stale SMS outbox processing rows",
            job_id=job_id,
            job_type="outbox_recovery",
            attempt=attempt,
            recovered=recovered_count,
        )
    return recovered_count


async def _claim_pending_sms_entries(
    *,
    max_items: int,
    job_id: str | None = None,
    attempt: int | None = None,
) -> list[ClaimedSms]:
    now = _utcnow()
    async with async_session() as session:
        candidate_stmt = (
            select(SmsOutbox)
            .where(
                SmsOutbox.status == "pending",
                SmsOutbox.retry_count < MAX_ATTEMPTS,
                SmsOutbox.next_attempt_at <= now,
            )
            .order_by(
                SmsOutbox.next_attempt_at.asc(), SmsOutbox.created_at.asc(), SmsOutbox.id.asc()
            )
            .limit(max_items)
            .with_for_update(skip_locked=True)
        )
        rows = (await session.execute(candidate_stmt)).scalars().all()
        claimed_rows: list[ClaimedSms] = []
        for row in rows:
            claim_token = str(uuid4())
            row.status = "processing"
            row.claimed_at = now
            row.claim_token = claim_token
            claimed_rows.append(
                ClaimedSms(
                    id=int(row.id),
                    recipient=row.recipient,
                    message=row.message,
                    purpose=row.purpose,
                    retry_count=int(row.retry_count or 0),
                    entity_type=row.entity_type,
                    entity_id=row.entity_id,
                    correlation_id=row.correlation_id,
                    claimed_at=now,
                    claim_token=claim_token,
                )
            )
        await session.commit()

    if claimed_rows:
        log_event(
            action="sms.outbox.claimed",
            status=200,
            level="DEBUG",
            status_code=200,
            message="SMS outbox rows claimed for processing",
            job_id=job_id,
            job_type="outbox_delivery_claim",
            attempt=attempt,
            claimed=len(claimed_rows),
        )
    return claimed_rows


async def _finalize_sms_claim(entry: ClaimedSms, error: Exception | None) -> bool:
    retry_count = entry.retry_count + (1 if error else 0)
    status = "sent" if error is None else ("failed" if retry_count >= MAX_ATTEMPTS else "pending")
    async with async_session() as session:
        finalized_id = (
            await session.execute(
                update(SmsOutbox)
                .where(
                    SmsOutbox.id == entry.id,
                    SmsOutbox.status == "processing",
                    SmsOutbox.claim_token == entry.claim_token,
                )
                .values(
                    status=status,
                    retry_count=retry_count,
                    last_error=None if error is None else redact_text(str(error))[:2000],
                    sent_at=_utcnow() if error is None else None,
                    claimed_at=None,
                    claim_token=None,
                    next_attempt_at=None
                    if status in {"sent", "failed"}
                    else _next_attempt_at(retry_count),
                )
                .returning(SmsOutbox.id)
            )
        ).scalar_one_or_none()
        await session.commit()
    return finalized_id is not None


async def _release_sms_claim(entry: ClaimedSms) -> None:
    async with async_session() as session:
        await session.execute(
            update(SmsOutbox)
            .where(
                SmsOutbox.id == entry.id,
                SmsOutbox.status == "processing",
                SmsOutbox.claim_token == entry.claim_token,
            )
            .values(status="pending", claimed_at=None, claim_token=None, next_attempt_at=_utcnow())
        )
        await session.commit()


async def _deliver_claimed_sms_row(
    entry: ClaimedSms,
    *,
    job_id: str | None = None,
    job_type: str | None = None,
    batch_position: int | None = None,
) -> bool:
    trace_start = time.perf_counter()
    attempt_id = job_id or entry.correlation_id
    log_event(
        action="sms.delivery.started",
        status=200,
        level="DEBUG",
        message="SMS outbox delivery attempt started",
        job_id=attempt_id,
        job_type=job_type or "sms_delivery",
        attempt=entry.retry_count + 1,
        batch_position=batch_position,
        purpose=entry.purpose,
        entity_type=entry.entity_type,
        entity_id=entry.entity_id,
        claim_to_send_ms=round((_utcnow() - entry.claimed_at).total_seconds() * 1000, 2),
    )
    provider_error: Exception | None = None
    try:
        await _send_sms_with_delivery_key(
            entry.recipient,
            entry.message,
            entry.purpose,
            f"sms-outbox:{entry.id}",
        )
    except asyncio.CancelledError:
        await asyncio.shield(_release_sms_claim(entry))
        raise
    except Exception as exc:  # noqa: BLE001
        provider_error = exc
    finalized = await _finalize_sms_claim(entry, provider_error)
    if not finalized:
        log_event(
            action="sms.delivery.claim_lost",
            status=409,
            level="WARN",
            message="SMS result ignored because claim ownership changed",
            outbox_id=entry.id,
        )
        return False
    retry_count = entry.retry_count + (1 if provider_error else 0)
    log_event(
        action="sms.delivery.sent" if provider_error is None else "sms.delivery.failed",
        status=200 if provider_error is None or retry_count < MAX_ATTEMPTS else 500,
        level="INFO"
        if provider_error is None
        else ("WARN" if retry_count < MAX_ATTEMPTS else "ERROR"),
        message="SMS sent" if provider_error is None else "SMS delivery failed",
        job_id=attempt_id,
        job_type=job_type or "sms_delivery",
        attempt=entry.retry_count + 1,
        batch_position=batch_position,
        purpose=entry.purpose,
        outbox_id=entry.id,
        entity_type=entry.entity_type,
        entity_id=entry.entity_id,
        retry_count=retry_count,
        error=redact_text(str(provider_error))[:2000] if provider_error else None,
        provider_latency_ms=round((time.perf_counter() - trace_start) * 1000, 2),
    )
    return provider_error is None


async def flush_pending(max_items: int = 20) -> int:
    """Deliver committed outbox entries using short claim/finalize sessions."""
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
    recovered_sms = await _recover_stale_sms_processing_rows(job_id=job_id, attempt=attempt)
    claimed_emails = await _claim_pending_entries(
        max_items=max_items, job_id=job_id, attempt=attempt
    )
    claimed_sms = await _claim_pending_sms_entries(
        max_items=max_items, job_id=job_id, attempt=attempt
    )
    from app.platform.settings.config import settings

    email_semaphore = asyncio.Semaphore(settings.outbox_email_delivery_concurrency)
    sms_semaphore = asyncio.Semaphore(settings.outbox_sms_delivery_concurrency)

    async def deliver_email(entry: ClaimedEmail, batch_position: int) -> bool:
        async with email_semaphore:
            return await _deliver_claimed_row(
                entry,
                job_id=job_id,
                job_type="outbox_delivery",
                batch_position=batch_position,
            )

    async def deliver_sms(entry: ClaimedSms, batch_position: int) -> bool:
        async with sms_semaphore:
            return await _deliver_claimed_sms_row(
                entry,
                job_id=job_id,
                job_type="sms_delivery",
                batch_position=batch_position,
            )

    email_results, sms_results = await asyncio.gather(
        asyncio.gather(
            *(deliver_email(entry, index) for index, entry in enumerate(claimed_emails, start=1)),
            return_exceptions=True,
        ),
        asyncio.gather(
            *(
                deliver_sms(entry, len(claimed_emails) + index)
                for index, entry in enumerate(claimed_sms, start=1)
            ),
            return_exceptions=True,
        ),
    )
    sent = sum(result is True for result in (*email_results, *sms_results))
    log_event(
        action="email.outbox.process_completed",
        status=200,
        level="INFO",
        status_code=200,
        message="Email outbox flush completed",
        job_id=job_id,
        job_type="outbox_flush",
        sent=sent,
        checked=len(claimed_emails) + len(claimed_sms),
        recovered=recovered + recovered_sms,
        duration_ms=round((time.perf_counter() - trace_start) * 1000, 2),
    )
    return sent

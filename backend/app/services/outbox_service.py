"""Transactional email outbox (spec §11.2).

Business emails are enqueued inside the same DB transaction as the business
change, so order creation never fails because SMTP is down. Delivery is
best-effort immediate with retry tracking (max 5 attempts).
"""
from datetime import datetime, timezone
import json
import logging
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.email_outbox import EmailOutbox
from app.services.mail_service import send_business_mail
from app.security.redaction import redact_text

MAX_ATTEMPTS = 5
logger = logging.getLogger("alphatrade.outbox")


async def backlog_snapshot(db: AsyncSession) -> dict[str, int | bool]:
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
    (logger.warning if warning else logger.info)(json.dumps(payload))
    return payload


async def queue_email(
    db: AsyncSession,
    template: str,
    recipient: str | None,
    data: dict[str, Any],
    *,
    entity_type: str | None = None,
    entity_id: str | int | None = None,
) -> EmailOutbox | None:
    if not recipient:
        return None
    entry = EmailOutbox(
        template=template,
        recipient=recipient,
        data_json=data,
        status="pending",
        retry_count=0,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
    )
    db.add(entry)
    return entry


async def try_deliver(entry: EmailOutbox) -> bool:
    """Attempt delivery once; update entry status/retry count in place."""
    try:
        await send_business_mail(entry.template, entry.recipient, entry.data_json or {})
        entry.status = "sent"
        entry.sent_at = datetime.now(timezone.utc)
        entry.last_error = None
        return True
    except Exception as exc:  # noqa: BLE001 - outbox must absorb mailer failures
        entry.retry_count += 1
        entry.last_error = redact_text(str(exc))[:2000]
        entry.status = "failed" if entry.retry_count >= MAX_ATTEMPTS else "pending"
        return False


async def flush_pending(db: AsyncSession, max_items: int = 20) -> int:
    """Deliver pending outbox entries (called by the background loop and maintenance)."""
    result = await db.execute(
        select(EmailOutbox)
        .where(EmailOutbox.status == "pending", EmailOutbox.retry_count < MAX_ATTEMPTS)
        .order_by(EmailOutbox.created_at.asc())
        .limit(max_items)
        .with_for_update(skip_locked=True)
    )
    sent = 0
    for entry in result.scalars().all():
        if await try_deliver(entry):
            sent += 1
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

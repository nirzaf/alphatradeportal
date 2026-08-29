"""Bounded retention cleanup for provider mail lifecycle events."""

from datetime import datetime, timedelta, timezone
from typing import Any, cast

from sqlalchemy import delete, select
from sqlalchemy.engine import CursorResult
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.models import MailTransactionEvent


async def cleanup_mail_transaction_events(
    db: AsyncSession,
    *,
    retention_days: int,
    batch_size: int,
    now: datetime | None = None,
) -> int:
    """Delete one bounded batch of mail events older than the retention window.

    The caller owns the transaction boundary. Keeping this operation to one
    batch prevents a large retention sweep from holding one transaction open
    while also allowing the worker to commit each batch independently.
    """
    effective_now = now or datetime.now(timezone.utc)
    cutoff = effective_now - timedelta(days=retention_days)
    limit = max(1, batch_size)
    event_ids = (
        (
            await db.execute(
                select(MailTransactionEvent.id)
                .where(MailTransactionEvent.occurred_at < cutoff)
                .order_by(MailTransactionEvent.id)
                .limit(limit)
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )
    if not event_ids:
        return 0

    result = await db.execute(
        delete(MailTransactionEvent).where(MailTransactionEvent.id.in_(event_ids))
    )
    deleted = int(cast(CursorResult[Any], result).rowcount or 0)
    await db.flush()
    return deleted


delete_expired_mail_transaction_batch = cleanup_mail_transaction_events

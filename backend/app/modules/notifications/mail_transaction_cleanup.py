"""Bounded retention cleanup for provider mail lifecycle events."""

from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.models import MailTransactionEvent


async def cleanup_mail_transaction_events(
    db: AsyncSession,
    *,
    retention_days: int,
    batch_size: int,
    now: datetime | None = None,
) -> int:
    """Delete mail events older than the retention window in bounded batches."""
    effective_now = now or datetime.now(timezone.utc)
    cutoff = effective_now - timedelta(days=retention_days)
    limit = max(1, batch_size)
    deleted_total = 0

    while True:
        event_ids = (
            await db.execute(
                select(MailTransactionEvent.id)
                .where(MailTransactionEvent.occurred_at < cutoff)
                .order_by(MailTransactionEvent.id)
                .limit(limit)
                .with_for_update(skip_locked=True)
            )
        ).scalars().all()
        if not event_ids:
            return deleted_total

        result = await db.execute(
            delete(MailTransactionEvent).where(MailTransactionEvent.id.in_(event_ids))
        )
        deleted = int(result.rowcount or 0)
        deleted_total += deleted
        await db.flush()
        if deleted == 0:
            return deleted_total


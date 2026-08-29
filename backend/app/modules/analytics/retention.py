from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, cast

from sqlalchemy import delete, select
from sqlalchemy.engine import CursorResult
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.analytics.models import CatalogAnalyticsEvent


async def cleanup_catalog_analytics_batch(
    db: AsyncSession,
    *,
    retention_days: int,
    batch_size: int = 500,
    now: datetime | None = None,
) -> int:
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(days=retention_days)
    ids = (
        (
            await db.execute(
                select(CatalogAnalyticsEvent.id)
                .where(CatalogAnalyticsEvent.created_at < cutoff)
                .order_by(CatalogAnalyticsEvent.id)
                .limit(max(1, batch_size))
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )
    if not ids:
        return 0
    result = await db.execute(
        delete(CatalogAnalyticsEvent).where(CatalogAnalyticsEvent.id.in_(ids))
    )
    return int(cast(CursorResult[Any], result).rowcount or 0)

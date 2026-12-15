from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, cast

from sqlalchemy import delete, select, text
from sqlalchemy.engine import CursorResult
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.analytics.models import CatalogAnalyticsEvent
from app.modules.analytics.promotion_attribution import REFERRAL_STAGES


async def cleanup_catalog_analytics_batch(
    db: AsyncSession,
    *,
    retention_days: int,
    batch_size: int = 500,
    now: datetime | None = None,
) -> int:
    current = now or datetime.now(timezone.utc)
    cutoff = current - timedelta(days=retention_days)
    ids = (
        (
            await db.execute(
                select(CatalogAnalyticsEvent.id)
                .where(
                    (CatalogAnalyticsEvent.created_at < cutoff)
                    | (
                        CatalogAnalyticsEvent.event_type.in_(REFERRAL_STAGES)
                        & (CatalogAnalyticsEvent.created_at <= current - timedelta(days=30))
                    )
                )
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


async def cleanup_promotion_attribution_batch(db: AsyncSession, *, batch_size: int = 500) -> int:
    """Delete at most 500 rows per attribution table in one transaction."""
    limit = max(1, min(batch_size, 500))
    observations = await db.execute(
        text("""
        WITH expired AS (
            SELECT subject,observation_id FROM promotion_attribution_observations
            WHERE observed_at <= clock_timestamp()-INTERVAL '30 days'
            ORDER BY observed_at,subject,observation_id LIMIT :limit FOR UPDATE SKIP LOCKED
        )
        DELETE FROM promotion_attribution_observations o USING expired e
        WHERE o.subject=e.subject AND o.observation_id=e.observation_id
    """),
        {"limit": limit},
    )
    conversions = await db.execute(
        text("""
        WITH expired AS (
            SELECT id FROM promotion_attribution_conversions
            WHERE occurred_at <= clock_timestamp()-INTERVAL '30 days'
            ORDER BY occurred_at,id LIMIT :limit FOR UPDATE SKIP LOCKED
        )
        DELETE FROM promotion_attribution_conversions c USING expired e WHERE c.id=e.id
    """),
        {"limit": limit},
    )
    discards = await db.execute(
        text("""
        WITH expired AS (
            SELECT subject,observation_id FROM promotion_attribution_discards
            WHERE discarded_at <= clock_timestamp()-INTERVAL '30 days'
            ORDER BY discarded_at,subject,observation_id LIMIT :limit FOR UPDATE SKIP LOCKED
        )
        DELETE FROM promotion_attribution_discards d USING expired e
        WHERE d.subject=e.subject AND d.observation_id=e.observation_id
    """),
        {"limit": limit},
    )
    fences = await db.execute(
        text("""
        WITH expired AS (
            SELECT subject FROM promotion_consent_withdrawal_fences
            WHERE expires_at <= clock_timestamp()
            ORDER BY expires_at,subject LIMIT :limit FOR UPDATE SKIP LOCKED
        )
        DELETE FROM promotion_consent_withdrawal_fences f USING expired e
        WHERE f.subject=e.subject
    """),
        {"limit": limit},
    )
    return (
        int(cast(CursorResult[Any], observations).rowcount or 0)
        + int(cast(CursorResult[Any], conversions).rowcount or 0)
        + int(cast(CursorResult[Any], discards).rowcount or 0)
        + int(cast(CursorResult[Any], fences).rowcount or 0)
    )

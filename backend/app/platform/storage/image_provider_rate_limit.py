"""Database-backed global request-start throttling for capacity-limited image providers."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import DateTime, String, column, select, table, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.storage.image_provider_registry import image_provider_for_model

_rate_limits = table(
    "image_provider_rate_limits",
    column("provider", String),
    column("next_request_at", DateTime(timezone=True)),
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def reserve_image_provider_slot(
    db: AsyncSession,
    model: str,
    *,
    interval_seconds: int = 60,
) -> datetime | None:
    """Reserve an MAI request start, or return when the caller may retry.

    The row lock makes this limit global across product/media workers and host
    processes. The reservation is committed before provider I/O by the caller.
    """
    provider_definition = image_provider_for_model(model)
    if provider_definition.request_interval_seconds <= 0:
        return None
    provider = provider_definition.id
    now = _utcnow()
    await db.execute(
        pg_insert(_rate_limits)
        .values(provider=provider, next_request_at=now)
        .on_conflict_do_nothing(index_elements=[_rate_limits.c.provider])
    )
    row = (
        await db.execute(
            select(_rate_limits.c.next_request_at)
            .where(_rate_limits.c.provider == provider)
            .with_for_update()
        )
    ).scalar_one()
    available_at = row
    if available_at.tzinfo is None:
        available_at = available_at.replace(tzinfo=timezone.utc)
    if available_at > now:
        return available_at
    await db.execute(
        update(_rate_limits)
        .where(_rate_limits.c.provider == provider)
        .values(
            next_request_at=now
            + timedelta(seconds=max(provider_definition.request_interval_seconds, interval_seconds))
        )
    )
    return None

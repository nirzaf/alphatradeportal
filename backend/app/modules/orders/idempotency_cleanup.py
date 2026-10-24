"""Bounded retention cleanup for expired order-submission idempotency records."""

import asyncio
import time
from datetime import datetime, timezone
from typing import Any, cast

from sqlalchemy import delete, select
from sqlalchemy.engine import CursorResult
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.models import IdempotencyKey
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event

CLEANUP_INTERVAL_SECONDS = 3600
CLEANUP_BATCH_SIZE = 500
CLEANUP_MAX_BATCHES_PER_CYCLE = 20


async def delete_expired_idempotency_keys(
    db: AsyncSession,
    *,
    batch_size: int = CLEANUP_BATCH_SIZE,
    now: datetime | None = None,
) -> int:
    """Delete one bounded batch of records whose replay window has closed.

    An expired key no longer replays its order, so removing the row changes no
    submission outcome. The caller owns the transaction boundary.
    """
    effective_now = now or datetime.now(timezone.utc)
    key_ids = (
        (
            await db.execute(
                select(IdempotencyKey.id)
                .where(IdempotencyKey.expires_at < effective_now)
                .order_by(IdempotencyKey.id)
                .limit(max(1, batch_size))
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )
    if not key_ids:
        return 0
    result = await db.execute(delete(IdempotencyKey).where(IdempotencyKey.id.in_(key_ids)))
    return int(cast(CursorResult[Any], result).rowcount or 0)


async def idempotency_key_cleanup_loop() -> None:
    while True:
        started = time.perf_counter()
        deleted = 0
        try:
            for _ in range(CLEANUP_MAX_BATCHES_PER_CYCLE):
                async with async_session() as session:
                    batch_deleted = await delete_expired_idempotency_keys(session)
                    await session.commit()
                deleted += batch_deleted
                if batch_deleted < CLEANUP_BATCH_SIZE:
                    break
            log_event(
                action="orders.idempotency_cleanup.completed",
                status=200,
                level="INFO" if deleted else "DEBUG",
                component="idempotency_cleanup",
                deleted=deleted,
                cycle_ms=round((time.perf_counter() - started) * 1000, 2),
            )
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - retention must not stop the worker
            log_event(
                action="orders.idempotency_cleanup.failed",
                status=503,
                level="WARN",
                component="idempotency_cleanup",
                deleted=deleted,
                error_type=type(exc).__name__,
            )
        await asyncio.sleep(CLEANUP_INTERVAL_SECONDS)

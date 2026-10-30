"""Release inventory reservations held by abandoned, unapproved orders."""

import asyncio
import time
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.inventory.public import (
    fence_order_inventory_effects,
    prepare_order_inventory_batch,
)
from app.modules.orders.lifecycle import transition_order_lifecycle
from app.modules.orders.models import Order
from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session
from app.platform.observability.observability import context as observability_context
from app.platform.observability.observability import log_event, new_correlation_id
from app.platform.settings.config import settings

EXPIRY_REASON = "Inventory reservation expired before approval"


async def release_expired_reservations(
    db: AsyncSession,
    *,
    job_id: str | None = None,
    job_type: str = "reservation_expiry_sweep",
    attempt: int | None = None,
    now: datetime | None = None,
    batch_size: int | None = None,
) -> int:
    effective_now = now or datetime.now(timezone.utc)
    cutoff = effective_now - timedelta(days=settings.reservation_expiry_days)
    limit = batch_size or settings.reservation_expiry_batch_size
    await policy_lock(db)
    candidates = list(
        (
            await db.scalars(
                select(Order.id)
                .where(
                    Order.status == "submitted",
                    Order.created_at <= cutoff,
                    Order.inventory_reservation_active.is_(True),
                )
                .order_by(Order.created_at, Order.id)
                .limit(limit)
            )
        ).all()
    )
    claimed = await fence_order_inventory_effects(
        db, candidates, actor_id=None, action="release", skip_locked=True
    )
    orders = (
        list(
            (
                await db.scalars(
                    select(Order)
                    .where(
                        Order.id.in_(claimed),
                        Order.status == "submitted",
                        Order.created_at <= cutoff,
                        Order.inventory_reservation_active.is_(True),
                    )
                    .order_by(Order.id)
                    .with_for_update(skip_locked=True)
                    .execution_options(populate_existing=True)
                )
            ).all()
        )
        if claimed
        else []
    )
    if not orders:
        log_event(
            action="inventory.reservations.no_work",
            status=200,
            level="DEBUG",
            status_code=200,
            message="No expired reservations to release",
            component="reservation_expiry",
            job_id=job_id,
            job_type=job_type,
            attempt=attempt,
        )
        return 0

    order_ids = [order.id for order in orders]
    await prepare_order_inventory_batch(db, order_ids)
    for order in orders:
        await transition_order_lifecycle(
            db,
            order_id=order.id,
            to_status="cancelled",
            actor_id=None,
            actor_role="system",
            reason=EXPIRY_REASON,
            request_id=job_id,
            job_id=job_id,
            job_type=job_type,
            attempt=attempt,
            locked_order=order,
            order_lock_held=True,
        )
    log_event(
        action="inventory.reservations.released",
        status=200,
        level="INFO",
        status_code=200,
        message="Expired inventory reservations released",
        component="reservation_expiry",
        job_id=job_id,
        job_type=job_type,
        attempt=attempt,
        orders=len(orders),
        order_ids=order_ids,
    )
    return len(orders)


async def worker_loop() -> None:
    attempt = 0
    while True:
        attempt += 1
        job_id = new_correlation_id()
        started = time.perf_counter()
        try:
            with observability_context(correlation_id=job_id):
                log_event(
                    action="inventory.reservations.sweep_started",
                    status=200,
                    level="DEBUG",
                    status_code=200,
                    message="Reservation expiry sweep started",
                    component="reservation_expiry",
                    job_id=job_id,
                    job_type="reservation_expiry_sweep",
                    attempt=attempt,
                )
                released = 0
                chunk_size = min(settings.reservation_expiry_batch_size, 20)
                while released < settings.reservation_expiry_batch_size:
                    async with async_session() as session:
                        chunk_released = await release_expired_reservations(
                            session,
                            job_id=job_id,
                            job_type="reservation_expiry_sweep",
                            attempt=attempt,
                            batch_size=min(
                                chunk_size, settings.reservation_expiry_batch_size - released
                            ),
                        )
                        await session.commit()
                    released += chunk_released
                    if chunk_released < chunk_size:
                        break
                log_event(
                    action="inventory.reservations.sweep_completed",
                    status=200,
                    level="INFO" if released else "DEBUG",
                    status_code=200,
                    message="Reservation expiry sweep completed",
                    component="reservation_expiry",
                    job_id=job_id,
                    job_type="reservation_expiry_sweep",
                    attempt=attempt,
                    released_orders=released,
                    cycle_ms=round((time.perf_counter() - started) * 1000, 2),
                )
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - transient failures must not stop the scheduler
            log_event(
                action="inventory.reservations.sweep_failed",
                status=500,
                level="ERROR",
                status_code=500,
                message="Reservation expiry sweep failed",
                component="reservation_expiry",
                job_id=job_id,
                job_type="reservation_expiry_sweep",
                attempt=attempt,
                cycle_ms=round((time.perf_counter() - started) * 1000, 2),
            )
        await asyncio.sleep(settings.reservation_expiry_interval_seconds)

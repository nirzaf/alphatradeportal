"""Release inventory reservations held by abandoned, unapproved orders."""

import asyncio
from datetime import datetime, timedelta, timezone
import time

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.settings.config import settings
from app.platform.database.database import async_session
from app.modules.orders.lifecycle import transition_order_lifecycle
from app.modules.orders.models import Order
from app.platform.observability.observability import context as observability_context, log_event, new_correlation_id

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
    legacy_unknown_count = (
        await db.execute(
            select(func.count())
            .select_from(Order)
            .where(
                Order.status == "submitted",
                Order.created_at <= cutoff,
                Order.inventory_reservation_active.is_(None),
            )
        )
    ).scalar_one()
    if legacy_unknown_count:
        log_event(
            action="inventory.reservations.legacy_unknown_detected",
            status=200,
            level="WARN",
            status_code=200,
            message="Legacy submitted orders require manual reservation review",
            component="reservation_expiry",
            job_id=job_id,
            job_type=job_type,
            attempt=attempt,
            count=legacy_unknown_count,
            cutoff=cutoff.isoformat(),
        )

    orders = (
        await db.execute(
            select(Order)
            .where(
                Order.status == "submitted",
                Order.created_at <= cutoff,
                Order.inventory_reservation_active.is_(True),
            )
            .order_by(Order.id)
            .limit(limit)
            .with_for_update(skip_locked=True)
        )
    ).scalars().all()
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
                async with async_session() as session:
                    released = await release_expired_reservations(
                        session,
                        job_id=job_id,
                        job_type="reservation_expiry_sweep",
                        attempt=attempt,
                    )
                    await session.commit()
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

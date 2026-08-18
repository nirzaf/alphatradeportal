"""Release inventory reservations held by abandoned, unapproved orders."""

import asyncio
from datetime import datetime, timedelta, timezone
import time

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.settings.config import settings
from app.platform.database.database import async_session
from app.modules.orders.models import Order, OrderItem, OrderStatusHistory
from app.modules.catalog.models import Product
from app.modules.administration.runtime_settings import get_values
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
    """Cancel and release a locked batch of stale submitted orders.

    ``SKIP LOCKED`` lets multiple workers run safely while an administrator
    approves another order. Product locks use stable ID ordering, matching the
    checkout path's deadlock-prevention rule.
    """
    runtime_values = await get_values(db)
    if not runtime_values["enable_inventory"]:
        return 0

    effective_now = now or datetime.now(timezone.utc)
    cutoff = effective_now - timedelta(days=settings.reservation_expiry_days)
    limit = batch_size or settings.reservation_expiry_batch_size
    orders = (
        await db.execute(
            select(Order)
            .where(Order.status == "submitted", Order.created_at <= cutoff)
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
    items = (
        await db.execute(select(OrderItem).where(OrderItem.order_id.in_(order_ids)))
    ).scalars().all()
    product_ids = sorted({item.product_id for item in items})
    products: dict[int, Product] = {}
    if product_ids:
        locked_products = (
            await db.execute(
                select(Product)
                .where(Product.id.in_(product_ids))
                .order_by(Product.id)
                .with_for_update()
            )
        ).scalars().all()
        products = {product.id: product for product in locked_products}

    for item in items:
        outstanding = max(0, item.quantity - item.fulfilled_quantity)
        product = products.get(item.product_id)
        if product is not None and outstanding:
            product.reserved_stock = max(0, product.reserved_stock - outstanding)

    for order in orders:
        order.status = "cancelled"
        order.cancel_reason = EXPIRY_REASON
        db.add(OrderStatusHistory(
            order_id=order.id,
            from_status="submitted",
            to_status="cancelled",
            actor_role="system",
            reason=EXPIRY_REASON,
        ))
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

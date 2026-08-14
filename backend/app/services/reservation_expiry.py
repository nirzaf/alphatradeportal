"""Release inventory reservations held by abandoned, unapproved orders."""

import asyncio
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import async_session
from app.models.order import Order, OrderItem, OrderStatusHistory
from app.models.product import Product
from app.services.runtime_settings import get_values

logger = logging.getLogger("alphatrade.reservation_expiry")
EXPIRY_REASON = "Inventory reservation expired before approval"


async def release_expired_reservations(
    db: AsyncSession,
    *,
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
    return len(orders)


async def worker_loop() -> None:
    while True:
        try:
            async with async_session() as session:
                released = await release_expired_reservations(session)
                await session.commit()
                if released:
                    logger.info("reservation_expiry_completed", extra={"released_orders": released})
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - transient failures must not stop the scheduler
            logger.exception("reservation_expiry_failed")
        await asyncio.sleep(settings.reservation_expiry_interval_seconds)

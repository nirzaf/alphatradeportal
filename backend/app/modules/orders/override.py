from collections import defaultdict
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.models import Notification
from app.modules.orders.models import Order, OrderItem, OrderStatusHistory
from app.modules.catalog.models import Product
from app.modules.buyers.models import User
from app.modules.administration import audit as audit_service
from app.modules.notifications import outbox as outbox_service
from app.modules.administration.runtime_settings import get_values


@dataclass
class OrderOverrideError(RuntimeError):
    code: str


async def override_decision(
    db: AsyncSession,
    *,
    order_id: int,
    decision: str,
    actor: User,
    reason: str,
    request_id: str | None,
    ip_address: str | None,
) -> Order:
    """Apply a Super Admin decision override as one database transaction."""
    order = (
        await db.execute(select(Order).where(Order.id == order_id).with_for_update())
    ).scalar_one_or_none()
    if order is None:
        raise OrderOverrideError("ORDER_NOT_FOUND")
    if order.status not in {"approved", "rejected"} or order.status == decision:
        raise OrderOverrideError("ORDER_DECISION_NOT_OVERRIDEABLE")

    previous = order.status
    runtime_values = await get_values(db)
    if runtime_values["enable_inventory"]:
        items = (
            await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))
        ).scalars().all()
        product_ids = [item.product_id for item in items]
        products = {
            product.id: product
            for product in (
                await db.execute(
                    select(Product).where(Product.id.in_(product_ids)).with_for_update()
                )
            ).scalars().all()
        }
        outstanding: dict[int, int] = defaultdict(int)
        for item in items:
            outstanding[item.product_id] += item.quantity - item.fulfilled_quantity
        if previous == "rejected" and decision == "approved":
            insufficient = any(
                products.get(product_id) is None
                or quantity > products[product_id].available_stock
                for product_id, quantity in outstanding.items()
            )
            if insufficient:
                raise OrderOverrideError("INSUFFICIENT_STOCK_FOR_OVERRIDE")
            for product_id, quantity in outstanding.items():
                products[product_id].reserved_stock += quantity
        elif previous == "approved" and decision == "rejected":
            inconsistent = any(
                products.get(product_id) is None
                or quantity > products[product_id].reserved_stock
                for product_id, quantity in outstanding.items()
            )
            if inconsistent:
                raise OrderOverrideError("INVENTORY_RESERVATION_INCONSISTENT")
            for product_id, quantity in outstanding.items():
                products[product_id].reserved_stock -= quantity

    order.status = decision
    order.rejection_reason = reason if decision == "rejected" else None
    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=previous,
            to_status=decision,
            actor_id=actor.id,
            actor_role="super_admin",
            reason=reason,
            request_id=request_id,
        )
    )
    db.add(
        Notification(
            user_id=order.buyer_id,
            type="order_status",
            title=f"Order {order.order_number} decision was updated",
            body=reason,
            entity_type="order",
            entity_id=order.order_number,
        )
    )
    buyer = (
        await db.execute(select(User).where(User.id == order.buyer_id))
    ).scalar_one_or_none()
    await outbox_service.queue_email(
        db,
        "order-status-update",
        buyer.email if buyer else None,
        {
            "name": order.contact_name or "",
            "businessName": order.business_name or "",
            "orderNumber": order.order_number,
            "status": decision,
            "reason": reason,
        },
        entity_type="order",
        entity_id=order.order_number,
    )
    await audit_service.record_event(
        db,
        event_type="super_admin_order_decision_overridden",
        actor_id=actor.id,
        target_type="order",
        target_id=order.order_number,
        previous={"status": previous},
        new={"status": decision},
        reason=reason,
        request_id=request_id,
        ip_address=ip_address,
    )
    return order

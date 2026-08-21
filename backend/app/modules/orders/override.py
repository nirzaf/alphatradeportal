from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.settings.runtime_values import get_runtime_values as get_values
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.auth.identity import AuthenticatedUser
from app.modules.buyers.public import User
from app.modules.inventory.public import InventoryError, adjust_stock_for_decision_override
from app.modules.notifications.public import Notification, queue_email
from app.modules.orders.models import Order, OrderItem, OrderStatusHistory


@dataclass
class OrderOverrideError(RuntimeError):
    code: str


async def override_decision(
    db: AsyncSession,
    *,
    order_id: int,
    decision: str,
    actor: AuthenticatedUser,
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
    items = (
        await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))
    ).scalars().all()

    try:
        await adjust_stock_for_decision_override(
            db,
            items,
            previous,
            decision,
            enable_inventory=runtime_values.get("enable_inventory", True),
        )
    except InventoryError as err:
        raise OrderOverrideError(err.code)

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
            title_key="notificationOrderApprovedTitle" if order.status == "approved" else "notificationOrderRejectedTitle",
            body_key="notificationOrderApprovedBody" if order.status == "approved" else "notificationOrderRejectedBody",
            variables_json={"orderNumber": order.order_number, "reason": reason or ""},
            entity_type="order",
            entity_id=order.order_number,
        )
    )
    buyer = (
        await db.execute(select(User).where(User.id == order.buyer_id))
    ).scalar_one_or_none()
    await queue_email(
        db,
        "order-status-update",
        buyer.email if buyer else None,
        {
            "name": order.contact_name or "",
            "businessName": order.business_name or "",
            "orderNumber": order.order_number,
            "status": decision,
            "reason": reason or "",
        },
        entity_type="order",
        entity_id=order.order_number,
        language=buyer.language_preference if buyer else "en",
    )
    await record_audit_event(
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

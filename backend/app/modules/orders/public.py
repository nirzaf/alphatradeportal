"""Public façade for the orders module."""

from app.modules.orders.lifecycle import (
    INVOICE_STATUSES,
    OrderLifecycleError,
    OrderTransitionResult,
    invoice_is_available,
    transition_order_lifecycle,
)
from app.modules.orders.models import (
    IdempotencyKey,
    Order,
    OrderClaim,
    OrderClaimAttachment,
    OrderClaimItem,
    OrderItem,
    OrderStatusHistory,
    SalesPerformanceAdjustment,
)
from app.modules.orders.override import OrderOverrideError, override_decision
from app.modules.orders.schemas import OrderCreate, PriceWarning
from app.modules.orders.state_machine import ORDER_STATUSES

__all__ = [
    "OrderCreate",
    "read_channel_order_tracking",
    "submit_channel_order",
    "SalesPerformanceAdjustment",
    "IdempotencyKey",
    "INVOICE_STATUSES",
    "Order",
    "OrderClaim",
    "OrderClaimAttachment",
    "OrderClaimItem",
    "OrderItem",
    "OrderLifecycleError",
    "OrderOverrideError",
    "OrderStatusHistory",
    "OrderTransitionResult",
    "ORDER_STATUSES",
    "PriceWarning",
    "override_decision",
    "invoice_is_available",
    "transition_order_lifecycle",
]


async def submit_channel_order(
    db, authority, body, *, idempotency_key, reviewed_cart_version, reviewed_until
):
    from .router import submit_buyer_order

    return await submit_buyer_order(
        body,
        db,
        authority.buyer,
        idempotency_key=idempotency_key,
        authority=authority,
        reviewed_cart_version=reviewed_cart_version,
        reviewed_until=reviewed_until,
    )


async def read_channel_order_tracking(db, authority, order_number=None):
    from .router import _get_owned_order, _list_owned_orders

    await authority.recheck(db)
    if order_number is None:
        recent = await _list_owned_orders(db, authority.buyer, 1, 8)
        return [(order.id, order.status, order.date) for order in recent.orders]
    order = await _get_owned_order(db, authority.buyer, order_number)
    return [(order.order_number, order.status, order.created_at.strftime("%d %b %Y"))]

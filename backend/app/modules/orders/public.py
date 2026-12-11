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
    "read_channel_order_page",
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
    db,
    authority,
    body,
    *,
    idempotency_key,
    reviewed_cart_version,
    reviewed_until,
    reviewed_profile_address,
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
        reviewed_profile_address=reviewed_profile_address,
    )


async def read_channel_order_page(db, authority, page=1):
    from fastapi import HTTPException

    from .router import _list_owned_orders

    if not 1 <= page <= 1000000:
        raise HTTPException(409, "WA_ACTION_STALE")
    await authority.require_current(db)
    result = await _list_owned_orders(db, authority.buyer, page, 8)
    await authority.require_current(db)
    return [(order.id, order.status, order.date) for order in result.orders], result.nextPage


async def read_channel_order_tracking(db, authority, order_number=None):
    from .router import _get_owned_order

    if order_number is None:
        rows, _ = await read_channel_order_page(db, authority)
        return rows
    await authority.require_current(db)
    order = await _get_owned_order(db, authority.buyer, order_number)
    await authority.require_current(db)
    return [(order.order_number, order.status, order.created_at.strftime("%d %b %Y"))]

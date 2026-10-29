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
from app.modules.orders.schemas import PriceWarning
from app.modules.orders.state_machine import ORDER_STATUSES

__all__ = [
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

"""Order state machine (spec §9).

Buyers submit an order request (`submitted`); the administrator either
approves or rejects it. Approved orders move through fulfilment to
delivery. Stock effects apply only when the optional inventory module is
enabled.
"""
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.observability.observability import log_event
from app.platform.settings.runtime_values import get_runtime_values as get_values
from app.modules.inventory.public import apply_transition_stock_effects
from app.modules.orders.models import Order, OrderItem, OrderStatusHistory

ORDER_STATUSES = {
    "submitted",
    "approved",
    "rejected",
    "processing",
    "dispatched",
    "delivered",
    "cancelled",
}

# Allowed forward transitions per §9
ORDER_TRANSITIONS: dict[str, set[str]] = {
    "submitted": {"approved", "rejected", "cancelled"},
    "approved": {"processing", "cancelled"},
    "processing": {"dispatched", "cancelled"},
    "dispatched": {"delivered"},
}

# Final statuses — no further moves through normal portal operations
TERMINAL_STATUSES = {"rejected", "cancelled", "delivered"}

# Transitions that require a mandatory reason (§9)
REASON_REQUIRED = {"rejected", "cancelled"}


def is_valid_transition(from_status: str, to_status: str) -> bool:
    return to_status in ORDER_TRANSITIONS.get(from_status, set())


def validate_transition(order: Order, to_status: str, reason: str | None) -> str | None:
    """Returns an error message if the transition is invalid, else None."""
    if to_status not in ORDER_STATUSES:
        return f"Unknown order status '{to_status}'"
    if not is_valid_transition(order.status, to_status):
        return f"Invalid transition from '{order.status}' to '{to_status}'"
    if to_status in REASON_REQUIRED and not (reason and reason.strip()):
        return f"A reason is required for the '{to_status}' transition"
    return None


async def transition_order(
    db: AsyncSession,
    order: Order,
    to_status: str,
    *,
    actor_id: int | None,
    actor_role: str | None,
    reason: str | None = None,
    request_id: str | None = None,
) -> None:
    """Perform a validated state transition with history, stock effects, and side fields."""
    from_status = order.status
    log_event(
        action="order.status.change_started",
        status=200,
        level="INFO",
        status_code=200,
        message="Order status transition started",
        order_id=order.id,
        from_status=from_status,
        to_status=to_status,
        actor_role=actor_role,
        request_id=request_id,
    )
    runtime_values = await get_values(db)
    if runtime_values.get("enable_inventory", True):
        result = await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))
        order_items = result.scalars().all()
        await apply_transition_stock_effects(
            db,
            order_items,
            to_status,
            order_id=order.id,
            request_id=request_id,
        )
    order.status = to_status
    log_event(
        action="order.status.changed",
        status=200,
        level="INFO",
        status_code=200,
        message="Order status transition completed",
        order_id=order.id,
        from_status=from_status,
        to_status=to_status,
        actor_role=actor_role,
        request_id=request_id,
    )
    if to_status == "cancelled" and reason:
        order.cancel_reason = reason
    if to_status == "rejected" and reason:
        order.rejection_reason = reason
    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=from_status,
            to_status=to_status,
            actor_id=actor_id,
            actor_role=actor_role,
            reason=reason,
            request_id=request_id,
        )
    )


def order_summary_json(order: Order) -> dict[str, Any]:
    """Compact JSON-safe summary used for idempotency replay responses."""
    return {
        "ok": True,
        "order_number": order.order_number,
        "total": str(order.total_amount),
        "items": order.item_count,
    }

"""Order state machine (spec §9).

Defines the allowed transitions, reason requirements, and stock effects.
Stock effects apply only when the optional inventory module is enabled.
"""
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.order import Order, OrderItem, OrderStatusHistory

ORDER_STATUSES = {
    "pending",
    "confirmed",
    "rejected",
    "cancelled",
    "processing",
    "packed",
    "shipped",
    "delivered",
    "return_requested",
    "returned",
}

# Allowed forward transitions per §9 state machine
ORDER_TRANSITIONS: dict[str, set[str]] = {
    "pending": {"confirmed", "rejected", "cancelled"},
    "confirmed": {"processing", "cancelled"},
    "processing": {"packed", "cancelled"},
    "packed": {"shipped"},
    "shipped": {"delivered"},
    "delivered": {"return_requested"},
    "return_requested": {"returned"},
}

TERMINAL_STATUSES = {"rejected", "cancelled", "returned"}

# Transitions that require a mandatory reason (§9 transition table)
REASON_REQUIRED = {"rejected", "cancelled", "return_requested", "returned"}

# Transitions that release reserved stock back to available (§7.2)
RELEASES_RESERVATION = {"rejected", "cancelled"}

# Transition where physical stock is deducted (reserved -> gone)
DEDUCTS_ON_HAND = {"shipped"}

# Transition where returned units are restored to on-hand stock
RESTORES_ON_HAND = {"returned"}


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


async def _apply_stock_effects(db: AsyncSession, order: Order, to_status: str) -> None:
    """Apply reservation release / deduction / restore per §7.2 and §9.

    Only runs when the optional inventory module is enabled.
    """
    if not settings.enable_inventory:
        return
    if to_status not in RELEASES_RESERVATION | DEDUCTS_ON_HAND | RESTORES_ON_HAND:
        return

    result = await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))
    items = result.scalars().all()
    product_ids = [item.product_id for item in items]
    if not product_ids:
        return
    from app.models.product import Product

    products_result = await db.execute(
        select(Product).where(Product.id.in_(product_ids)).with_for_update()
    )
    products = {p.id: p for p in products_result.scalars().all()}

    for item in items:
        product = products.get(item.product_id)
        if product is None:
            continue
        outstanding = item.quantity - item.fulfilled_quantity
        if to_status in RELEASES_RESERVATION and outstanding > 0:
            product.reserved_stock = max(0, product.reserved_stock - outstanding)
        elif to_status in DEDUCTS_ON_HAND and outstanding > 0:
            product.stock = max(0, product.stock - outstanding)
            product.reserved_stock = max(0, product.reserved_stock - outstanding)
        elif to_status in RESTORES_ON_HAND and item.fulfilled_quantity > 0:
            product.stock += item.fulfilled_quantity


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
    await _apply_stock_effects(db, order, to_status)
    order.status = to_status
    if to_status == "cancelled" and reason:
        order.cancel_reason = reason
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


def buyer_may_cancel(order: Order, now: datetime | None = None) -> tuple[bool, str | None]:
    """Buyer cancellation cutoff: only while pending, within the cutoff window (§9)."""
    if order.status != "pending":
        return False, "Only pending orders can be cancelled by the buyer"
    now = now or datetime.now(timezone.utc)
    created = order.created_at
    if created is not None:
        if created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        elapsed_minutes = (now - created).total_seconds() / 60
        if elapsed_minutes > settings.order_cancel_cutoff_minutes:
            return False, "The cancellation window for this order has expired"
    return True, None


def order_summary_json(order: Order) -> dict[str, Any]:
    """Compact JSON-safe summary used for idempotency replay responses."""
    return {
        "ok": True,
        "order_number": order.order_number,
        "total": str(order.total_amount),
        "items": order.item_count,
    }

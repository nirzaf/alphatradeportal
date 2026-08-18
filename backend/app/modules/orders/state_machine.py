"""Order state machine (spec §9).

Buyers submit an order request (`submitted`); the administrator either
approves or rejects it. Approved orders move through fulfilment to
delivery. Stock effects apply only when the optional inventory module is
enabled.
"""
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.settings.config import settings
from app.modules.orders.models import Order, OrderItem, OrderStatusHistory
from app.modules.administration.runtime_settings import get_values
from app.platform.observability.observability import log_event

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
    "submitted": {"approved", "rejected"},
    "approved": {"processing", "cancelled"},
    "processing": {"dispatched", "cancelled"},
    "dispatched": {"delivered"},
}

# Final statuses — no further moves through normal portal operations
TERMINAL_STATUSES = {"rejected", "cancelled", "delivered"}

# Transitions that require a mandatory reason (§9)
REASON_REQUIRED = {"rejected", "cancelled"}

# Transitions that release reserved stock back to available (§7.2)
RELEASES_RESERVATION = {"rejected", "cancelled"}

# Transition where physical stock is deducted (reserved -> gone)
DEDUCTS_ON_HAND = {"dispatched"}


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


async def _apply_stock_effects(db: AsyncSession, order: Order, to_status: str, request_id: str | None = None) -> None:
    """Apply reservation release / deduction per §7.2 and §9.

    Only runs when the optional inventory module is enabled.
    """
    runtime_values = await get_values(db)
    if not runtime_values["enable_inventory"]:
        return
    if to_status not in RELEASES_RESERVATION | DEDUCTS_ON_HAND:
        return

    result = await db.execute(select(OrderItem).where(OrderItem.order_id == order.id))
    items = result.scalars().all()
    product_ids = [item.product_id for item in items]
    if not product_ids:
        return
    from app.modules.catalog.models import Product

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
            log_event(
                action="inventory.stock.released",
                status=200,
                level="INFO",
                status_code=200,
                message="Order stock reservation released",
                order_id=order.id,
                product_id=product.id,
                released_quantity=outstanding,
                request_id=request_id,
            )
        elif to_status in DEDUCTS_ON_HAND and outstanding > 0:
            product.stock = max(0, product.stock - outstanding)
            product.reserved_stock = max(0, product.reserved_stock - outstanding)
            log_event(
                action="inventory.stock.deducted",
                status=200,
                level="INFO",
                status_code=200,
                message="Order stock deducted",
                order_id=order.id,
                product_id=product.id,
                deducted_quantity=outstanding,
                request_id=request_id,
            )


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
    await _apply_stock_effects(db, order, to_status, request_id=request_id)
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

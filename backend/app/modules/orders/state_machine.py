"""Pure canonical order transition policy."""

from typing import Any

from app.modules.orders.models import Order


ORDER_STATUSES = {
    "submitted",
    "approved",
    "rejected",
    "processing",
    "dispatched",
    "delivered",
    "cancelled",
}

ORDER_TRANSITIONS: dict[str, set[str]] = {
    "submitted": {"approved", "rejected", "cancelled"},
    "approved": {"processing", "cancelled"},
    "processing": {"dispatched", "cancelled"},
    "dispatched": {"delivered"},
}

ORDER_OVERRIDE_TRANSITIONS = {
    ("approved", "rejected"),
    ("rejected", "approved"),
}

TERMINAL_STATUSES = {"rejected", "cancelled", "delivered"}
REASON_REQUIRED = {"rejected", "cancelled"}


def is_valid_transition(from_status: str, to_status: str, *, allow_override: bool = False) -> bool:
    if allow_override and (from_status, to_status) in ORDER_OVERRIDE_TRANSITIONS:
        return True
    return to_status in ORDER_TRANSITIONS.get(from_status, set())


def validate_transition_values(
    from_status: str,
    to_status: str,
    reason: str | None,
    *,
    allow_override: bool = False,
) -> str | None:
    if to_status not in ORDER_STATUSES:
        return f"Unknown order status '{to_status}'"
    if not is_valid_transition(from_status, to_status, allow_override=allow_override):
        return f"Invalid transition from '{from_status}' to '{to_status}'"
    reason_is_required = to_status in REASON_REQUIRED or allow_override
    if reason_is_required and not (reason and reason.strip()):
        return f"A reason is required for the '{to_status}' transition"
    return None


def validate_transition(
    order: Order,
    to_status: str,
    reason: str | None,
    *,
    allow_override: bool = False,
) -> str | None:
    return validate_transition_values(
        order.status,
        to_status,
        reason,
        allow_override=allow_override,
    )


def order_summary_json(order: Order) -> dict[str, Any]:
    return {
        "ok": True,
        "order_number": order.order_number,
        "total": str(order.total_amount),
        "items": order.item_count,
    }

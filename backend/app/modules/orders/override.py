from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.lifecycle import OrderLifecycleError, transition_order_lifecycle
from app.modules.orders.models import Order
from app.platform.auth.identity import AuthenticatedUser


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
    """Apply the Super Admin exception through the canonical order lifecycle."""
    try:
        result = await transition_order_lifecycle(
            db,
            order_id=order_id,
            to_status=decision,
            actor_id=actor.id,
            actor_role="super_admin",
            reason=reason,
            request_id=request_id,
            ip_address=ip_address,
            allow_override=True,
        )
    except OrderLifecycleError as error:
        code = (
            "ORDER_DECISION_NOT_OVERRIDEABLE"
            if error.code == "INVALID_ORDER_STATUS_TRANSITION"
            else error.code
        )
        raise OrderOverrideError(code) from error
    return result.order

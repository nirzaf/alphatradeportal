"""Public façade for the buyers module."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.cart_service import (
    clear_buyer_draft_cart,
    preview_draft_quantity,
    read_draft_cart,
    write_draft_cart,
)
from app.modules.buyers.dependencies import (
    CurrentBuyerModel,
    CurrentUser,
    get_current_buyer_model,
    get_current_portal_user,
    load_user_for_auth,
)
from app.modules.buyers.features_schemas import DraftCartMutation
from app.modules.buyers.lifecycle import (
    BUYER_STATUSES,
    BUYER_TRANSITIONS,
    BuyerLifecycleError,
    BuyerTransitionResult,
    revoke_buyer_sessions_after_commit,
    transition_buyer_account,
)
from app.modules.buyers.locations import validate_sri_lankan_location
from app.modules.buyers.models import (
    BuyerNotificationPreference,
    DraftCart,
    SavedProduct,
    User,
    UserRole,
    UserStatus,
)
from app.modules.buyers.sales_assignment import (
    authorize_sales_write,
    capture_sales_snapshot,
    normalize_business_type,
    require_sales_owner,
)
from app.modules.buyers.schemas import BuyerListResponse, BuyerOut, BuyerStatusUpdate


async def get_order_update_preferences(db: AsyncSession, buyer_id: int) -> tuple[bool, bool, bool]:
    """Return optional status-update channel choices, preserving legacy defaults."""
    preferences = await db.get(BuyerNotificationPreference, buyer_id)
    if preferences is None:
        return True, True, True
    return (
        preferences.order_update_in_app,
        preferences.order_update_email,
        preferences.order_update_sms,
    )


__all__ = [
    "DraftCartMutation",
    "read_draft_cart",
    "preview_draft_quantity",
    "write_draft_cart",
    "authorize_sales_write",
    "capture_sales_snapshot",
    "normalize_business_type",
    "require_sales_owner",
    "BuyerListResponse",
    "BuyerOut",
    "BuyerStatusUpdate",
    "BuyerLifecycleError",
    "BuyerTransitionResult",
    "BuyerNotificationPreference",
    "DraftCart",
    "BUYER_STATUSES",
    "BUYER_TRANSITIONS",
    "CurrentBuyerModel",
    "CurrentUser",
    "validate_sri_lankan_location",
    "User",
    "UserRole",
    "UserStatus",
    "SavedProduct",
    "get_current_buyer_model",
    "get_current_portal_user",
    "get_order_update_preferences",
    "clear_buyer_draft_cart",
    "load_user_for_auth",
    "revoke_buyer_sessions_after_commit",
    "transition_buyer_account",
]

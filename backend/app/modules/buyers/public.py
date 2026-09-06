"""Public façade for the buyers module."""

from app.modules.buyers.dependencies import (
    CurrentBuyerModel,
    CurrentUser,
    get_current_buyer_model,
    get_current_portal_user,
    load_user_for_auth,
)
from app.modules.buyers.features_router import clear_buyer_draft_cart
from app.modules.buyers.lifecycle import (
    BUYER_STATUSES,
    BUYER_TRANSITIONS,
    BuyerLifecycleError,
    BuyerTransitionResult,
    revoke_buyer_sessions_after_commit,
    transition_buyer_account,
)
from app.modules.buyers.models import (
    BuyerNotificationPreference,
    DraftCart,
    SavedProduct,
    User,
    UserRole,
    UserStatus,
)
from app.modules.buyers.schemas import BuyerListResponse, BuyerOut, BuyerStatusUpdate

__all__ = [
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
    "User",
    "UserRole",
    "UserStatus",
    "SavedProduct",
    "get_current_buyer_model",
    "get_current_portal_user",
    "clear_buyer_draft_cart",
    "load_user_for_auth",
    "revoke_buyer_sessions_after_commit",
    "transition_buyer_account",
]

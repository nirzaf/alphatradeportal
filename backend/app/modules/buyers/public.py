"""Public façade for the buyers module."""

from app.modules.buyers.dependencies import (
    CurrentBuyerModel,
    CurrentUser,
    get_current_buyer_model,
    get_current_portal_user,
    load_user_for_auth,
)
from app.modules.buyers.lifecycle import (
    BUYER_STATUSES,
    BUYER_TRANSITIONS,
    BuyerLifecycleError,
    BuyerTransitionResult,
    revoke_buyer_sessions_after_commit,
    transition_buyer_account,
)
from app.modules.buyers.models import User, UserRole, UserStatus
from app.modules.buyers.schemas import BuyerListResponse, BuyerOut, BuyerStatusUpdate

__all__ = [
    "BuyerListResponse",
    "BuyerOut",
    "BuyerStatusUpdate",
    "BuyerLifecycleError",
    "BuyerTransitionResult",
    "BUYER_STATUSES",
    "BUYER_TRANSITIONS",
    "CurrentBuyerModel",
    "CurrentUser",
    "User",
    "UserRole",
    "UserStatus",
    "get_current_buyer_model",
    "get_current_portal_user",
    "load_user_for_auth",
    "revoke_buyer_sessions_after_commit",
    "transition_buyer_account",
]

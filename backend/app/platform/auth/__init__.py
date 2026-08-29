"""Platform authentication and identity primitives independent of business modules."""

from .access import (
    ActiveUser,
    Admin,
    RecentSuperAdmin,
    SuperAdmin,
    require_active_user,
    require_recent_super_admin,
    require_role,
    require_super_admin,
)
from .admin_client import AuthAdminServiceError, AuthAuditLog, invoke, revoke_sessions_batch
from .dependencies import CurrentUser, get_current_portal_user, register_user_loader
from .identity import AuthenticatedUser
from .jwt_verifier import CurrentIdentity, get_current_identity

__all__ = [
    "ActiveUser",
    "Admin",
    "AuthAdminServiceError",
    "AuthAuditLog",
    "AuthenticatedUser",
    "CurrentIdentity",
    "CurrentUser",
    "RecentSuperAdmin",
    "SuperAdmin",
    "get_current_identity",
    "get_current_portal_user",
    "invoke",
    "register_user_loader",
    "require_active_user",
    "require_recent_super_admin",
    "require_role",
    "require_super_admin",
    "revoke_sessions_batch",
]

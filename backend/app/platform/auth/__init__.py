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
from .dependencies import CurrentUser, get_current_portal_user
from .jwt_verifier import CurrentIdentity, get_current_identity
from .models import User, UserRole, UserStatus

__all__ = [
    "ActiveUser",
    "Admin",
    "AuthAdminServiceError",
    "AuthAuditLog",
    "CurrentIdentity",
    "CurrentUser",
    "RecentSuperAdmin",
    "SuperAdmin",
    "User",
    "UserRole",
    "UserStatus",
    "get_current_identity",
    "get_current_portal_user",
    "invoke",
    "require_active_user",
    "require_recent_super_admin",
    "require_role",
    "require_super_admin",
    "revoke_sessions_batch",
]

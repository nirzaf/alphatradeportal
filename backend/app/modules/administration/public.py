"""Public façade for the administration module."""
from app.modules.administration.audit import record_event
from app.modules.administration.audit_event import AuditEvent
from app.modules.administration.auth_audit_log import AuthAuditLog
from app.modules.administration.auth_service import AuthAdminServiceError, invoke as auth_invoke, revoke_sessions_batch
from app.modules.administration.permissions import (
    RecentSuperAdmin,
    SuperAdmin,
    require_recent_super_admin,
    require_super_admin,
)
from app.modules.administration.retention import RetentionSnapshot
from app.modules.administration.runtime_settings import (
    SETTING_DEFAULTS,
    SETTING_VALIDATORS,
    buyer_writes_blocked,
    get_gemini_api_key,
    get_values,
)
from app.modules.administration.system_setting import SystemSetting

__all__ = [
    "AuditEvent",
    "AuthAdminServiceError",
    "AuthAuditLog",
    "RecentSuperAdmin",
    "RetentionSnapshot",
    "SETTING_DEFAULTS",
    "SETTING_VALIDATORS",
    "SuperAdmin",
    "SystemSetting",
    "auth_invoke",
    "buyer_writes_blocked",
    "get_gemini_api_key",
    "get_values",
    "record_event",
    "require_recent_super_admin",
    "require_super_admin",
    "revoke_sessions_batch",
]

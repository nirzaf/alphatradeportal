"""Public façade for the administration module."""

from app.modules.administration.access_policy import (
    load_effective_access,
    lock_security_profile_rows,
)
from app.modules.administration.database_inspector import get_entity, inspect_records, list_entities
from app.modules.administration.runtime_settings import (
    DEFAULT_ENHANCEMENT_PROMPT,
    SETTING_DEFAULTS,
    SETTING_VALIDATORS,
    SystemSetting,
    buyer_writes_blocked,
    default_values,
    get_gemini_api_key,
    get_values,
)
from app.modules.reporting.public import RetentionSnapshot
from app.platform.auth.access import (
    RecentSuperAdmin,
    SuperAdmin,
    require_recent_super_admin,
    require_super_admin,
)
from app.platform.auth.admin_client import (
    AuthAdminServiceError,
    AuthAuditLog,
    revoke_sessions_batch,
)
from app.platform.auth.admin_client import (
    invoke as auth_invoke,
)
from app.platform.observability.audit import AuditEvent, record_event

__all__ = [
    "load_effective_access",
    "lock_security_profile_rows",
    "AuditEvent",
    "AuthAdminServiceError",
    "AuthAuditLog",
    "DEFAULT_ENHANCEMENT_PROMPT",
    "RecentSuperAdmin",
    "RetentionSnapshot",
    "SETTING_DEFAULTS",
    "SETTING_VALIDATORS",
    "SuperAdmin",
    "SystemSetting",
    "auth_invoke",
    "buyer_writes_blocked",
    "default_values",
    "get_entity",
    "get_gemini_api_key",
    "get_values",
    "inspect_records",
    "list_entities",
    "record_event",
    "require_recent_super_admin",
    "require_super_admin",
    "revoke_sessions_batch",
]

"""Strict application-owned access and safe session contracts."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class SecurityCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    reason: str = Field(min_length=10, max_length=500)


class VersionedCommand(SecurityCommand):
    expected_version: int = Field(strict=True, ge=1, le=2147483647)


class OverrideIn(SecurityCommand):
    permission: str = Field(min_length=1, max_length=80)
    effect: Literal["allow", "deny"]


class RoleCreate(SecurityCommand):
    name: str = Field(min_length=1, max_length=80)
    base_role: Literal["admin", "catalog_staff"]
    description: str | None = Field(default=None, max_length=300)
    permissions: list[str] = Field(max_length=100)


class RolePatch(VersionedCommand):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=300)
    permissions: list[str] | None = Field(default=None, max_length=100)

    @model_validator(mode="after")
    def nonnull_changes(self):
        if any(
            key in self.model_fields_set and getattr(self, key) is None
            for key in ("name", "permissions")
        ):
            raise ValueError("INVALID_PERMISSION_SET")
        if not self.model_fields_set.intersection({"name", "description", "permissions"}):
            raise ValueError("EMPTY_SECURITY_UPDATE")
        return self


class AccessReplace(VersionedCommand):
    access_role_id: int = Field(strict=True, gt=0)
    overrides: list[OverrideIn] = Field(max_length=100)


class StaffLifecycle(VersionedCommand):
    status: Literal["active", "suspended", "disabled"]


class RoleSummary(BaseModel):
    id: int
    key: str
    name: str
    version: int


class AccessRoleOut(RoleSummary):
    base_role: Literal["admin", "catalog_staff"]
    description: str | None
    is_system: bool
    archived_at: datetime | None
    permissions: list[str]
    assigned_user_count: int


class AccessRoleList(BaseModel):
    items: list[AccessRoleOut]
    total: int
    page: int
    limit: int


class OverrideOut(BaseModel):
    permission: str
    effect: Literal["allow", "deny"]
    reason: str


class EffectiveAccessOut(BaseModel):
    portal_role: str
    access_role: RoleSummary | None
    overrides: list[OverrideOut]
    effective_permissions: list[str]
    access_version: int
    policy_state: Literal["valid", "invalid", "not_applicable"]
    restrictions: list[str]
    as_of: datetime


class PermissionOut(BaseModel):
    key: str
    description: str
    personas: list[str]
    prerequisites: list[str]
    new_capability: bool


class PermissionCatalogOut(BaseModel):
    version: int
    items: list[PermissionOut]


class SessionOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(max_length=128)
    created_at: datetime
    expires_at: datetime
    is_current: bool
    portal_access_valid: bool
    verification_state: Literal[
        "normal", "otp_required", "otp_verified", "elevated", "elevation_required"
    ]
    device_label: str | None = Field(default=None, max_length=100)


class SessionListOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[SessionOut]
    total: int
    active_session_count: int
    as_of: datetime
    page: int
    limit: int


class RevokeSessionCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    operation_id: UUID
    reason: str = Field(default="Self-service session revocation", min_length=10, max_length=500)
    confirmation: str | None = Field(default=None, max_length=255)


class SessionActionOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    outcome: Literal["success", "cleanup_pending", "unknown"]
    revoked_count: int = Field(ge=0)
    current_session_revoked: bool
    cutoff: datetime
    operation_id: str


class LifecycleOut(BaseModel):
    id: int
    status: str
    access_version: int
    sessions_valid_after: datetime
    cleanup_status: Literal["success", "pending", "not_required"]


class UserSecurityOut(BaseModel):
    id: int | None
    name: str | None
    email: str | None
    portal_role: str | None
    status: str | None
    access: EffectiveAccessOut | None
    last_active_at: datetime | None
    active_session_count: int | None
    sessions_availability: Literal["available", "not_authorized", "unavailable"]
    audited_actions_30d: int | None
    activity_availability: Literal["available", "not_authorized", "unavailable"]
    as_of: datetime


class SecurityEventOut(BaseModel):
    id: int
    event_type: str
    source: Literal["business", "auth"]
    outcome: str
    created_at: datetime
    actor_id: int | None
    target_id: int
    reason: str | None


class SecurityActivityOut(BaseModel):
    items: list[SecurityEventOut]
    total: int
    page: int
    limit: int


class TargetSessionCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    operation_id: UUID
    reason: str = Field(min_length=10, max_length=500)
    confirmation: str | None = Field(default=None, max_length=255)


class SuperSessionCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    operation_id: UUID
    reason: str = Field(min_length=10, max_length=500)
    confirmation: str = Field(min_length=1, max_length=255)

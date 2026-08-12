from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


class SuperAdminUserOut(BaseModel):
    id: int | None = None
    auth_user_id: str
    email: str | None = None
    name: str | None = None
    business_name: str | None = None
    role: str | None = None
    status: str | None = None
    email_verified: bool = False
    mfa_enabled: bool = False
    session_count: int = 0
    last_active_at: datetime | None = None


class SuperAdminUserList(BaseModel):
    items: list[SuperAdminUserOut]
    page: int
    limit: int
    totalCount: int
    nextPage: int | None = None


class ReasonRequest(BaseModel):
    reason: str = Field(min_length=10, max_length=500)
    confirmation: str = Field(min_length=1, max_length=255)


class StatusRequest(ReasonRequest):
    status: Literal["active", "suspended", "disabled"]


class RoleRequest(ReasonRequest):
    role: Literal["admin", "super_admin"]


class BulkStatusRequest(StatusRequest):
    user_ids: list[int] = Field(min_length=1, max_length=100)


class OrderDecisionOverride(ReasonRequest):
    decision: Literal["approved", "rejected"]


class SettingPatch(ReasonRequest):
    values: dict[str, Any] = Field(min_length=1)


class ImageEnhancementReprocessRequest(ReasonRequest):
    product_ids: list[int] = Field(min_length=1, max_length=100)
    force: bool = False


class AuditLogOut(BaseModel):
    source: str
    event_type: str
    outcome: str | None = None
    actor_id: int | None = None
    target_id: str | None = None
    reason: str | None = None
    created_at: datetime | None = None
    metadata: dict[str, Any] | None = None

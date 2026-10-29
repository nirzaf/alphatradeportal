"""Domain-neutral authenticated user context and identity models for platform auth."""

from dataclasses import dataclass
from datetime import datetime


@dataclass
class AuthenticatedUser:
    """Security identity context resolved for the currently authenticated caller."""

    id: int
    business_name: str
    contact_name: str
    email: str | None = None
    phone: str | None = None
    auth_user_id: str | None = None
    role: str = "buyer"
    status: str = "pending"
    password_change_required: bool = False
    language_preference: str = "en"
    district: str | None = None
    province: str | None = None
    city: str | None = None
    street_address: str | None = None
    business_type: str | None = None
    created_at: datetime | None = None
    access_role_id: int | None = None
    access_version: int = 1
    sessions_valid_after: datetime | None = None
    last_active_at: datetime | None = None
    status_reason: str | None = None
    status_changed_at: datetime | None = None


__all__ = ["AuthenticatedUser"]

from typing import Literal

from pydantic import BaseModel, Field


class NotificationOut(BaseModel):
    id: int
    type: str
    title: str
    body: str | None = None
    entity_type: str | None = None
    entity_id: str | None = None
    read: bool = False
    created_at: str


class NotificationListResponse(BaseModel):
    notifications: list[NotificationOut]
    unreadCount: int = 0
    totalCount: int | None = None
    nextPage: int | None = None


class ProfileUpdate(BaseModel):
    """Buyer self-service profile fields (spec §13.1 PATCH /api/users/me/profile)."""

    business_name: str | None = Field(default=None, min_length=1, max_length=160)
    contact_name: str | None = Field(default=None, min_length=1, max_length=120)
    phone: str | None = Field(default=None, max_length=40)
    district: str | None = Field(default=None, max_length=80)
    business_type: str | None = Field(default=None, max_length=80)
    language_preference: Literal["en", "ta", "si"] | None = None

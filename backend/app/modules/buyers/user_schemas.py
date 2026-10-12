from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, EmailStr, Field, field_validator


class UserOut(BaseModel):
    id: int
    email: EmailStr | None = None
    name: str
    business_name: str
    contact_name: str
    phone: str | None = None
    phone_verified: bool = False
    email_verified: bool = False
    province: str | None = None
    district: str | None = None
    city: str | None = None
    street_address: str | None = None
    business_type: str | None = None
    role: str
    status: str
    password_change_required: bool = False
    status_reason: str | None = None
    status_changed_at: datetime | None = None
    language_preference: Literal["en", "ta", "si"] = "en"


class OnboardingProfile(BaseModel):
    business_name: str = Field(min_length=1, max_length=160)
    contact_name: str = Field(min_length=1, max_length=120)
    province: str | None = Field(default=None, max_length=80)
    district: str = Field(min_length=1, max_length=80)
    city: str = Field(min_length=1, max_length=120)
    street_address: str | None = Field(default=None, max_length=255)
    business_type: str | None = Field(default=None, max_length=80)
    language_preference: Literal["en", "ta", "si"] = "en"

    @field_validator("business_name", "contact_name", "district", "city", mode="before")
    @classmethod
    def require_non_empty_trimmed_string(cls, value: Any) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("Field must not be empty or whitespace")
        return value.strip()


class OnboardingStatus(BaseModel):
    status: str
    profile_required: bool
    status_reason: str | None = None
    status_changed_at: datetime | None = None

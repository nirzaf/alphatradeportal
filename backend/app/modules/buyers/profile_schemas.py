from typing import Literal

from pydantic import BaseModel, Field


class ProfileUpdate(BaseModel):
    """Buyer self-service profile fields."""

    business_name: str | None = Field(default=None, min_length=1, max_length=160)
    contact_name: str | None = Field(default=None, min_length=1, max_length=120)
    district: str | None = Field(default=None, max_length=80)
    business_type: str | None = Field(default=None, max_length=80)
    language_preference: Literal["en", "ta", "si"] | None = None

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class ProfileUpdate(BaseModel):
    """Buyer self-service profile fields."""

    model_config = {"extra": "forbid"}

    business_name: str | None = Field(default=None, min_length=1, max_length=160)
    contact_name: str | None = Field(default=None, min_length=1, max_length=120)
    province: str | None = Field(default=None, max_length=80)
    district: str | None = Field(default=None, max_length=80)
    city: str | None = Field(default=None, max_length=120)
    street_address: str | None = Field(default=None, max_length=255)
    business_type: str | None = Field(default=None, max_length=80)
    language_preference: Literal["en", "ta", "si"] | None = None

    @field_validator(
        "business_name",
        "contact_name",
        "province",
        "district",
        "city",
        "street_address",
        "business_type",
        mode="before",
    )
    @classmethod
    def trim_strings(cls, value: Any) -> Any:
        if isinstance(value, str):
            trimmed = value.strip()
            return trimmed if trimmed else None
        return value

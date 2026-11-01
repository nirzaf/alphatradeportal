from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class BusinessContentPatch(BaseModel):
    values: dict[str, Any] = Field(default_factory=dict)
    reason: str = Field(min_length=10, max_length=500)


class CampaignAudience(BaseModel):
    """Optional AND-combined audience filters snapshotted at job creation."""

    province: str | None = Field(default=None, min_length=1, max_length=80)
    district: str | None = Field(default=None, min_length=1, max_length=80)
    business_type: str | None = Field(
        default=None, alias="businessType", min_length=1, max_length=80
    )
    purchased_category: str | None = Field(
        default=None, alias="purchasedCategory", min_length=1, max_length=100
    )
    purchased_within_days: int | None = Field(
        default=None, alias="purchasedWithinDays", ge=1, le=3650
    )
    inactive_days: int | None = Field(default=None, alias="inactiveDays", ge=1, le=3650)

    model_config = {"extra": "forbid", "populate_by_name": True, "str_strip_whitespace": True}


class CampaignAudienceRequest(BaseModel):
    audience: CampaignAudience | None = None
    expected_audience_count: int | None = Field(default=None, alias="expectedAudienceCount", ge=0)
    promotion_revision_id: str | None = Field(default=None, alias="promotionRevisionId")

    @field_validator("promotion_revision_id")
    @classmethod
    def canonical_revision_id(cls, value: str | None) -> str | None:
        if value is not None and value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    model_config = {"extra": "forbid"}

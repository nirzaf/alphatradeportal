"""Strict contracts for immutable authored promotion revisions."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    StrictStr,
    field_validator,
    model_validator,
)

from app.modules.administration.content_schemas import CampaignAudience
from app.platform.http.action_reason import OptionalActionReason

Caption = Annotated[StrictStr, Field(min_length=1, max_length=500)]


class PromotionRevisionFields(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    product_id: StrictInt = Field(gt=0, alias="productId")
    caption_en: Caption = Field(alias="captionEn")
    caption_ta: Caption = Field(alias="captionTa")
    caption_si: Caption = Field(alias="captionSi")
    campaign_type: Literal["new_products", "promotional_offers"] = Field(alias="campaignType")
    audience: CampaignAudience = Field(default_factory=CampaignAudience)
    reason: OptionalActionReason = Field(default_factory=str)

    @field_validator("caption_en", "caption_ta", "caption_si", mode="before")
    @classmethod
    def normalize_caption(cls, value: object) -> str:
        if not isinstance(value, str) or "\x00" in value:
            raise ValueError("INPUT_INVALID")
        return value.strip()


class PromotionRevisionCreate(PromotionRevisionFields):
    operation_id: UUID = Field(alias="operationId")

    @field_validator("operation_id", mode="before")
    @classmethod
    def canonical_operation_id(cls, value: object) -> str:
        if not isinstance(value, str) or value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value


class PromotionRevisionUpdate(PromotionRevisionCreate):
    expected_version: StrictInt = Field(ge=1, alias="expectedVersion")


class PromotionActionIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    operation_id: UUID = Field(alias="operationId")
    revision_id: str = Field(alias="revisionId", min_length=36, max_length=36)
    reason: OptionalActionReason = Field(default_factory=str)

    @field_validator("operation_id", mode="before")
    @classmethod
    def canonical_operation_id(cls, value: object) -> str:
        if not isinstance(value, str) or value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("revision_id")
    @classmethod
    def canonical_revision_id(cls, value: str) -> str:
        if value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value


class PromotionReviewIn(PromotionActionIn):
    action: Literal["approve", "reject", "revoke"]


class PromotionScheduleIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    operation_id: UUID = Field(alias="operationId")
    revision_id: str = Field(alias="revisionId", min_length=36, max_length=36)
    expected_version: StrictInt = Field(ge=0, alias="expectedVersion")
    starts_at: datetime = Field(alias="startsAt")
    ends_at: datetime = Field(alias="endsAt")
    reason: OptionalActionReason = Field(default_factory=str)

    @field_validator("operation_id", mode="before")
    @classmethod
    def canonical_operation_id(cls, value: object) -> str:
        if not isinstance(value, str) or value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("revision_id")
    @classmethod
    def canonical_revision_id(cls, value: str) -> str:
        if value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("starts_at", "ends_at")
    @classmethod
    def require_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("INPUT_INVALID")
        return value.astimezone(timezone.utc)

    @model_validator(mode="after")
    def coherent_window(self) -> Self:
        if self.ends_at <= self.starts_at or self.ends_at - self.starts_at > timedelta(days=90):
            raise ValueError("INPUT_INVALID")
        return self


class PromotionScheduleCancelIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    operation_id: UUID = Field(alias="operationId")
    expected_version: StrictInt = Field(ge=1, alias="expectedVersion")
    reason: OptionalActionReason = Field(default_factory=str)

    @field_validator("operation_id", mode="before")
    @classmethod
    def canonical_operation_id(cls, value: object) -> str:
        if not isinstance(value, str) or value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value


class PromotionRevisionOut(BaseModel):
    draft_id: str = Field(alias="draftId")
    revision_id: str = Field(alias="revisionId")
    version: int
    created_by: str = Field(alias="createdBy")
    created_at: datetime = Field(alias="createdAt")
    product_id: int = Field(alias="productId")
    product_name: str = Field(alias="productName")
    asset_url: str = Field(alias="assetUrl")
    destination_url: str = Field(alias="destinationUrl")
    caption_en: str = Field(alias="captionEn")
    caption_ta: str = Field(alias="captionTa")
    caption_si: str = Field(alias="captionSi")
    campaign_type: str = Field(alias="campaignType")
    audience: CampaignAudience
    content_hash: str = Field(alias="contentHash")
    status: Literal["draft", "submitted", "approved", "rejected", "revoked"]
    latest_reason: str = Field(alias="latestReason")

    model_config = ConfigDict(populate_by_name=True)


class PromotionScheduleOut(BaseModel):
    id: int
    revision_id: str = Field(alias="revisionId")
    revision_version: int = Field(alias="revisionVersion")
    starts_at: datetime = Field(alias="startsAt")
    ends_at: datetime = Field(alias="endsAt")
    version: int
    active: bool

    model_config = ConfigDict(populate_by_name=True)


class PromotionListOut(BaseModel):
    revisions: list[PromotionRevisionOut]
    schedules: list[PromotionScheduleOut]
    schedule_version: int = Field(alias="scheduleVersion")

    model_config = ConfigDict(populate_by_name=True)


class PromotionProductOption(BaseModel):
    id: int
    name: str
    asset_url: str = Field(alias="assetUrl")

    model_config = ConfigDict(populate_by_name=True)


__all__ = [
    "PromotionActionIn",
    "PromotionListOut",
    "PromotionProductOption",
    "PromotionReviewIn",
    "PromotionRevisionCreate",
    "PromotionRevisionOut",
    "PromotionRevisionUpdate",
    "PromotionScheduleCancelIn",
    "PromotionScheduleIn",
    "PromotionScheduleOut",
]

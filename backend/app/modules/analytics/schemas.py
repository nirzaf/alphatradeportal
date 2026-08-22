from __future__ import annotations

from typing import Literal
from uuid import UUID
import re

from pydantic import BaseModel, ConfigDict, Field, field_validator


EventType = Literal[
    "catalog_view",
    "catalog_search",
    "category_selected",
    "filter_changed",
    "product_view",
    "favourite_toggled",
    "add_to_cart",
    "remove_from_cart",
    "cart_opened",
    "checkout_started",
    "promo_impression",
    "promo_clicked",
]
DeviceClass = Literal["mobile", "tablet", "desktop", "unknown"]
Primitive = str | int | float | bool | None
ALLOWED_METADATA_KEYS = {
    "activeFilterCount",
    "campaignType",
    "inStock",
    "sort",
    "specialOffers",
    "state",
    "zeroResult",
}
POTENTIAL_PII = re.compile(r"(?:[^\s@]+@[^\s@]+\.[^\s@]+|\+?\d[\d\s().-]{6,}\d)")


class CatalogAnalyticsEventIn(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    event_id: UUID = Field(alias="eventId")
    session_id: UUID = Field(alias="sessionId")
    event_type: EventType = Field(alias="eventType")
    product_id: int | None = Field(default=None, alias="productId", gt=0)
    category: str | None = Field(default=None, max_length=100)
    quantity: int | None = Field(default=None, ge=1, le=100_000)
    search_term: str | None = Field(default=None, alias="searchTerm", max_length=100)
    result_count: int | None = Field(default=None, alias="resultCount", ge=0, le=100_000)
    device_class: DeviceClass | None = Field(default=None, alias="deviceClass")
    metadata: dict[str, Primitive] = Field(default_factory=dict, max_length=12)

    @field_validator("category", "search_term", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("text fields must be strings")
        value = " ".join(value.split())
        return None if POTENTIAL_PII.search(value) else value[:100] or None

    @field_validator("metadata")
    @classmethod
    def validate_metadata(cls, value: dict[str, Primitive]) -> dict[str, Primitive]:
        if any(key not in ALLOWED_METADATA_KEYS for key in value):
            raise ValueError("metadata contains an unsupported field")
        if any(len(key) > 40 for key in value):
            raise ValueError("metadata keys are too long")
        if any(isinstance(item, str) and POTENTIAL_PII.search(item) for item in value.values()):
            raise ValueError("metadata contains personal data")
        if sum(len(str(key)) + len(str(item)) for key, item in value.items()) > 4096:
            raise ValueError("metadata is too large")
        return value


class CatalogAnalyticsBatch(BaseModel):
    events: list[CatalogAnalyticsEventIn] = Field(min_length=1, max_length=25)


class CatalogAnalyticsAccepted(BaseModel):
    accepted: int
    duplicates: int

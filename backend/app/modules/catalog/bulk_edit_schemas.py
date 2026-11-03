"""Bounded, explicit intent for reviewed catalog and inventory batches."""

import re
from datetime import datetime, timezone
from decimal import Decimal
from typing import Literal, Self

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    field_validator,
    model_validator,
)

from app.modules.catalog.customer_pricing_schemas import pricing_id
from app.modules.catalog.validation import omittable_non_null_schema


class _Reason(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: StrictStr

    @field_validator("reason")
    @classmethod
    def valid_reason(cls, value: str) -> str:
        value = value.strip()
        if "\0" in value or not 10 <= len(value) <= 500:
            raise ValueError("INPUT_INVALID")
        return value


class BulkProductSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    product_id: StrictStr
    expected_updated_at: datetime

    @field_validator("product_id", mode="before")
    @classmethod
    def valid_product(cls, value: object) -> str:
        return pricing_id(value)

    @field_validator("expected_updated_at")
    @classmethod
    def aware_timestamp(cls, value: datetime) -> datetime:
        if value.utcoffset() is None:
            raise ValueError("INPUT_INVALID")
        return value.astimezone(timezone.utc)


class BulkCatalogChanges(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: StrictStr | None = Field(
        default=None, min_length=1, max_length=180, json_schema_extra=omittable_non_null_schema
    )
    description: StrictStr | None = Field(
        default=None, max_length=10000, json_schema_extra=omittable_non_null_schema
    )
    category: StrictStr | None = Field(
        default=None, min_length=1, max_length=100, json_schema_extra=omittable_non_null_schema
    )
    additional_category_ids: list[StrictStr] | None = Field(
        default=None, max_length=100, json_schema_extra=omittable_non_null_schema
    )
    price: Decimal | None = Field(
        default=None,
        gt=0,
        max_digits=14,
        decimal_places=2,
        json_schema_extra=omittable_non_null_schema,
    )
    old_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    offer_price: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    offer_starts_at: datetime | None = None
    offer_ends_at: datetime | None = None
    badge: StrictStr | None = Field(default=None, max_length=40)
    featured_rank: StrictInt | None = Field(
        default=None, ge=0, le=2147483647, json_schema_extra=omittable_non_null_schema
    )
    minimum_order: StrictInt | None = Field(
        default=None, ge=1, le=2147483647, json_schema_extra=omittable_non_null_schema
    )
    order_increment: StrictInt | None = Field(
        default=None, ge=1, le=2147483647, json_schema_extra=omittable_non_null_schema
    )
    max_quantity: StrictInt | None = Field(default=None, ge=1, le=2147483647)
    low_stock_threshold: StrictInt | None = Field(default=None, ge=0, le=2147483647)
    show_stock_to_buyers: StrictBool | None = Field(
        default=None, json_schema_extra=omittable_non_null_schema
    )
    active: StrictBool | None = Field(default=None, json_schema_extra=omittable_non_null_schema)

    @field_validator("name", "description", "category", "badge", mode="before")
    @classmethod
    def clean_text(cls, value: object) -> object:
        if isinstance(value, str):
            if "\0" in value:
                raise ValueError("INPUT_INVALID")
            return value.strip()
        return value

    @field_validator(
        "price", "old_price", "offer_price", mode="before", json_schema_input_type=str | None
    )
    @classmethod
    def money(cls, value: object) -> Decimal | None:
        if value is None:
            return None
        if not isinstance(value, str) or not re.fullmatch(
            r"(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?", value
        ):
            raise ValueError("INPUT_INVALID")
        return Decimal(value).quantize(Decimal("0.01"))

    @field_validator("additional_category_ids", mode="before")
    @classmethod
    def category_ids(cls, value: object) -> object:
        if value is None:
            return None
        if not isinstance(value, list):
            raise ValueError("INPUT_INVALID")
        ids = [pricing_id(item) for item in value]
        if len(set(ids)) != len(ids):
            raise ValueError("INPUT_INVALID")
        return ids

    @field_validator("offer_starts_at", "offer_ends_at")
    @classmethod
    def aware_offer_timestamp(cls, value: datetime | None) -> datetime | None:
        if value is not None:
            if value.utcoffset() is None:
                raise ValueError("INPUT_INVALID")
            return value.astimezone(timezone.utc)
        return None

    @model_validator(mode="after")
    def explicit_nonnullable_fields(self) -> Self:
        nullable = {
            "old_price",
            "offer_price",
            "offer_starts_at",
            "offer_ends_at",
            "badge",
            "max_quantity",
            "low_stock_threshold",
        }
        if not self.model_fields_set or any(
            getattr(self, field) is None for field in self.model_fields_set - nullable
        ):
            raise ValueError("INPUT_INVALID")
        return self


class BulkEditPreview(_Reason):
    mode: Literal["catalog"]
    products: list[BulkProductSelection] = Field(min_length=1, max_length=500)
    changes: BulkCatalogChanges

    @model_validator(mode="after")
    def distinct_products(self) -> Self:
        ids = [item.product_id for item in self.products]
        if len(ids) != len(set(ids)):
            raise ValueError("INPUT_INVALID")
        return self


class BulkInventoryLine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    product_id: StrictStr
    location_id: StrictStr
    expected_balance_version: StrictInt = Field(ge=0, le=2147483647)
    delta_on_hand: StrictInt = Field(ge=-2147483647, le=2147483647)
    delta_non_sellable: StrictInt = Field(ge=-2147483647, le=2147483647)

    @field_validator("product_id", "location_id", mode="before")
    @classmethod
    def valid_id(cls, value: object) -> str:
        return pricing_id(value)


class BulkInventoryProposalPreview(_Reason):
    mode: Literal["inventory_proposals"]
    reason_code: Literal["damage", "audit_correction", "restock", "write_off", "other"]
    lines: list[BulkInventoryLine] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def distinct_lines(self) -> Self:
        keys = [(item.product_id, item.location_id) for item in self.lines]
        if len(keys) != len(set(keys)):
            raise ValueError("INPUT_INVALID")
        return self

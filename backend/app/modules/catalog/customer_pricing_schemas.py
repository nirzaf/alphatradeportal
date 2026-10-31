"""Exact private commercial rule commands; no client-selected unit snapshot or identity role."""

import re
from datetime import datetime
from decimal import Decimal
from typing import Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    field_serializer,
    field_validator,
    model_validator,
)


def pricing_id(value: object) -> str:
    if (
        not isinstance(value, str)
        or not re.fullmatch(r"[1-9][0-9]{0,18}", value)
        or int(value) > 9223372036854775807
    ):
        raise ValueError("INPUT_INVALID")
    return value


def pricing_money(value: object) -> Decimal:
    # Wire values are strings; never silently round a JSON float/subcent value.
    if not isinstance(value, str) or not re.fullmatch(
        r"(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?", value
    ):
        raise ValueError("INPUT_INVALID")
    result = Decimal(value)
    if not result.is_finite() or result <= 0:
        raise ValueError("INPUT_INVALID")
    return result.quantize(Decimal("0.01"))


class PriceRuleReason(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: StrictStr

    @field_validator("reason", mode="before")
    @classmethod
    def valid_reason(cls, value: object) -> str:
        if not isinstance(value, str) or "\0" in value or not 10 <= len(value.strip()) <= 500:
            raise ValueError("INPUT_INVALID")
        return value.strip()


class PriceRuleCreate(PriceRuleReason):
    operation_id: UUID
    product_id: StrictStr
    buyer_id: StrictStr | None = None
    customer_category_id: StrictStr | None = None
    min_quantity: StrictInt = Field(gt=0, le=2147483647)
    unit_price: Decimal = Field(gt=0, max_digits=14, decimal_places=2)
    currency: Literal["LKR"]

    @field_validator("operation_id", mode="before")
    @classmethod
    def operation(cls, value: object) -> str:
        if not isinstance(value, str) or value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("product_id", "buyer_id", "customer_category_id", mode="before")
    @classmethod
    def identity(cls, value: object) -> str | None:
        return None if value is None else pricing_id(value)

    @field_validator("unit_price", mode="before", json_schema_input_type=str)
    @classmethod
    def money(cls, value: object) -> Decimal:
        return pricing_money(value)

    @field_serializer("unit_price")
    def wire_money(self, value: Decimal) -> str:
        return f"{value:.2f}"

    @model_validator(mode="after")
    def exactly_one_target(self) -> Self:
        if (self.buyer_id is None) == (self.customer_category_id is None):
            raise ValueError("INPUT_INVALID")
        return self


class PriceRulePatch(PriceRuleReason):
    expected_version: StrictInt = Field(gt=0, le=2147483647)
    unit_price: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    active: StrictBool | None = None

    @field_validator("unit_price", mode="before", json_schema_input_type=str)
    @classmethod
    def money(cls, value: object) -> Decimal:
        return pricing_money(value)

    @field_serializer("unit_price")
    def wire_money(self, value: Decimal | None) -> str | None:
        return f"{value:.2f}" if value is not None else None

    @model_validator(mode="after")
    def change_is_nonempty(self) -> Self:
        changed = self.model_fields_set - {"expected_version", "reason"}
        if not changed or any(getattr(self, key) is None for key in changed):
            raise ValueError("INPUT_INVALID")
        return self


class PriceRuleOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    product_id: str
    buyer_id: str | None
    customer_category_id: str | None
    min_quantity: int
    unit_price: Decimal
    currency: Literal["LKR"]
    price_unit: str
    pieces_per_unit: int
    custom_unit_label: str | None
    inventory_unit_version: int
    active: bool
    version: int
    created_at: datetime
    updated_at: datetime

    @field_serializer("unit_price")
    def wire_money(self, value: Decimal) -> str:
        return f"{value:.2f}"


class PriceRulePage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rows: list[PriceRuleOut]
    total_count: int
    page: int
    limit: int


class PriceRuleCreated(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    version: Literal[1] = 1
    status: Literal["created"] = "created"
    operation_id: UUID
    replayed: bool = False


class PriceRuleUpdated(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    version: int
    status: Literal["updated", "noop"]


class PriceQuoteItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    product_id: StrictStr
    quantity: StrictInt = Field(gt=0, le=2147483647)

    @field_validator("product_id", mode="before")
    @classmethod
    def identity(cls, value: object) -> str:
        return pricing_id(value)


class PriceQuoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[PriceQuoteItem] = Field(min_length=1, max_length=100)


class PriceQuoteLine(BaseModel):
    product_id: str
    quantity: int
    regular_price: Decimal
    effective_price: Decimal
    comparison_price: Decimal | None
    line_total: Decimal
    price_source: Literal["base", "offer", "category_rule", "buyer_rule"]
    price_rule_id: str | None
    price_rule_version: int | None
    price_unit: str
    pieces_per_unit: int
    custom_unit_label: str | None
    inventory_unit_version: int
    quantity_pricing_available: bool

    @field_serializer("regular_price", "effective_price", "line_total")
    def money(self, value: Decimal) -> str:
        return format(value, ".2f")

    @field_serializer("comparison_price")
    def comparison_money(self, value: Decimal | None) -> str | None:
        return None if value is None else format(value, ".2f")


class PriceQuoteOut(BaseModel):
    items: list[PriceQuoteLine]
    total: Decimal
    currency: Literal["LKR"] = "LKR"
    pricing_revision: int
    as_of_utc: datetime
    next_offer_boundary_at: datetime | None

    @field_serializer("total")
    def money(self, value: Decimal) -> str:
        return format(value, ".2f")

"""Strict staff-only contracts for attribution and report adjustments."""

import re
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_validator, model_validator

PositiveId = Annotated[StrictInt, Field(gt=0, le=9223372036854775807)]
NonnegativeUnits = Annotated[StrictInt, Field(ge=0, le=2147483647)]


class SalesCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str = Field(min_length=10, max_length=500)

    @field_validator("reason", mode="before")
    @classmethod
    def trim_reason(cls, value):
        return value.strip() if isinstance(value, str) else value


class SalesAttributionUpdate(SalesCommand):
    sales_owner_id: PositiveId | None
    expected_version: PositiveId


class SalesAttributionOut(BaseModel):
    sales_owner_id: int | None
    sales_attribution_version: int
    sales_attribution_source: str
    business_type_snapshot: str | None
    business_type_key: str | None
    editable: bool
    attribution_quality: str


class AdjustmentOperation(SalesCommand):
    operation_id: str

    @field_validator("operation_id")
    @classmethod
    def canonical_uuid(cls, value):
        return str(UUID(value))


class SalesAdjustmentCreate(AdjustmentOperation):
    order_item_id: PositiveId
    kind: Literal["return", "value_credit"]
    selling_units_reduction: NonnegativeUnits
    value_reduction: str
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    claim_id: PositiveId | None = None
    reason_code: Literal["return_confirmed", "pricing_correction", "goodwill", "other"]
    external_reference: str | None = Field(default=None, max_length=120)

    @field_validator("value_reduction")
    @classmethod
    def canonical_money(cls, value):
        if not re.fullmatch(r"(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?", value):
            raise ValueError(
                "Expected finite nonnegative decimal string with at most two decimal places"
            )
        return format(Decimal(value), ".2f")

    @field_validator("external_reference", mode="before")
    @classmethod
    def trim_reference(cls, value):
        return (value.strip() or None) if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_kind(self):
        if self.kind == "return" and self.selling_units_reduction == 0:
            raise ValueError("A return requires positive selling units")
        if self.kind == "value_credit" and (
            self.selling_units_reduction != 0 or Decimal(self.value_reduction) <= 0
        ):
            raise ValueError("A value credit requires positive value and zero selling units")
        return self


class SalesAdjustmentReversal(AdjustmentOperation):
    pass


class SalesAdjustmentOut(BaseModel):
    id: int
    order_id: int
    order_item_id: int
    kind: str
    selling_units_reduction: int
    value_reduction: str
    currency: str
    claim_id: int | None
    reverses_adjustment_id: int | None
    reason_code: str
    reason: str
    external_reference: str | None
    operation_id: str
    actor_id: int
    created_at: datetime


class SalesAdjustmentLineContext(BaseModel):
    order_item_id: int
    remaining_selling_units: int | None
    remaining_value: str | None
    pieces_per_unit: int | None
    value_complete: bool
    quantity_complete: bool


class SalesAdjustmentHistory(BaseModel):
    items: list[SalesAdjustmentOut]
    lines: list[SalesAdjustmentLineContext]
    page: int
    limit: int
    total: int

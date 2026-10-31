"""Explicit count scope and nullable observations; counts are never stock writes."""

from typing import Literal
from uuid import UUID

from app.modules.inventory.ledger_schemas import Quantity, Version
from app.modules.inventory.location_schemas import location_id
from app.modules.inventory.movement_schemas import InventoryOperation
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StrictStr, field_validator

CountStatus = Literal["open", "submitted", "applied", "cancelled"]


class CountCreate(InventoryOperation):
    location_id: StrictStr
    product_ids: list[StrictStr] = Field(min_length=1, max_length=500)

    @field_validator("location_id", mode="before")
    @classmethod
    def location(cls, value: object) -> str:
        result = location_id(value)
        if result is None:
            raise ValueError("INPUT_INVALID")
        return result

    @field_validator("product_ids")
    @classmethod
    def products(cls, values: list[str]) -> list[str]:
        for value in values:
            location_id(value)
        return values


class CountObservation(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    product_id: StrictStr
    counted_sellable: Quantity = Field(
        description="Physically present sellable units, including reserved and picked stock."
    )
    counted_non_sellable: Quantity

    @field_validator("product_id", mode="before")
    @classmethod
    def product(cls, value: object) -> str:
        result = location_id(value)
        if result is None:
            raise ValueError("INPUT_INVALID")
        return result


class CountRecord(BaseModel):
    # Version-only recording: an ambiguous response requires a fresh read, not
    # an invented UUID replay promise. Creation/apply retain explicit operations.
    model_config = ConfigDict(extra="forbid", frozen=True)
    expected_version: Version
    lines: list[CountObservation] = Field(min_length=1, max_length=500)


class CountSubmit(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    expected_version: Version
    reason: StrictStr

    @field_validator("reason", mode="before")
    @classmethod
    def reason_text(cls, value: object) -> str:
        return InventoryOperation.reason_text(value)


class CountLineOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Current catalog labels are added by the joined GET projection only.
    sku: str | None = None
    product_name: str | None = None
    product_id: str
    baseline_on_hand: int
    baseline_reserved: int
    baseline_non_sellable: int
    baseline_picked: int
    baseline_version: int
    inventory_unit_version: int
    price_unit: str
    pieces_per_unit: int
    custom_unit_label: str | None
    counted_sellable: int | None
    counted_non_sellable: int | None
    counted_on_hand: int | None = None
    delta_on_hand: int | None = None
    delta_non_sellable: int | None = None


class CountHeaderOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    location_id: str
    status: CountStatus
    version: int
    created_by: str
    counted_by: str | None
    approved_by: str | None
    reason: str
    decision_reason: str | None
    command_id: str | None
    operation_id: UUID = Field(
        description="Creation UUID only; recording/submission use optimistic versions."
    )
    created_at: AwareDatetime
    submitted_at: AwareDatetime | None
    applied_at: AwareDatetime | None
    replayed: bool = False


class CountOut(CountHeaderOut):
    lines: list[CountLineOut]


class CountSummary(CountHeaderOut):
    line_count: int


class CountPage(BaseModel):
    rows: list[CountSummary]
    total_count: int
    page: int
    limit: int


class CountDecision(InventoryOperation):
    expected_version: Version
    decision: Literal["apply", "reject"]


class CountCancel(CountSubmit):
    """Creator cancellation is version-only, with read/review after ambiguity."""

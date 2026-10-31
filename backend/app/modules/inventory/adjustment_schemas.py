"""Strict proposal/decision inputs and immutable inventory review previews."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from app.modules.inventory.ledger_schemas import Quantity, SignedQuantity, Version
from app.modules.inventory.location_schemas import location_id
from app.modules.inventory.movement_schemas import InventoryOperation
from pydantic import BaseModel, ConfigDict, Field, StrictStr, field_validator

AdjustmentReason = Literal["damage", "audit_correction", "restock", "write_off", "other"]


class AdjustmentLineCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    product_id: StrictStr
    location_id: StrictStr
    delta_on_hand: SignedQuantity
    delta_non_sellable: SignedQuantity
    expected_balance_version: Quantity

    @field_validator("product_id", "location_id", mode="before")
    @classmethod
    def identifier(cls, value: object) -> str:
        result = location_id(value)
        if result is None:
            raise ValueError("INPUT_INVALID")
        return result


class AdjustmentCreate(InventoryOperation):
    reason_code: AdjustmentReason
    lines: list[AdjustmentLineCreate] = Field(min_length=1, max_length=100)


class AdjustmentLineOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    product_id: str
    location_id: str
    delta_on_hand: int
    delta_non_sellable: int
    expected_balance_version: int
    expected_unit_version: int
    baseline_on_hand: int
    baseline_reserved: int
    baseline_non_sellable: int
    baseline_picked: int
    preview_on_hand: int
    preview_non_sellable: int
    preview_available: int
    price_unit: str
    pieces_per_unit: int
    custom_unit_label: str | None


class AdjustmentHeaderOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    status: Literal["submitted", "applied", "rejected", "cancelled"]
    version: int
    reason_code: AdjustmentReason
    reason: str
    created_by: str
    created_at: datetime
    operation_id: UUID
    replayed: bool
    decided_by: str | None = None
    decision_reason: str | None = None
    decided_at: datetime | None = None
    command_id: str | None = None
    decision_operation_id: UUID | None = None


class AdjustmentOut(AdjustmentHeaderOut):
    lines: list[AdjustmentLineOut]


class AdjustmentSummary(AdjustmentHeaderOut):
    line_count: int


class AdjustmentPage(BaseModel):
    rows: list[AdjustmentSummary]
    total_count: int
    page: int
    limit: int


class AdjustmentCancel(InventoryOperation):
    expected_version: Version


class AdjustmentDecision(AdjustmentCancel):
    decision: Literal["apply", "reject"]

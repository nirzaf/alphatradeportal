"""Frozen internal posting intent and bounded inventory receipts; never HTTP inputs."""

from datetime import datetime
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictInt, model_validator

Identifier = Annotated[StrictInt, Field(gt=0, le=9223372036854775807)]
Quantity = Annotated[StrictInt, Field(ge=0, le=2147483647)]
SignedQuantity = Annotated[StrictInt, Field(ge=-2147483647, le=2147483647)]
Version = Annotated[StrictInt, Field(gt=0, le=2147483647)]
InventoryCommandKind = Literal[
    "opening",
    "receipt",
    "transfer",
    "reserve",
    "release",
    "pick",
    "unpick",
    "relocate",
    "dispatch",
    "adjustment",
    "count_reconcile",
    "return_receive",
    "return_restock",
    "return_write_off",
    "adjustment_decision",
    "count_decision",
]


class InventorySource(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    type: Literal["manual", "opening", "order_effect", "adjustment", "count", "return"]
    id: Identifier | None = None
    version: Version | None = None

    @model_validator(mode="after")
    def derived_identity(self) -> Self:
        if self.type != "manual" and (self.id is None or self.version is None):
            raise ValueError("INPUT_INVALID")
        return self


class BalanceDelta(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    product_id: Identifier
    location_id: Identifier
    on_hand: SignedQuantity = 0
    reserved: SignedQuantity = 0
    non_sellable: SignedQuantity = 0
    picked: SignedQuantity = 0
    # Zero asserts that no balance exists; persisted balance versions start at 1.
    expected_version: Quantity | None = None


class AllocationChange(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    order_item_id: Identifier
    product_id: Identifier
    location_id: Identifier
    quantity_delta: SignedQuantity = 0
    picked_delta: SignedQuantity = 0
    inventory_unit_version: Version
    # Optional explicit attribution for release/dispatch. Omitted inputs retain
    # their original canonical intent hash and grouped movement behavior.
    on_hand_delta: SignedQuantity | None = None


class InventoryBalanceResult(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    product_id: str
    location_id: str
    on_hand: Quantity
    reserved: Quantity
    non_sellable: Quantity
    picked: Quantity
    available: Quantity
    version: Version
    price_unit: str
    pieces_per_unit: Version
    custom_unit_label: str | None
    inventory_unit_version: Version


class InventoryProductResult(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    product_id: str
    stock: Quantity
    reserved_stock: Quantity
    non_sellable_stock: Quantity
    available_stock: Quantity
    inventory_initialized: bool
    inventory_unit_version: Version


class InventoryResult(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str  # InventoryCommand ID; order/header IDs belong to their own domains.
    operation_id: UUID
    kind: InventoryCommandKind
    status: Literal["recorded", "noop"]
    replayed: bool
    # Version of the owned order effect; manual balance versions are per row.
    version: Version | None = None
    balances: list[InventoryBalanceResult]
    products: list[InventoryProductResult]
    created_at: datetime


class ReturnReceiptStockLine(BaseModel):
    """Order-owned immutable unit facts and derived quarantine intent; not HTTP input."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    product_id: Identifier
    location_id: Identifier
    quantity: Version
    expected_balance_version: Quantity
    price_unit: str
    pieces_per_unit: Version
    custom_unit_label: str | None
    inventory_unit_version: Version

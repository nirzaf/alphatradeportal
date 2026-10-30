"""Bounded private quantity/history projections; no financial valuation."""

from datetime import datetime
from typing import Literal

from app.modules.inventory.ledger_schemas import InventoryCommandKind
from pydantic import BaseModel, ConfigDict


class QuantityBasis(BaseModel):
    price_unit: str
    pieces_per_unit: int
    custom_unit_label: str | None
    inventory_unit_version: int


class InventoryBalanceRow(QuantityBasis):
    active: bool | None = None
    product_id: str
    sku: str
    product_name: str
    location_id: str | None
    location_path: list[str]
    location_path_ids: list[str]
    location_is_system_unallocated: bool
    inventory_initialized: bool
    provenance: Literal["location_balance", "legacy_counters", "initialized_empty"]
    on_hand: int
    reserved: int
    non_sellable: int
    picked: int | None
    available: int
    balance_version: int | None


class InventoryBalancePage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rows: list[InventoryBalanceRow]
    total_count: int
    page: int
    limit: int


class MovementPerson(BaseModel):
    id: str
    name: str | None
    provenance: Literal["current_profile"] = "current_profile"


class MovementRow(QuantityBasis):
    id: str
    product_id: str
    sku: str
    product_name: str
    location_id: str
    location_path: list[str]
    location_path_ids: list[str]
    location_is_system_unallocated: bool
    command_id: str
    kind: InventoryCommandKind
    source_type: str
    source_id: str | None
    source_version: int | None
    reason_code: str | None
    reason: str | None
    reference: str | None
    actor: MovementPerson | None
    operator: MovementPerson | None
    order_id: str | None
    order_number: str | None
    order_item_id_snapshot: str | None
    delta_on_hand: int
    delta_reserved: int
    delta_non_sellable: int
    delta_picked: int
    after_on_hand: int
    after_reserved: int
    after_non_sellable: int
    after_picked: int
    created_at: datetime


class MovementPage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rows: list[MovementRow]
    total_count: int
    page: int
    limit: int
    order_references_visible: bool

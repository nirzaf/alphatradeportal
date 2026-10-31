"""Strict documented operator commands; derived deltas are never HTTP input."""

from typing import Literal
from uuid import UUID

from app.modules.inventory.ledger_schemas import Quantity, Version
from app.modules.inventory.location_schemas import location_id
from pydantic import BaseModel, ConfigDict, StrictBool, StrictStr, field_validator


class InventoryOperation(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    operation_id: UUID
    reason: StrictStr

    @field_validator("operation_id", mode="before")
    @classmethod
    def operation(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("INPUT_INVALID")
        if value != str(UUID(value)):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("reason", mode="before")
    @classmethod
    def reason_text(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("INPUT_INVALID")
        result = value.strip()
        if "\x00" in result or not 10 <= len(result) <= 500:
            raise ValueError("INPUT_INVALID")
        return result

    @field_validator(
        "product_id",
        "location_id",
        "from_location_id",
        "to_location_id",
        "order_item_id",
        mode="before",
        check_fields=False,
    )
    @classmethod
    def identifier(cls, value: object) -> str:
        result = location_id(value)
        if result is None:
            raise ValueError("INPUT_INVALID")
        return result


class ReceiptCreate(InventoryOperation):
    product_id: StrictStr
    location_id: StrictStr
    quantity: Version
    non_sellable: StrictBool
    expected_balance_version: Quantity
    expected_unit_version: Version | None = None
    reference: StrictStr

    @field_validator("reference", mode="before")
    @classmethod
    def reference_text(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("INPUT_INVALID")
        result = value.strip()
        if "\x00" in result or not 1 <= len(result) <= 120:
            raise ValueError("INPUT_INVALID")
        return result


class TransferCreate(InventoryOperation):
    reference: StrictStr | None = None
    expected_unit_version: Version | None = None

    @field_validator("reference", mode="before")
    @classmethod
    def reference_text(cls, value: object) -> str:
        return ReceiptCreate.reference_text(value)

    product_id: StrictStr
    from_location_id: StrictStr
    to_location_id: StrictStr
    quantity: Version
    stock_state: Literal["sellable", "non_sellable"]
    expected_from_balance_version: Quantity
    expected_to_balance_version: Quantity


class PickCreate(InventoryOperation):
    order_item_id: StrictStr
    from_location_id: StrictStr
    to_location_id: StrictStr
    quantity: Version
    expected_inventory_effect_version: Quantity
    action: Literal["pick", "unpick", "relocate"]

"""Physical-return intent/read contracts, independent of money and claim decisions."""

import re
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictStr,
    field_validator,
    model_validator,
)
from pydantic_core import PydanticCustomError

from app.modules.inventory.public import InventoryOperation, Quantity, Version


def _identity(value: str) -> str:
    if not re.fullmatch(r"[1-9][0-9]{0,18}", value) or int(value) > 9223372036854775807:
        raise ValueError("INPUT_INVALID")
    return value


ReturnId = Annotated[StrictStr, AfterValidator(_identity)]
ReturnStatus = Literal["authorized", "receiving", "received", "closed", "cancelled"]


class ReturnAuthorizeLine(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    claim_item_id: ReturnId
    quantity: Version


class ReturnAuthorize(InventoryOperation):
    claim_id: ReturnId
    lines: list[ReturnAuthorizeLine] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def unique_lines(self) -> Self:
        if len({line.claim_item_id for line in self.lines}) != len(self.lines):
            raise PydanticCustomError("duplicate_line", "DUPLICATE_LINE")
        return self


class ReturnReceiveLine(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    return_line_id: ReturnId
    location_id: ReturnId
    quantity: Version
    expected_balance_version: Quantity


class ReturnReceive(InventoryOperation):
    expected_version: Version
    reference: StrictStr
    lines: list[ReturnReceiveLine] = Field(min_length=1, max_length=100)

    @field_validator("reference", mode="before")
    @classmethod
    def reference_text(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("INPUT_INVALID")
        result = value.strip()
        if "\0" in result or not 1 <= len(result) <= 120:
            raise ValueError("INPUT_INVALID")
        return result

    @model_validator(mode="after")
    def unique_lines(self) -> Self:
        if len({(line.return_line_id, line.location_id) for line in self.lines}) != len(self.lines):
            raise PydanticCustomError("duplicate_line", "DUPLICATE_LINE")
        return self


class ReturnInspect(InventoryOperation):
    expected_version: Version
    receipt_line_id: ReturnId
    restock_quantity: Quantity
    write_off_quantity: Quantity
    expected_balance_version: Quantity

    @model_validator(mode="after")
    def positive_disposition(self) -> Self:
        if not 1 <= self.restock_quantity + self.write_off_quantity <= 2147483647:
            raise ValueError("INPUT_INVALID")
        return self


class ReturnClose(InventoryOperation):
    expected_version: Version
    waive_unreceived: StrictBool = False


class ReturnCancel(InventoryOperation):
    expected_version: Version


class PhysicalReturnLineOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    claim_item_id: str
    order_item_id: str
    product_id: str
    authorized_quantity: int
    received_quantity: int
    disposed_quantity: int
    price_unit: str
    pieces_per_unit: int
    custom_unit_label: str | None
    inventory_unit_version: int


class PhysicalReturnHeaderOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    order_id: str
    claim_id: str
    status: ReturnStatus
    version: int
    created_by: str
    reason: str
    operation_id: UUID
    created_at: AwareDatetime
    closed_at: AwareDatetime | None
    replayed: bool = False


class PhysicalReturnOut(PhysicalReturnHeaderOut):
    lines: list[PhysicalReturnLineOut]


class PhysicalReturnSummary(PhysicalReturnHeaderOut):
    line_count: int


class PhysicalReturnPage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rows: list[PhysicalReturnSummary]
    total_count: int
    page: int
    limit: int


class ReturnReceiptLineOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    return_line_id: str
    product_id: str
    location_id: str
    quantity: int
    price_unit: str
    pieces_per_unit: int
    custom_unit_label: str | None
    inventory_unit_version: int


class ReturnReceiptOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    return_id: str
    received_by: str
    reason: str
    reference: str
    operation_id: UUID
    command_id: str
    created_at: AwareDatetime
    replayed: bool = False
    lines: list[ReturnReceiptLineOut]


class ReturnInspectionOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    return_id: str
    receipt_line_id: str
    inspected_by: str
    restock_quantity: int
    write_off_quantity: int
    reason: str
    operation_id: UUID
    command_id: str
    created_at: AwareDatetime
    replayed: bool = False


class ReturnTerminalOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    return_id: str
    operation_id: UUID
    actor_id: str
    action: Literal["close", "cancel"]
    status: Literal["closed", "cancelled"]
    version: int
    reason: str
    waive_unreceived: bool
    closed_at: AwareDatetime
    replayed: bool = False


class ReturnAuthorizationOption(BaseModel):
    model_config = ConfigDict(extra="forbid")
    claim_id: str
    claim_item_id: str
    order_item_id: str
    product_id: str
    product_name: str | None
    claimed_quantity: int
    shipped_quantity: int | None
    maximum_quantity: int
    blocked_code: str | None
    price_unit: str | None
    pieces_per_unit: int | None
    custom_unit_label: str | None


class ReturnAuthorizationPage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rows: list[ReturnAuthorizationOption]
    total_count: int
    page: int
    limit: int


class ReturnReceivedLineOut(ReturnReceiptLineOut):
    receipt_id: str
    received_by: str
    received_at: AwareDatetime
    reference: str
    disposed_quantity: int


class ReturnReceivedPage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rows: list[ReturnReceivedLineOut]
    total_count: int
    page: int
    limit: int

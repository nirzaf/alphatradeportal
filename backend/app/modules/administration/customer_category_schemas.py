"""Strict private commercial category contracts, independent of buyer profile fields."""

import re
from datetime import datetime
from typing import Literal, Self
from uuid import UUID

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


def label(value: object) -> str:
    if not isinstance(value, str) or "\0" in value or not 1 <= len(value.strip()) <= 80:
        raise ValueError("INPUT_INVALID")
    return value.strip()


class CustomerCategoryLabels(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ta: StrictStr | None = None
    si: StrictStr | None = None

    @field_validator("ta", "si", mode="before")
    @classmethod
    def valid_label(cls, value: object) -> str:
        return label(value)


class CustomerCategoryCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operation_id: UUID
    code: StrictStr
    name: StrictStr
    localized: CustomerCategoryLabels = Field(default_factory=CustomerCategoryLabels)

    @field_validator("operation_id", mode="before")
    @classmethod
    def operation(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("INPUT_INVALID")
        try:
            if value != str(UUID(value)):
                raise ValueError("INPUT_INVALID")
        except (ValueError, AttributeError) as exc:
            raise ValueError("INPUT_INVALID") from exc
        return value

    @field_validator("code", mode="before")
    @classmethod
    def normalized_code(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("INPUT_INVALID")
        result = value.strip().upper()
        if not re.fullmatch(r"[A-Z0-9_-]{1,30}", result):
            raise ValueError("INPUT_INVALID")
        return result

    @field_validator("name", mode="before")
    @classmethod
    def valid_name(cls, value: object) -> str:
        return label(value)


class CustomerCategoryPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_version: StrictInt = Field(gt=0, le=2147483647)
    name: StrictStr | None = None
    localized: CustomerCategoryLabels | None = None
    active: StrictBool | None = None

    @field_validator("name", mode="before")
    @classmethod
    def valid_name(cls, value: object) -> str:
        return label(value)

    @model_validator(mode="after")
    def nonempty(self) -> Self:
        fields = self.model_fields_set - {"expected_version"}
        if not fields or any(getattr(self, key) is None for key in fields):
            raise ValueError("INPUT_INVALID")
        return self


class CustomerCategoryOut(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)
    id: str
    code: str
    name: str
    localized: dict[str, str]
    active: bool
    version: int
    created_at: datetime
    updated_at: datetime


class CustomerCategoryPage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rows: list[CustomerCategoryOut]
    total_count: int
    page: int
    limit: int


class CustomerCategoryCreated(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    version: Literal[1] = 1
    status: Literal["created"] = "created"
    operation_id: UUID
    replayed: bool = False


class CustomerCategoryUpdated(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    version: int
    status: Literal["updated", "noop"]


class BuyerCategoryPut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operation_id: UUID
    category_id: StrictStr | None
    expected_version: StrictInt = Field(ge=0, le=2147483647)
    reason: StrictStr

    @field_validator("operation_id", mode="before")
    @classmethod
    def operation(cls, value: object) -> str:
        return CustomerCategoryCreate.operation(value)

    @field_validator("category_id", mode="before")
    @classmethod
    def category(cls, value: object) -> str | None:
        if value is None:
            return None
        if (
            not isinstance(value, str)
            or not re.fullmatch(r"[1-9][0-9]{0,18}", value)
            or int(value) > 9223372036854775807
        ):
            raise ValueError("INPUT_INVALID")
        return value

    @field_validator("reason", mode="before")
    @classmethod
    def valid_reason(cls, value: object) -> str:
        if not isinstance(value, str) or "\0" in value or not 10 <= len(value.strip()) <= 500:
            raise ValueError("INPUT_INVALID")
        return value.strip()


class BuyerCategoryOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    buyer_id: str
    buyer_status: str
    eligible: bool
    category_id: str | None
    category: CustomerCategoryOut | None
    version: int
    changed_by: str | None
    changed_at: datetime | None
    pricing_revision: int


class BuyerCategoryResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    buyer_id: str
    category_id: str | None
    version: int
    status: Literal["assigned", "cleared", "noop"]
    operation_id: UUID
    replayed: bool = False
    pricing_revision: int
    changed_by: str | None
    changed_at: datetime | None


class PricingBuyerOption(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    business_name: str


class PricingBuyerPage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rows: list[PricingBuyerOption]
    total_count: int
    page: int
    limit: int

from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, field_validator


class BuyerOut(BaseModel):
    id: int
    business: str
    contact: str
    district: str | None = None
    type: str | None = None
    status: str
    spend: Decimal
    orders: int = 0
    lastActive: str = ""

    model_config = {"from_attributes": True}


class BuyerStatusUpdate(BaseModel):
    id: int
    status: Literal["active", "suspended", "disabled", "rejected"]
    reason: str | None = Field(default=None, max_length=500)
    expected_status: str | None = Field(default=None, max_length=32)

    @field_validator("reason", mode="before")
    @classmethod
    def normalize_reason(cls, value: object) -> object:
        if value is None:
            return None
        if not isinstance(value, str):
            return value
        return value.strip() or None


class BuyerListResponse(BaseModel):
    buyers: list[BuyerOut]
    page: int = 1
    limit: int = 10
    totalCount: int = 0
    nextPage: int | None = None

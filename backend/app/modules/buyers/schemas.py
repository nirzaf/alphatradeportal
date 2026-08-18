from decimal import Decimal

from typing import Literal

from pydantic import BaseModel, Field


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
    # Mandatory for rejections and suspensions (spec §6.2)
    reason: str | None = Field(default=None, max_length=500)


class BuyerListResponse(BaseModel):
    buyers: list[BuyerOut]
    page: int = 1
    limit: int = 10
    totalCount: int = 0
    nextPage: int | None = None

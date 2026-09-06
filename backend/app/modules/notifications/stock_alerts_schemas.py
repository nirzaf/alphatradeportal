from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

StockAlertChannel = Literal["in_app", "email", "sms"]


class StockAlertCreate(BaseModel):
    product_id: int = Field(alias="productId", gt=0)
    channels: list[StockAlertChannel] = Field(default_factory=lambda: ["in_app"], max_length=3)

    model_config = {"extra": "forbid", "populate_by_name": True}


class StockAlertOut(BaseModel):
    id: int
    product_id: int = Field(alias="productId")
    channels: list[StockAlertChannel]
    active: bool
    notified_cycle: int | None = Field(alias="notifiedCycle")

    model_config = {"populate_by_name": True}

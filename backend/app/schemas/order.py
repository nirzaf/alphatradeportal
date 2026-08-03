from decimal import Decimal

from pydantic import BaseModel, Field


class OrderItemCreate(BaseModel):
    product_id: int
    quantity: int = Field(ge=1, le=100000)


class OrderCreate(BaseModel):
    items: list[OrderItemCreate] = Field(min_length=1, max_length=100)


class OrderOut(BaseModel):
    id: str
    date: str
    amount: Decimal
    status: str
    items: int
    buyer: str | None = None

    model_config = {"from_attributes": True}


class OrderCreateResponse(BaseModel):
    ok: bool
    order_number: str
    total: Decimal
    items: int


class OrderListResponse(BaseModel):
    orders: list[OrderOut]

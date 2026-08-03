from decimal import Decimal

from pydantic import BaseModel


class OrderItemCreate(BaseModel):
    product_id: int
    quantity: int


class OrderCreate(BaseModel):
    items: list[OrderItemCreate]


class OrderOut(BaseModel):
    id: str
    date: str
    amount: Decimal
    status: str
    items: int
    buyer: str | None = None

    model_config = {"from_attributes": True}

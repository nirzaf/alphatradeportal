from decimal import Decimal

from pydantic import BaseModel


class BuyerOut(BaseModel):
    id: int
    business: str
    contact: str
    district: str | None = None
    type: str | None = None
    status: str
    spend: Decimal

    model_config = {"from_attributes": True}


class BuyerStatusUpdate(BaseModel):
    id: int
    status: str

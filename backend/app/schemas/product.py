from decimal import Decimal

from pydantic import BaseModel


class ProductOut(BaseModel):
    id: int
    name: str
    category: str
    pack: str
    price: Decimal
    oldPrice: Decimal | None = None
    stock: int
    image: str | None = None
    badge: str | None = None
    min: int = 1

    model_config = {"from_attributes": True}


class ProductCreate(BaseModel):
    sku: str
    name: str
    category: str
    pack: str = ""
    price: Decimal = 0
    stock: int = 0


class ProductBulkImport(BaseModel):
    products: list[ProductCreate]

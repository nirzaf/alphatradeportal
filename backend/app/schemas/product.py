from decimal import Decimal

from pydantic import BaseModel, Field


class ProductOut(BaseModel):
    id: int
    name: str
    category: str
    pack: str
    price: Decimal
    oldPrice: Decimal | None = None
    stock: int
    image: str | None = None
    images: list[str] = Field(default_factory=list)
    badge: str | None = None
    min: int = 1

    model_config = {"from_attributes": True}


class ProductCreate(BaseModel):
    sku: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=180)
    category: str = Field(min_length=1, max_length=100)
    pack: str = Field(default="", max_length=120)
    price: Decimal = Field(default=Decimal("0"), ge=0, max_digits=14, decimal_places=2)
    stock: int = Field(default=0, ge=0)
    image_url: str | None = None
    image_urls: list[str] = Field(default_factory=list, max_length=12)


class ProductBulkImport(BaseModel):
    products: list[ProductCreate] = Field(min_length=1, max_length=1000)


class MutationResponse(BaseModel):
    ok: bool
    product: dict | None = None


class BulkMutationResponse(MutationResponse):
    count: int

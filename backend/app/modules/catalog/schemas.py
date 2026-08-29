from decimal import Decimal

from pydantic import BaseModel, Field, field_validator, model_validator


class ProductOut(BaseModel):
    id: int
    sku: str
    name: str
    description: str = ""
    localized: dict[str, dict[str, str]] | None = None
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
    description: str = Field(default="", max_length=10000)
    category: str = Field(min_length=1, max_length=100)
    pack: str = Field(default="", max_length=120)
    price: Decimal = Field(gt=0, max_digits=14, decimal_places=2)
    stock: int = Field(default=0, ge=0)
    show_stock_to_buyers: bool = False
    image_url: str | None = None
    image_urls: list[str] = Field(default_factory=list, max_length=12)
    localized: dict[str, dict[str, str]] | None = None

    @field_validator("sku", "name", "description", "category", "pack", mode="before")
    @classmethod
    def trim_required_strings(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_image_count(self):
        explicit_urls = list(
            dict.fromkeys(
                url.strip() for url in [self.image_url, *self.image_urls] if url and url.strip()
            )
        )
        if len(explicit_urls) > 12:
            raise ValueError("A product supports no more than 12 images")
        return self


class ProductBulkImport(BaseModel):
    products: list[ProductCreate] = Field(min_length=1, max_length=1000)


class MutationResponse(BaseModel):
    ok: bool
    product: dict | None = None


class BulkMutationResponse(MutationResponse):
    count: int

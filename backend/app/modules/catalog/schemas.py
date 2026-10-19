from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field, StrictInt, StrictStr, field_validator, model_validator

from app.modules.catalog.sku import SKU_MAX_LENGTH
from app.modules.catalog.validation import (
    PG_INTEGER_MAX,
    CatalogInput,
    PriceUnit,
    annotate_bulk_offer_errors,
    normalize_optional_sku_input,
    normalize_selling_unit_input,
    omittable_non_null_schema,
    validate_new_selling_unit,
)


class ProductOut(BaseModel):
    id: int
    sku: str
    name: str
    description: str = ""
    localized: dict[str, dict[str, str]] | None = None
    category: str
    pack: str
    price: Decimal
    priceUnit: PriceUnit = Field(
        default="each", validation_alias="price_unit", serialization_alias="priceUnit"
    )
    piecesPerUnit: int = Field(
        default=1, validation_alias="pieces_per_unit", serialization_alias="piecesPerUnit"
    )
    customUnitLabel: str | None = Field(
        default=None,
        validation_alias="custom_unit_label",
        serialization_alias="customUnitLabel",
    )
    oldPrice: Decimal | None = None
    stock: int
    image: str | None = None
    images: list[str] = Field(default_factory=list)
    badge: str | None = None
    min: int = 1

    model_config = {"from_attributes": True}


class ProductCreate(CatalogInput):
    # Optional and never null on input: omitted or blank generates server-side;
    # explicit null is a 422 (also for every legacy bulk row).
    sku: str | None = Field(
        default=None, max_length=SKU_MAX_LENGTH, json_schema_extra=omittable_non_null_schema
    )
    name: str = Field(min_length=1, max_length=180)
    description: str = Field(default="", max_length=10000)
    category: str = Field(min_length=1, max_length=100)
    additional_category_ids: list[StrictInt] = Field(
        default_factory=list, max_length=100, json_schema_extra=omittable_non_null_schema
    )
    pack: str = Field(default="", max_length=120)
    price: Decimal = Field(gt=0, max_digits=14, decimal_places=2)
    price_unit: PriceUnit = "each"
    pieces_per_unit: StrictInt | None = Field(default=None, ge=1, le=PG_INTEGER_MAX)
    custom_unit_label: StrictStr | None = Field(default=None, max_length=40)
    offer_price: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    offer_starts_at: datetime | None = None
    offer_ends_at: datetime | None = None
    stock: int = Field(default=0, ge=0, le=PG_INTEGER_MAX)
    show_stock_to_buyers: bool = False
    image_url: str | None = None
    image_urls: list[str] = Field(default_factory=list, max_length=12)
    localized: dict[str, dict[str, str]] | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_unknown_offer_fields(cls, values):
        if isinstance(values, dict):
            for key in values:
                if key.startswith("offer") and key not in {
                    "offer_price",
                    "offer_starts_at",
                    "offer_ends_at",
                }:
                    raise ValueError("Unknown offer field")
        return normalize_selling_unit_input(values)

    @field_validator("description", "image_urls", mode="before")
    @classmethod
    def legacy_blank_content(cls, value, info):
        return ("" if info.field_name == "description" else []) if value is None else value

    @field_validator("sku", mode="before")
    @classmethod
    def normalize_optional_sku(cls, value):
        return normalize_optional_sku_input(value)

    @field_validator("additional_category_ids", mode="before")
    @classmethod
    def additional_categories_must_not_be_null(cls, value):
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    @field_validator("name", "description", "category", "pack", mode="before")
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
        return validate_new_selling_unit(self, validate=False)


class ProductBulkImportRow(ProductCreate):
    expected_updated_at: datetime | None = None


class ProductBulkImport(BaseModel):
    @model_validator(mode="before")
    @classmethod
    def offer_row_errors(cls, values):
        if isinstance(values, dict) and isinstance(values.get("products"), list):
            values = dict(values)
            values["products"] = [
                row.model_dump(exclude_unset=True) if isinstance(row, ProductCreate) else row
                for row in values["products"]
            ]
        return annotate_bulk_offer_errors(values, ProductCreate)

    products: list[ProductBulkImportRow] = Field(min_length=1, max_length=1000)


class MutationResponse(BaseModel):
    ok: bool
    product: dict | None = None


class BulkMutationResponse(MutationResponse):
    count: int

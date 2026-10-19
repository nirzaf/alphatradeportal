"""Shared catalog input and projected-state rules, without transaction ownership."""

from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Literal, cast

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, field_validator
from sqlalchemy.exc import IntegrityError

PG_INTEGER_MAX = 2_147_483_647
# A 5000-row gallery can exceed asyncpg's 32767 bind limit.
CATALOG_LOCK_BATCH_SIZE = 10_000
PRICE_UNITS = ("each", "10pc", "12pc", "24pc", "40pc", "60pc")
PriceUnit = Literal["each", "10pc", "12pc", "24pc", "40pc", "60pc"]
PRICE_UNIT_CHECK = "price_unit IN ('each', '10pc', '12pc', '24pc', '40pc', '60pc')"


class LocalizedProductInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, max_length=180)
    description: str | None = Field(default=None, max_length=10000)
    pack: str | None = Field(default=None, max_length=120)

    @field_validator("name", "description", "pack", mode="before")
    @classmethod
    def trim_text(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


_localized = TypeAdapter(dict[Literal["en", "ta", "si"], LocalizedProductInput])


def normalize_optional_sku_input(value: Any) -> Any:
    """Before-validator body for every model that accepts an optional SKU.

    An omitted key never reaches this function (pydantic does not validate the
    ``None`` default), so it still generates server-side. Explicit ``null`` is
    rejected. Blank or whitespace-only strings normalize to ``None``: generate
    on create, keep the stored SKU on replace. Other strings are trimmed, and
    non-strings fall through to the field's own ``str`` type check.
    """
    if value is None:
        raise ValueError("This field cannot be null")
    if isinstance(value, str):
        return value.strip() or None
    return value


def omittable_non_null_schema(schema: dict[str, Any]) -> None:
    """Publish an optional-but-never-null input field as its non-null branch.

    The Python type stays ``str | None`` because blank input normalizes to
    ``None`` internally, but the wire contract is "omit it or send a string",
    so the published schema drops the ``null`` branch and the ``null`` default.
    """
    branches = schema.pop("anyOf", None)
    if isinstance(branches, list):
        for branch in branches:
            if isinstance(branch, dict) and branch.get("type") != "null":
                schema.update(branch)
    schema.pop("default", None)


class CatalogInput(BaseModel):
    @field_validator("price_unit", mode="before", check_fields=False)
    @classmethod
    def price_unit_cannot_be_null(cls, value: Any) -> Any:
        if value is None:
            raise field_error(
                "price_unit", "INVALID_PRICE_UNIT", "Choose one of the supported price units"
            )
        return value

    @field_validator("offer_price", mode="before", check_fields=False)
    @classmethod
    def offer_money(cls, value: Any) -> Decimal | None:
        if value is None:
            return None
        try:
            amount = Decimal(str(value))
            if not amount.is_finite() or amount <= 0 or amount != amount.quantize(Decimal("0.01")):
                raise InvalidOperation
        except (InvalidOperation, ValueError) as error:
            raise field_error(
                "offer_price",
                "OFFER_INVALID_PRICE",
                "Use a positive offer price with at most two decimal places",
            ) from error
        return amount

    @field_validator("offer_starts_at", "offer_ends_at", mode="before", check_fields=False)
    @classmethod
    def offer_timestamp(cls, value: Any, info: Any) -> Any:
        if value is None:
            return value
        try:
            if not isinstance(value, (str, datetime)):
                raise ValueError("RFC3339 timestamp required")
            parsed = (
                datetime.fromisoformat(value.replace("Z", "+00:00"))
                if isinstance(value, str)
                else value
            )
            if parsed.utcoffset() is None:
                raise ValueError("Timezone required")
        except ValueError as error:
            raise field_error(
                info.field_name, "OFFER_TZ_REQUIRED", "Use a timezone-aware RFC3339 timestamp"
            ) from error
        return parsed.astimezone(timezone.utc)

    # ``sku`` is intentionally absent from this list. This after-validator would
    # also reject the ``None`` that blank input normalizes to, and blank must
    # still mean "generate". Explicit ``null`` for ``sku`` is rejected instead by
    # the before-mode sku validator (``normalize_optional_sku``, which calls
    # ``normalize_optional_sku_input``) on every create, replace and bulk model.
    @field_validator(
        "name",
        "description",
        "category",
        "pack",
        "price",
        "stock",
        "minimum_order",
        "order_increment",
        "featured_rank",
        "show_stock_to_buyers",
        check_fields=False,
    )
    @classmethod
    def required_values_cannot_be_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    @field_validator("image_urls", "staged_upload_ids", mode="before", check_fields=False)
    @classmethod
    def deduplicate_references(cls, value: Any) -> Any:
        if isinstance(value, list) and all(isinstance(item, str) for item in value):
            return list(dict.fromkeys(item.strip() for item in value))
        return value

    @field_validator("localized", mode="before", check_fields=False)
    @classmethod
    def localized_content(cls, value: Any) -> Any:
        if value is None:
            return None
        return {
            language: content.model_dump(exclude_none=True)
            for language, content in _localized.validate_python(value).items()
        }

    @field_validator("expected_updated_at", mode="before", check_fields=False)
    @classmethod
    def timestamp_input_type(cls, value: Any) -> Any:
        if value is not None and not isinstance(value, (str, datetime)):
            raise ValueError("An edit precondition must be an ISO timestamp string")
        return value

    @field_validator("expected_updated_at", check_fields=False)
    @classmethod
    def timezone_aware_version(cls, value: datetime | None) -> datetime | None:
        if value is not None and (value.tzinfo is None or value.utcoffset() is None):
            raise ValueError("An edit precondition must include a timezone")
        return value


def field_error(field: str, code: str, message: str, *, status: int = 422, row: int | None = None):
    error: dict[str, Any] = {"field": field, "code": code, "message": message, "error": message}
    if row is not None:
        error["row"] = row
        error["field"] = f"products.{row}.{field}"
    return HTTPException(
        status_code=status, detail={"code": code, "message": message, "errors": [error]}
    )


def validate_projected_product(
    values: dict[str, Any], *, previous: Any = None, row: int | None = None
) -> None:
    from app.modules.catalog.pricing import validate_offer_projection

    validate_offer_projection(values, previous=previous, row=row)
    minimum = values.get("minimum_order", getattr(previous, "minimum_order", 1))
    maximum = values.get("max_quantity", getattr(previous, "max_quantity", None))
    # Historical invalid ordering data must not block an unrelated corrective edit.
    unchanged_legacy_rules = previous is not None and not {
        "minimum_order",
        "max_quantity",
    }.intersection(values)
    if maximum is not None and maximum < minimum and not unchanged_legacy_rules:
        raise field_error(
            "max_quantity",
            "MAX_BELOW_MINIMUM",
            "Maximum quantity must not be below minimum order",
            row=row,
        )
    stock = values.get("stock", getattr(previous, "stock", 0))
    reserved = getattr(previous, "reserved_stock", 0) or 0
    if stock < reserved:
        error = field_error(
            "stock",
            "STOCK_BELOW_RESERVED",
            "Stock cannot be below reserved units",
            status=409,
            row=row,
        )
        details = cast(dict[str, Any], error.detail)
        details.update({"stock": stock, "reservedStock": reserved})
        raise error
    if previous is not None:
        previous_price_unit = getattr(previous, "price_unit", "each")
        if "price_unit" in values and values["price_unit"] != previous_price_unit:
            missing = {"price", "stock"} - values.keys()
            if missing:
                raise field_error(
                    "price_unit",
                    "PRICE_UNIT_REQUIRES_PRICE_STOCK",
                    "Changing the price unit requires reviewing and resubmitting price and stock",
                    row=row,
                )
            if reserved > 0:
                raise field_error(
                    "price_unit",
                    "PRICE_UNIT_RESERVED_STOCK",
                    "Release all reserved stock before changing the price unit",
                    status=409,
                    row=row,
                )


def require_edit_precondition(
    product: Any, expected: datetime | None, *, required: bool = True
) -> None:
    if expected is None:
        if required:
            raise HTTPException(status_code=428, detail="EXPECTED_UPDATED_AT_REQUIRED")
        return
    actual = product.updated_at
    if actual is None or actual.astimezone(timezone.utc) != expected.astimezone(timezone.utc):
        raise HTTPException(status_code=409, detail="PRODUCT_EDIT_CONFLICT")


def constraint_name(error: IntegrityError) -> str | None:
    original = error.orig
    cause = getattr(original, "__cause__", None) or original
    return getattr(cause, "constraint_name", None)


def is_sku_collision(error: IntegrityError) -> bool:
    return constraint_name(error) in {"ix_products_sku", "uq_products_sku", "products_sku_key"}


def annotate_bulk_offer_errors(values: Any, product_model: type[BaseModel]) -> Any:
    """Attach a row to domain HTTP errors raised during nested input parsing."""
    from app.modules.catalog.pricing import OFFER_FIELDS

    rows = values.get("products") if isinstance(values, dict) else None
    if not isinstance(rows, list):
        return values
    for index, row in enumerate(rows):
        if not isinstance(row, dict) or not OFFER_FIELDS.intersection(row):
            continue
        try:
            product_model.model_validate(row)
        except HTTPException as error:
            if isinstance(error.detail, dict):
                for entry in error.detail.get("errors", []):
                    entry["row"] = index
                    entry["field"] = f"products.{index}.{entry['field']}"
            raise
        except ValidationError:
            # Let normal nested validation retain its complete field location.
            continue
    return values

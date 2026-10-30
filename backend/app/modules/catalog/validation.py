"""Shared catalog input and projected-state rules, without transaction ownership."""

from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Literal, cast
from unicodedata import category as unicode_category

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, field_validator
from sqlalchemy.exc import IntegrityError

PG_INTEGER_MAX = 2_147_483_647
# A 5000-row gallery can exceed asyncpg's 32767 bind limit.
CATALOG_LOCK_BATCH_SIZE = 10_000
PRICE_UNITS = (
    "each",
    "10pc",
    "12pc",
    "24pc",
    "40pc",
    "60pc",
    "pcs",
    "card",
    "case",
    "box",
    "bottle",
    "pack",
    "bundle",
    "custom",
)
PriceUnit = Literal[
    "each",
    "10pc",
    "12pc",
    "24pc",
    "40pc",
    "60pc",
    "pcs",
    "card",
    "case",
    "box",
    "bottle",
    "pack",
    "bundle",
    "custom",
]
PRICE_UNIT_CHECK = "price_unit IN (" + ", ".join(f"'{unit}'" for unit in PRICE_UNITS) + ")"
LEGACY_PIECES_PER_UNIT = {
    "10pc": 10,
    "12pc": 12,
    "24pc": 24,
    "40pc": 40,
    "60pc": 60,
}
CUSTOM_UNIT_LABEL_CHECK = (
    "custom_unit_label IS NULL OR ("
    "custom_unit_label = btrim(custom_unit_label) AND "
    "char_length(custom_unit_label) BETWEEN 1 AND 40 AND "
    "custom_unit_label !~ '[[:cntrl:]]')"
)
CUSTOM_UNIT_LABEL_VALID = (
    "custom_unit_label IS NOT NULL AND custom_unit_label = btrim(custom_unit_label) AND "
    "char_length(custom_unit_label) BETWEEN 1 AND 40 AND "
    "custom_unit_label !~ '[[:cntrl:]]'"
)
PRODUCT_SELLING_UNIT_COHERENT = (
    "pieces_per_unit > 0 AND ((price_unit = 'each' AND pieces_per_unit = 1 "
    "AND custom_unit_label IS NULL) OR "
    "(price_unit IN ('10pc', '12pc', '24pc', '40pc', '60pc') AND "
    "pieces_per_unit = substring(price_unit from '^[0-9]+')::integer "
    "AND custom_unit_label IS NULL) OR "
    "(price_unit = 'custom' AND " + CUSTOM_UNIT_LABEL_VALID + ") OR "
    "(price_unit IN ('pcs', 'card', 'case', 'box', 'bottle', 'pack', 'bundle') "
    "AND custom_unit_label IS NULL))"
)
ORDER_ITEM_SELLING_UNIT_COHERENT = (
    "(pieces_per_unit IS NULL AND custom_unit_label IS NULL) OR ("
    + PRODUCT_SELLING_UNIT_COHERENT
    + ")"
)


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
    if previous is not None and stock != previous.stock:
        raise HTTPException(409, detail={"code": "USE_INVENTORY_ADJUSTMENT"})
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
        previous_basis = (
            getattr(previous, "price_unit", "each") or "each",
            getattr(previous, "pieces_per_unit", 1) or 1,
            getattr(previous, "custom_unit_label", None),
        )
        projected_basis = (
            values.get("price_unit", previous_basis[0]),
            values.get("pieces_per_unit", previous_basis[1]),
            values.get("custom_unit_label", previous_basis[2]),
        )
        validate_selling_unit_values(*projected_basis, row=row)
        if projected_basis != previous_basis:
            missing = {"price", "stock"} - values.keys()
            if missing:
                raise field_error(
                    "price_unit",
                    "PRICE_UNIT_REQUIRES_PRICE_STOCK",
                    "Changing the selling unit requires reviewing and resubmitting price and stock",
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
            unit = projected_basis[0]
            if (
                unit != previous_basis[0]
                and unit not in (*LEGACY_PIECES_PER_UNIT, "each")
                and "pieces_per_unit" not in values
            ):
                raise field_error(
                    "pieces_per_unit",
                    "SELLING_UNIT_COUNT_REQUIRED",
                    "Set the pieces contained in the new selling unit",
                    row=row,
                )
            if getattr(previous, "old_price", None) is not None and "old_price" not in values:
                raise field_error(
                    "old_price",
                    "SELLING_UNIT_PRICE_REVIEW_REQUIRED",
                    "Review and resubmit the previous price when changing the selling unit",
                    row=row,
                )
            configured_offer_fields = {
                name
                for name in ("offer_price", "offer_starts_at", "offer_ends_at")
                if getattr(previous, name, None) is not None
            }
            if configured_offer_fields - values.keys():
                field = sorted(configured_offer_fields - values.keys())[0]
                raise field_error(
                    field,
                    "SELLING_UNIT_OFFER_REVIEW_REQUIRED",
                    "Review and resubmit the scheduled offer when changing the selling unit",
                    row=row,
                )


def validate_selling_unit_values(
    price_unit: Any,
    pieces_per_unit: Any,
    custom_unit_label: Any,
    *,
    row: int | None = None,
) -> None:
    """Validate the persisted sellable basis without changing its commercial meaning."""
    if price_unit not in PRICE_UNITS:
        raise field_error(
            "price_unit", "INVALID_PRICE_UNIT", "Choose a supported selling unit", row=row
        )
    if type(pieces_per_unit) is not int or not 1 <= pieces_per_unit <= PG_INTEGER_MAX:
        raise field_error(
            "pieces_per_unit",
            "INVALID_PIECES_PER_UNIT",
            "Pieces per selling unit must be a positive whole number",
            row=row,
        )
    if price_unit == "each" and pieces_per_unit != 1:
        raise field_error(
            "pieces_per_unit",
            "SELLING_UNIT_COUNT_MISMATCH",
            "Each must contain exactly one piece",
            row=row,
        )
    legacy_count = LEGACY_PIECES_PER_UNIT.get(price_unit)
    if legacy_count is not None and pieces_per_unit != legacy_count:
        raise field_error(
            "pieces_per_unit",
            "SELLING_UNIT_COUNT_MISMATCH",
            f"{price_unit} must contain exactly {legacy_count} pieces",
            row=row,
        )
    if price_unit == "custom":
        if not isinstance(custom_unit_label, str) or not custom_unit_label.strip():
            raise field_error(
                "custom_unit_label",
                "CUSTOM_UNIT_LABEL_REQUIRED",
                "Enter a name for the custom selling unit",
                row=row,
            )
        normalized = custom_unit_label.strip()
        if (
            normalized != custom_unit_label
            or len(normalized) > 40
            or any(unicode_category(character) == "Cc" for character in normalized)
        ):
            raise field_error(
                "custom_unit_label",
                "INVALID_CUSTOM_UNIT_LABEL",
                "Use 1 to 40 printable characters",
                row=row,
            )
    elif custom_unit_label is not None:
        raise field_error(
            "custom_unit_label",
            "CUSTOM_UNIT_LABEL_NOT_ALLOWED",
            "A custom unit name is allowed only for the custom selling unit",
            row=row,
        )


def normalize_selling_unit_input(
    values: Any, *, infer_legacy: bool = False, clear_label_when_standard: bool = False
) -> Any:
    """Reject explicit nulls and normalize user-authored custom unit text."""
    if not isinstance(values, dict):
        return values
    normalized = dict(values)
    for field in ("pieces_per_unit", "custom_unit_label"):
        if field in normalized and normalized[field] is None:
            raise field_error(
                field,
                "SELLING_UNIT_FIELD_NULL",
                "Omit this field instead of sending null",
            )
    if infer_legacy and "price_unit" in normalized and "pieces_per_unit" not in normalized:
        unit = normalized["price_unit"]
        inferred_count = 1 if unit == "each" else LEGACY_PIECES_PER_UNIT.get(unit)
        if inferred_count is not None:
            normalized["pieces_per_unit"] = inferred_count
    if (
        clear_label_when_standard
        and "price_unit" in normalized
        and normalized["price_unit"] != "custom"
        and "custom_unit_label" not in normalized
    ):
        normalized["custom_unit_label"] = None
    return normalized


def validate_new_selling_unit(
    model: Any, *, require_count: bool = False, validate: bool = False
) -> Any:
    """Apply create defaults while leaving bulk/replace projection to its owner."""
    # ProductReplace shares ProductCreate's shape, but omission on a PUT means
    # preserve the stored basis. The row-locked route validates the projection.
    if getattr(type(model), "preserve_omitted_selling_unit", False):
        return model
    unit = model.price_unit
    pieces = model.pieces_per_unit
    if pieces is None:
        if unit == "each":
            pieces = 1
        else:
            pieces = LEGACY_PIECES_PER_UNIT.get(unit)
        if pieces is None:
            if require_count:
                raise field_error(
                    "pieces_per_unit",
                    "SELLING_UNIT_COUNT_REQUIRED",
                    "Set the pieces contained in this selling unit",
                )
            return model
        object.__setattr__(model, "pieces_per_unit", pieces)
    if validate:
        validate_selling_unit_values(unit, pieces, model.custom_unit_label)
    return model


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


def selling_unit_changed(product: Any, values: dict[str, Any]) -> bool:
    before = (product.price_unit or "each", product.pieces_per_unit or 1, product.custom_unit_label)
    after = tuple(
        values.get(name, value)
        for name, value in zip(
            ("price_unit", "pieces_per_unit", "custom_unit_label"), before, strict=True
        )
    )
    return before != after


async def guard_inventory_unit_change(db: Any, product: Any, values: dict[str, Any]) -> None:
    if not selling_unit_changed(product, values):
        return

    from app.platform.inventory_hooks import validate_inventory_unit_change

    if any(
        (getattr(product, name, 0) or 0) != 0
        for name in ("stock", "reserved_stock", "non_sellable_stock")
    ):
        raise HTTPException(409, detail={"code": "INVENTORY_UNIT_CHANGE_NOT_EMPTY"})
    if (product.inventory_unit_version or 1) >= PG_INTEGER_MAX:
        raise HTTPException(409, detail={"code": "INVENTORY_TOTAL_RANGE"})
    await validate_inventory_unit_change(db, product.id)
    from sqlalchemy import select

    from app.modules.catalog.customer_pricing_models import CustomerPriceRule

    if (
        await db.scalar(
            select(CustomerPriceRule.id)
            .where(CustomerPriceRule.product_id == product.id, CustomerPriceRule.active.is_(True))
            .limit(1)
        )
        is not None
    ):
        raise HTTPException(409, detail={"code": "INVENTORY_UNIT_ACTIVE_PRICE_RULE"})

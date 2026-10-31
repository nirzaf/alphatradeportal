"""Strict, side-effect-free conversion of catalog import cells."""

import json
import re
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any

from app.modules.catalog.import_parser import ParsedRow, ParsedSheet
from app.modules.catalog.import_schemas import ImportPreviewOptions

_MONEY = {"price", "old_price", "offer_price"}
_INTEGERS = {
    "pieces_per_unit",
    "minimum_order",
    "order_increment",
    "max_quantity",
    "featured_rank",
    "stock",
}
_BOOLEANS = {"show_stock_to_buyers", "active"}
_DATES = {"offer_starts_at", "offer_ends_at"}
_JSON = {"localized", "additional_category_ids"}
_NULLABLE = {
    "old_price",
    "offer_price",
    "offer_starts_at",
    "offer_ends_at",
    "custom_unit_label",
    "badge",
    "max_quantity",
    "localized",
}


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("INVALID_JSON")
        result[key] = value
    return result


def _convert_cell(field: str, text: str) -> Any:
    if field in _MONEY:
        if not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?", text):
            raise ValueError("INVALID_MONEY")
        try:
            value = Decimal(text)
        except InvalidOperation as exc:
            raise ValueError("INVALID_MONEY") from exc
        if not value.is_finite():
            raise ValueError("INVALID_MONEY")
        if value >= Decimal("1000000000000"):
            raise ValueError("INVALID_MONEY")
        return format(value.quantize(Decimal("0.01")), "f")
    if field in _INTEGERS:
        if not re.fullmatch(r"(?:0|[1-9][0-9]*)", text):
            raise ValueError("INVALID_INTEGER")
        if len(text) > 10:
            raise ValueError("INVALID_INTEGER")
        value = int(text)
        if value > 2147483647:
            raise ValueError("INVALID_INTEGER")
        return value
    if field in _BOOLEANS:
        if text not in {"true", "false"}:
            raise ValueError("INVALID_BOOLEAN")
        return text == "true"
    if field in _DATES:
        try:
            value = datetime.fromisoformat(text.replace("Z", "+00:00"))
            if value.tzinfo is None or value.utcoffset() is None or "T" not in text:
                raise ValueError
        except ValueError as exc:
            raise ValueError("INVALID_DATETIME") from exc
        return value.astimezone(timezone.utc).isoformat()
    if field in _JSON:
        try:
            value = json.loads(
                text,
                object_pairs_hook=_unique_object,
                parse_constant=lambda _value: (_ for _ in ()).throw(ValueError()),
            )
        except (ValueError, json.JSONDecodeError) as exc:
            raise ValueError("INVALID_JSON") from exc
        if (
            field == "localized"
            and not isinstance(value, dict)
            or field == "additional_category_ids"
            and not isinstance(value, list)
        ):
            raise ValueError("INVALID_JSON")
        return value
    return text


def map_import_row(
    sheet: ParsedSheet, row: ParsedRow, options: ImportPreviewOptions
) -> tuple[dict[str, Any], list[dict[str, str]]]:
    """Convert mapped cells, retaining sparse updates and non-sensitive error codes."""
    positions = {header: index for index, header in enumerate(sheet.headers)}
    result: dict[str, Any] = {}
    errors: list[dict[str, str]] = []
    for header, target in options.mapping.root.items():
        if header not in positions:
            errors.append({"field": target, "code": "IMPORT_MAPPING_INVALID"})
            continue
        value = row.cells[positions[header]].strip()
        if not value:
            if options.blank_policy.get(target, "keep") == "clear":
                if target not in _NULLABLE:
                    errors.append({"field": target, "code": "FIELD_NOT_NULLABLE"})
                else:
                    result[target] = None
            continue
        try:
            result[target] = _convert_cell(target, value)
        except ValueError as exc:
            errors.append({"field": target, "code": str(exc)})
    return result, errors

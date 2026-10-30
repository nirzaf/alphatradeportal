"""Import mapping cannot address unrelated or duplicate product fields."""

import pytest
from app.modules.catalog.import_schemas import ImportPreviewOptions
from pydantic import ValidationError


def test_import_mapping_accepts_explicit_supported_fields():
    options = ImportPreviewOptions.model_validate(
        {
            "mode": "upsert",
            "mapping": {"Product name": "name", "List price": "price"},
            "blank_policy": {"price": "keep"},
        }
    )
    assert options.mapping.root["Product name"] == "name"


@pytest.mark.parametrize(
    "mapping", [{"A": "name", "B": "name"}, {"A": "email"}, {"A": "image_url"}, {}]
)
def test_import_mapping_rejects_duplicate_and_unsupported_fields(mapping):
    with pytest.raises(ValidationError):
        ImportPreviewOptions.model_validate({"mode": "upsert", "mapping": mapping})


def test_import_blank_policy_requires_mapped_field():
    with pytest.raises(ValidationError):
        ImportPreviewOptions.model_validate(
            {"mode": "upsert", "mapping": {"A": "name"}, "blank_policy": {"price": "clear"}}
        )


def test_sparse_values_and_strict_types_do_not_replace_unmapped_fields():
    from app.modules.catalog.import_parser import ParsedRow, ParsedSheet
    from app.modules.catalog.import_projection import map_import_row

    options = ImportPreviewOptions.model_validate(
        {
            "mode": "upsert",
            "mapping": {"Name": "name", "Price": "price", "Stock": "stock", "Active": "active"},
            "blank_policy": {"name": "keep"},
        }
    )
    values, errors = map_import_row(
        ParsedSheet(("Name", "Price", "Stock", "Active"), ()),
        ParsedRow(2, ("", "12.50", "0", "true")),
        options,
    )
    assert values == {"price": "12.50", "stock": 0, "active": True}
    assert not errors
    values, errors = map_import_row(
        ParsedSheet(("Name", "Price", "Stock", "Active"), ()),
        ParsedRow(3, ("", "1,234", "02", "yes")),
        options,
    )
    assert not values
    assert {e["code"] for e in errors} == {"INVALID_MONEY", "INVALID_INTEGER", "INVALID_BOOLEAN"}


def test_clearing_non_nullable_and_naive_date_are_errors():
    from app.modules.catalog.import_parser import ParsedRow, ParsedSheet
    from app.modules.catalog.import_projection import map_import_row

    options = ImportPreviewOptions.model_validate(
        {
            "mode": "upsert",
            "mapping": {"Name": "name", "Date": "offer_starts_at"},
            "blank_policy": {"name": "clear"},
        }
    )
    values, errors = map_import_row(
        ParsedSheet(("Name", "Date"), ()), ParsedRow(2, ("", "2026-01-01T12:00:00")), options
    )
    assert not values
    assert {e["code"] for e in errors} == {"FIELD_NOT_NULLABLE", "INVALID_DATETIME"}


def test_invalid_json_and_oversized_integer_return_stable_codes():
    from app.modules.catalog.import_parser import ParsedRow, ParsedSheet
    from app.modules.catalog.import_projection import map_import_row

    options = ImportPreviewOptions.model_validate(
        {"mode": "upsert", "mapping": {"Local": "localized", "Stock": "stock"}}
    )
    sheet = ParsedSheet(("Local", "Stock"), ())
    values, errors = map_import_row(sheet, ParsedRow(2, ('{"en":{},"en":{}}', "9" * 1000)), options)
    assert values == {}
    assert {e["code"] for e in errors} == {"INVALID_JSON", "INVALID_INTEGER"}


def test_plan_commit_requires_canonical_uuid_and_hash():
    from app.modules.catalog.import_schemas import PlanCommit

    valid = {"operation_id": "00000000-0000-0000-0000-000000000001", "plan_hash": "a" * 64}
    assert str(PlanCommit.model_validate(valid).operation_id) == valid["operation_id"]
    for invalid in (
        {**valid, "operation_id": "00000000000000000000000000000001"},
        {**valid, "plan_hash": "A" * 64},
        {**valid, "extra": True},
    ):
        with pytest.raises(ValidationError):
            PlanCommit.model_validate(invalid)

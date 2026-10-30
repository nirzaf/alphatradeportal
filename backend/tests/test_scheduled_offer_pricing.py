"""Scheduled offers share one truth table across writes, reads, SQL and checkout."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from app.modules.catalog.models import Product
from app.modules.catalog.pricing import (
    effective_price_expression,
    resolve_product_price,
    validate_offer_projection,
)
from app.modules.catalog.products_router import (
    ProductCreate,
    ProductPatch,
    ProductReplace,
    _product_row,
)
from app.modules.catalog.schemas import ProductCreate as LegacyProductCreate
from app.modules.catalog.service import decode_catalog_cursor, encode_catalog_cursor
from app.modules.inventory import services as inventory
from fastapi import HTTPException
from sqlalchemy.dialects import postgresql

START = datetime(2030, 10, 20, 3, 30, tzinfo=timezone.utc)
END = START + timedelta(hours=3)


def product(**changes):
    values = dict(
        id=1,
        sku="OFFER",
        name="Offer Tea",
        category="Tea",
        pack="case",
        price=Decimal("100.00"),
        old_price=None,
        offer_price=Decimal("75.00"),
        offer_starts_at=START,
        offer_ends_at=END,
        active=True,
        stock=10,
        reserved_stock=0,
        minimum_order=1,
        order_increment=1,
        max_quantity=None,
        images=[],
    )
    return Product(**{**values, **changes})


@pytest.mark.parametrize(
    "at,expected,boundary",
    [
        (START - timedelta(microseconds=1), "100", START),
        (START, "75", END),
        (END - timedelta(microseconds=1), "75", END),
        (END, "100", None),
        (END + timedelta(days=1), "100", None),
    ],
)
def test_half_open_window_and_buyer_metadata(at, expected, boundary):
    item = product()
    price = resolve_product_price(item, at)
    assert price.effective_price == Decimal(expected)
    assert price.next_offer_boundary_at == boundary
    row = _product_row(item, as_of=at)
    assert row["price"] == Decimal(expected)
    assert row["nextOfferBoundaryAt"] == boundary
    assert row["oldPrice"] == (Decimal("100") if expected == "75" else None)
    assert row["discountPercent"] == (25 if expected == "75" else None)
    assert "offerPrice" not in row and "offerStartsAt" not in row
    assert item.price == Decimal("100")


def test_legacy_archival_restore_and_aware_time():
    item = product(
        offer_price=None, offer_starts_at=None, offer_ends_at=None, old_price=Decimal("90")
    )
    assert resolve_product_price(item, START).comparison_price == Decimal("90")
    item = product(active=False)
    assert resolve_product_price(item, START).effective_price == Decimal("100")
    item.active = True
    assert resolve_product_price(item, START).effective_price == Decimal("75")
    with pytest.raises(ValueError, match="OFFER_TZ_REQUIRED"):
        resolve_product_price(item, START.replace(tzinfo=None))


@pytest.mark.parametrize(
    "changes,code",
    [
        ({"offer_price": Decimal("80")}, "OFFER_FIELDS_INCOMPLETE"),
        (
            {"offer_price": None, "offer_starts_at": START, "offer_ends_at": END},
            "OFFER_FIELDS_INCOMPLETE",
        ),
        (
            {"offer_price": Decimal("0"), "offer_starts_at": START, "offer_ends_at": END},
            "OFFER_INVALID_PRICE",
        ),
        ({"price": Decimal("75")}, "OFFER_INVALID_PRICE"),
        ({"old_price": Decimal("120")}, "OFFER_LEGACY_CONFLICT"),
        (
            {"offer_price": Decimal("75.001"), "offer_starts_at": START, "offer_ends_at": END},
            "OFFER_INVALID_PRICE",
        ),
        (
            {"offer_price": Decimal("75"), "offer_starts_at": END, "offer_ends_at": START},
            "OFFER_INVALID_WINDOW",
        ),
        (
            {
                "offer_price": Decimal("75"),
                "offer_starts_at": START.replace(tzinfo=None),
                "offer_ends_at": END,
            },
            "OFFER_TZ_REQUIRED",
        ),
    ],
)
def test_projection_rejects_without_mutation(changes, code):
    item = product()
    with pytest.raises(HTTPException) as error:
        validate_offer_projection(changes, previous=item, as_of=START, row=3)
    assert error.value.status_code == 422
    assert error.value.detail["code"] == code
    assert error.value.detail["errors"][0]["row"] == 3
    assert item.price == Decimal("100") and item.offer_price == Decimal("75")


def test_omission_clear_and_expired_unchanged_schedule():
    item = product()
    validate_offer_projection({"name": "new"}, previous=item, as_of=END)
    validate_offer_projection(
        {"offer_price": None, "offer_starts_at": None, "offer_ends_at": None},
        previous=item,
        as_of=END,
    )
    with pytest.raises(HTTPException) as error:
        validate_offer_projection(
            {"offer_price": Decimal("70"), "offer_starts_at": START, "offer_ends_at": END},
            previous=item,
            as_of=END,
        )
    assert error.value.detail["code"] == "OFFER_END_IN_PAST"


@pytest.mark.parametrize(
    "model", [ProductCreate, ProductPatch, ProductReplace, LegacyProductCreate]
)
def test_wire_utc_and_presence(model):
    base = {"name": "Tea", "category": "Tea", "price": "100"}
    assert "offer_price" not in model(**base).model_fields_set
    schedule = dict(
        offer_price="75", offer_starts_at="2030-10-20T09:00:00+05:30", offer_ends_at=END
    )
    body = model(**base, **schedule)
    assert body.offer_starts_at == START
    assert body.offer_starts_at.utcoffset() == timedelta(0)
    with pytest.raises(HTTPException) as error:
        model(**base, offer_starts_at="2030-10-20T09:00:00")
    assert error.value.detail["code"] == "OFFER_TZ_REQUIRED"


def test_sql_policy_and_expiring_cursor_backwards_compatibility():
    sql = str(effective_price_expression(Product, START).compile(dialect=postgresql.dialect()))
    assert "CASE WHEN" in sql and "offer_starts_at <=" in sql and "offer_ends_at >" in sql
    cursor = encode_catalog_cursor(Decimal("75"), 1, END)
    assert decode_catalog_cursor(cursor, "price", START) == (Decimal("75"), 1)
    with pytest.raises(HTTPException) as error:
        decode_catalog_cursor(cursor, "price", END)
    assert error.value.status_code == 409 and error.value.detail == "CATALOG_CURSOR_EXPIRED"
    assert decode_catalog_cursor(encode_catalog_cursor("75", 1), "price", END) == (Decimal("75"), 1)


@pytest.mark.asyncio
@pytest.mark.parametrize("at,expected,warnings", [(START, "75", False), (END, "100", True)])
@pytest.mark.parametrize("enabled", [True, False])
async def test_checkout_uses_single_post_lock_time_and_immutable_snapshot(
    monkeypatch, at, expected, warnings, enabled
):
    item = product(inventory_initialized=True)
    lock_completed = False

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            assert lock_completed, "Pricing clock must be captured after locks"
            return at

    result = Mock()
    result.scalars.return_value.all.return_value = [item]

    async def execute(statement):
        nonlocal lock_completed
        assert "FOR UPDATE" in str(statement) and "ORDER BY products.id" in str(statement)
        lock_completed = True
        return result

    db = SimpleNamespace(execute=AsyncMock(side_effect=execute))
    monkeypatch.setattr(inventory, "datetime", Clock)
    _, total, _, rows, price_warnings = await inventory.lock_and_validate_products_for_order(
        db,
        [SimpleNamespace(product_id=1, quantity=2, expected_unit_price=Decimal("75"))],
        {"enable_inventory": enabled},
    )
    assert total == Decimal(expected) * 2
    assert bool(price_warnings) is warnings
    assert rows[0]["unit_price"] == Decimal(expected)
    assert rows[0]["original_price"] == (Decimal("100") if at == START else None)
    item.offer_price = None
    assert rows[0]["unit_price"] == Decimal(expected)
    assert item.reserved_stock == 0


@pytest.mark.parametrize("value", ["0", "-1", "75.001", "NaN", "Infinity", "bad"])
def test_wire_money_uses_stable_offer_errors(value):
    with pytest.raises(HTTPException) as error:
        ProductCreate(name="Tea", category="Tea", price="100", offer_price=value)
    assert error.value.detail["code"] == "OFFER_INVALID_PRICE"


@pytest.mark.parametrize("legacy", [True, False])
@pytest.mark.parametrize(
    "field,value,code",
    [
        ("offer_price", "0", "OFFER_INVALID_PRICE"),
        ("offer_starts_at", "2030-10-20T09:00:00", "OFFER_TZ_REQUIRED"),
    ],
)
def test_bulk_wire_offer_errors_include_row(legacy, field, value, code):
    from app.modules.catalog.products_router import BulkProductsRequest
    from app.modules.catalog.schemas import ProductBulkImport

    model = ProductBulkImport if legacy else BulkProductsRequest
    valid = {"name": "Tea", "category": "Tea", "price": "100"}
    with pytest.raises(HTTPException) as error:
        model.model_validate({"products": [valid, {**valid, field: value}]})
    assert error.value.detail["code"] == code
    assert error.value.detail["errors"][0]["row"] == 1
    assert error.value.detail["errors"][0]["field"] == f"products.1.{field}"

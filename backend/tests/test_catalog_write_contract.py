"""Request-boundary regressions for CATALOG-ROBUST-01."""

import pytest
from app.modules.catalog.products_router import (
    BulkProductUpsert,
    ProductCreate,
    ProductPatch,
    ProductReplace,
)
from fastapi import HTTPException
from pydantic import ValidationError


def create_payload(**updates):
    return dict(sku="ROBUST", name="Tea", category="GENERAL HOUSEHOLDS", price="1.00", **updates)


@pytest.mark.parametrize(
    "field", ["stock", "minimum_order", "order_increment", "max_quantity", "featured_rank"]
)
def test_reject_database_integer_overflow(field):
    with pytest.raises(ValidationError):
        ProductCreate(**create_payload(**{field: 2**31}))


def test_reject_maximum_below_minimum():
    with pytest.raises(ValidationError):
        ProductCreate(**create_payload(minimum_order=5, max_quantity=4))


@pytest.mark.parametrize(
    "field",
    [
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
    ],
)
def test_patch_rejects_explicit_required_null(field):
    with pytest.raises(ValidationError):
        ProductPatch(**{field: None})


def test_patch_sku_is_trimmed_but_must_be_nonblank_nonnull_and_within_limit():
    assert ProductPatch(sku="  TEA-1  ").sku == "TEA-1"
    for value in (None, "", "   ", "S" * 61, 123):
        with pytest.raises(ValidationError):
            ProductPatch(sku=value)


def test_reject_invalid_localized_language():
    with pytest.raises(ValidationError):
        ProductCreate(**create_payload(localized={"fr": {"name": "Tea"}}))


def test_reject_naive_edit_token():
    with pytest.raises(ValidationError):
        ProductPatch(expected_updated_at="2026-10-13T12:00:00", name="Tea")


@pytest.mark.parametrize(
    ("price_unit", "pieces_per_unit"),
    [("each", 1), ("10pc", 10), ("pcs", 48), ("card", 6), ("box", 36), ("bottle", 1)],
)
def test_selling_unit_values_round_trip_with_strict_piece_counts(price_unit, pieces_per_unit):
    body = ProductCreate(**create_payload(price_unit=price_unit, pieces_per_unit=pieces_per_unit))
    assert (body.price_unit, body.pieces_per_unit, body.custom_unit_label) == (
        price_unit,
        pieces_per_unit,
        None,
    )


def test_selling_unit_defaults_legacy_inference_and_custom_label_rules():
    assert ProductCreate(**create_payload()).pieces_per_unit == 1
    assert ProductCreate(**create_payload(price_unit="40pc")).pieces_per_unit == 40
    custom = ProductCreate(
        **create_payload(price_unit="custom", pieces_per_unit=30, custom_unit_label="Tray")
    )
    assert (custom.pieces_per_unit, custom.custom_unit_label) == (30, "Tray")
    for invalid in (
        {"price_unit": "box", "pieces_per_unit": "36"},
        {"price_unit": "box", "pieces_per_unit": 0},
        {"price_unit": "each", "pieces_per_unit": 2},
        {"price_unit": "24pc", "pieces_per_unit": 48},
        {"price_unit": "custom", "pieces_per_unit": 30},
        {"price_unit": "custom", "pieces_per_unit": 30, "custom_unit_label": " Tray "},
        {"price_unit": "box", "pieces_per_unit": 36, "custom_unit_label": None},
    ):
        with pytest.raises((ValidationError, HTTPException)):
            ProductCreate(**create_payload(**invalid))


@pytest.mark.asyncio
async def test_selling_unit_correction_fails_closed_before_uninitialized_inventory_reads():
    from types import SimpleNamespace
    from typing import cast

    from app.composition import assert_selling_unit_correction_safe
    from app.modules.catalog.models import Product
    from sqlalchemy.ext.asyncio import AsyncSession

    product = SimpleNamespace(id=1, inventory_initialized=False)
    with pytest.raises(HTTPException) as error:
        await assert_selling_unit_correction_safe(cast(AsyncSession, None), cast(Product, product))
    assert error.value.status_code == 409
    assert error.value.detail == {"code": "SELLING_UNIT_CORRECTION_NOT_INITIALIZED"}


@pytest.mark.asyncio
async def test_selling_unit_correction_classifies_only_conservation_failures(monkeypatch):
    from types import SimpleNamespace
    from typing import cast
    from unittest.mock import AsyncMock

    import app.composition as composition
    from app.modules.catalog.models import Product
    from sqlalchemy.ext.asyncio import AsyncSession

    product = SimpleNamespace(id=1, inventory_initialized=True)
    monkeypatch.setattr(
        composition,
        "assert_inventory_totals",
        AsyncMock(side_effect=HTTPException(409, detail={"code": "INVENTORY_CONSERVATION_FAILED"})),
    )
    with pytest.raises(HTTPException) as error:
        await composition.assert_selling_unit_correction_safe(
            cast(AsyncSession, None), cast(Product, product)
        )
    assert error.value.status_code == 409
    assert error.value.detail == {"code": "SELLING_UNIT_CORRECTION_LEDGER_UNVERIFIED"}

    missing_product = HTTPException(404, detail={"code": "RESOURCE_NOT_FOUND"})
    monkeypatch.setattr(
        composition,
        "assert_inventory_totals",
        AsyncMock(side_effect=missing_product),
    )
    with pytest.raises(HTTPException) as error:
        await composition.assert_selling_unit_correction_safe(
            cast(AsyncSession, None), cast(Product, product)
        )
    assert error.value is missing_product

    operational_error = RuntimeError("database unavailable")
    monkeypatch.setattr(
        composition,
        "assert_inventory_totals",
        AsyncMock(side_effect=operational_error),
    )
    with pytest.raises(RuntimeError, match="database unavailable"):
        await composition.assert_selling_unit_correction_safe(
            cast(AsyncSession, None), cast(Product, product)
        )


def test_update_models_preserve_omitted_unit_and_clear_custom_label_on_unit_change():
    replacement = ProductReplace.model_validate(
        {
            "expected_updated_at": "2026-10-13T12:00:00Z",
            **create_payload(),
        }
    )
    assert "price_unit" not in replacement.model_fields_set
    assert "pieces_per_unit" not in replacement.model_fields_set

    patch = ProductPatch.model_validate(
        {
            "expected_updated_at": "2026-10-13T12:00:00Z",
            "price_unit": "box",
            "pieces_per_unit": 36,
        }
    )
    assert patch.custom_unit_label is None
    assert "custom_unit_label" in patch.model_fields_set


def test_bulk_upsert_accepts_row_version_for_basis_change():
    row = BulkProductUpsert.model_validate(
        {
            **create_payload(price_unit="box", pieces_per_unit=36),
            "expected_updated_at": "2026-10-13T12:00:00Z",
        }
    )
    assert row.expected_updated_at.isoformat() == "2026-10-13T12:00:00+00:00"


@pytest.mark.asyncio
async def test_commit_failure_prevents_success_response_and_completion_telemetry(monkeypatch):
    from typing import Annotated

    from app.modules.catalog import transactions
    from app.platform.database.database import get_db
    from fastapi import Depends, FastAPI
    from httpx import ASGITransport, AsyncClient

    class FailingSession:
        info = {}
        rollbacks = 0

        async def commit(self):
            raise RuntimeError("commit failed")

        async def rollback(self):
            self.rollbacks += 1

    session = FailingSession()
    events = []

    async def override_db():
        yield session

    test_app = FastAPI()
    test_app.dependency_overrides[get_db] = override_db

    @test_app.post("/write")
    async def write(db: Annotated[object, Depends(transactions.get_catalog_db, scope="function")]):
        transactions.record_catalog_completion(db, "product.write.completed", "test-request")
        return {"ok": True}

    monkeypatch.setattr(transactions, "log_event", lambda **kwargs: events.append(kwargs))
    async with AsyncClient(
        transport=ASGITransport(app=test_app, raise_app_exceptions=False), base_url="http://test"
    ) as client:
        response = await client.post("/write")
    assert response.status_code == 500
    assert session.rollbacks == 1
    assert events == []


@pytest.mark.asyncio
async def test_bulk_gallery_preflight_identifies_a_fenced_original_row():
    from app.modules.catalog.service import lock_gallery_objects
    from app.platform.settings.config import settings
    from app.platform.storage.models import DerivedAssetCleanupJob
    from fastapi import HTTPException

    from .conftest import FakeResult, FakeSession

    key = "products/staged/2/fenced.png"
    url = f"{settings.rustfs_public_url.rstrip('/')}/{key}"
    db = FakeSession(
        [
            FakeResult(
                rows=[
                    DerivedAssetCleanupJob(
                        object_key=key, object_kind="original", status="deleting"
                    )
                ]
            )
        ]
    )
    with pytest.raises(HTTPException) as error:
        await lock_gallery_objects(db, [url], row_by_url={url: 2})
    assert error.value.detail["errors"][0]["field"] == "products.2.image_urls"


@pytest.mark.asyncio
async def test_gallery_locks_stay_globally_ordered_across_bounded_reads(monkeypatch):
    from types import SimpleNamespace

    from app.modules.catalog import validation
    from app.modules.catalog.service import lock_gallery_objects
    from app.platform.settings.config import settings

    from .conftest import FakeResult, FakeSession

    monkeypatch.setattr(validation, "CATALOG_LOCK_BATCH_SIZE", 2)
    prefix = settings.rustfs_public_url.rstrip("/")
    db = FakeSession([FakeResult(rows=[]), FakeResult(rows=[])])
    db.bind = SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))
    await lock_gallery_objects(
        db, [f"{prefix}/products/staged/2/{key}.png" for key in ["c", "a", "b", "a"]]
    )
    batches = [
        next(value for value in statement.compile().params.values() if isinstance(value, list))
        for statement in db.statements
    ]
    assert batches == [
        ["products/staged/2/a.png", "products/staged/2/b.png"],
        ["products/staged/2/c.png"],
    ]
    assert all(
        'COLLATE "C"' in str(statement) and "FOR UPDATE" in str(statement)
        for statement in db.statements
    )


def test_effective_stock_change_requires_inventory_writer_without_echoing_values():
    from types import SimpleNamespace

    from app.modules.catalog.validation import validate_projected_product
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as error:
        validate_projected_product(
            {"stock": 1},
            previous=SimpleNamespace(
                stock=10, reserved_stock=2, minimum_order=1, max_quantity=None
            ),
        )
    assert error.value.status_code == 409
    assert error.value.detail == {"code": "USE_INVENTORY_ADJUSTMENT"}


def test_replace_standard_unit_clears_label_once_without_rejecting_derived_null():
    body = ProductReplace(
        sku="UNIT-REVIEW",
        name="Tea",
        category="GENERAL HOUSEHOLDS",
        price="100.00",
        stock=0,
        price_unit="12pc",
        pieces_per_unit=12,
    )
    assert body.custom_unit_label is None
    assert "custom_unit_label" in body.model_fields_set


def test_replace_explicit_client_null_unit_label_remains_rejected():
    with pytest.raises(HTTPException) as error:
        ProductReplace(
            sku="UNIT-REVIEW",
            name="Tea",
            category="GENERAL HOUSEHOLDS",
            price="100.00",
            stock=0,
            price_unit="12pc",
            pieces_per_unit=12,
            custom_unit_label=None,
        )
    assert error.value.detail["code"] == "SELLING_UNIT_FIELD_NULL"

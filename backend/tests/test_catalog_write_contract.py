"""Request-boundary regressions for CATALOG-ROBUST-01."""

import pytest
from app.modules.catalog.products_router import ProductCreate, ProductPatch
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


def test_reject_invalid_localized_language():
    with pytest.raises(ValidationError):
        ProductCreate(**create_payload(localized={"fr": {"name": "Tea"}}))


def test_reject_naive_edit_token():
    with pytest.raises(ValidationError):
        ProductPatch(expected_updated_at="2026-10-13T12:00:00", name="Tea")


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


def test_projected_stock_conflict_retains_legacy_details_with_field_errors():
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
    assert error.value.detail["stock"] == 1
    assert error.value.detail["reservedStock"] == 2
    assert error.value.detail["errors"][0]["field"] == "stock"

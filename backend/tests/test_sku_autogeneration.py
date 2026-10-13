"""SKU auto-generation regressions: omitted/blank SKUs generate unique values."""

import re
from datetime import datetime, timezone
from decimal import Decimal

import pytest
from app.modules.catalog import products_router as products
from app.modules.catalog.models import Product, ProductCategory
from app.modules.catalog.products_router import ProductCreate, execute_bulk_upsert
from app.modules.catalog.sku import SKU_PATTERN, build_sku_candidate, category_code
from fastapi import HTTPException
from pydantic import ValidationError
from starlette.requests import Request

from .conftest import FakeResult, make_user
from .conftest import FakeSession as BaseFakeSession
from .test_product_routes import make_product


class FakeSession(BaseFakeSession):
    async def refresh(self, instance, attribute_names=None):
        if isinstance(instance, Product) and not isinstance(instance.updated_at, datetime):
            instance.updated_at = datetime.now(timezone.utc)


def create_payload(**updates):
    payload = dict(name="Tea", category="GENERAL HOUSEHOLDS", price=Decimal("50.00"))
    payload.update(updates)
    return payload


def request():
    return Request({"type": "http", "method": "POST", "path": "/", "headers": []})


def test_optional_sku_normalizes_blank_to_none():
    assert ProductCreate(**create_payload()).sku is None
    assert ProductCreate(**create_payload(sku="")).sku is None
    assert ProductCreate(**create_payload(sku="   ")).sku is None
    assert ProductCreate(**create_payload(sku="  TEA-1  ")).sku == "TEA-1"
    with pytest.raises(ValidationError):
        ProductCreate(**create_payload(sku="x" * 61))
    with pytest.raises(ValidationError):
        ProductCreate(**create_payload(sku=123))


def test_category_code_and_candidate_format():
    assert category_code("GENERAL HOUSEHOLDS") == "GH"
    assert category_code("Toys") == "TOY"
    assert category_code("") == "GN"
    assert category_code(None) == "GN"
    candidate = build_sku_candidate(
        "GENERAL HOUSEHOLDS", now=datetime(2026, 10, 13, tzinfo=timezone.utc)
    )
    assert SKU_PATTERN.match(candidate)
    assert candidate.startswith("ATC-GH-261013-")


@pytest.mark.asyncio
async def test_generate_unique_sku_skips_taken_values():
    from app.modules.catalog import sku as sku_module

    seen = {"ATC-GH-261013-AAAAAA"}

    class ProbeSession:
        async def execute(self, statement, **_kwargs):
            params = getattr(statement, "params", None)
            sku = ""
            if isinstance(params, dict):
                sku = next((v for v in params.values() if isinstance(v, str)), "")
            if not sku:
                compiled = str(statement.compile(compile_kwargs={"literal_binds": True}))
                match = re.search(r"products.sku = '([^']+)'", compiled)
                sku = match.group(1) if match else ""
            return FakeResult(None if sku not in seen else make_product(sku=sku))

    generated = await sku_module.generate_unique_sku(ProbeSession(), "GENERAL HOUSEHOLDS")
    assert generated not in seen
    assert SKU_PATTERN.match(generated)


def _create_session(*, category_name="GENERAL HOUSEHOLDS", existing_sku=None):
    category = ProductCategory(id=1, name=category_name, active=True)
    results = [
        FakeResult(category),
        FakeResult(None if existing_sku is None else make_product(sku=existing_sku)),
        FakeResult(rows=[]),
        FakeResult(rows=[]),
        FakeResult(rows=[]),
        FakeResult(rows=[]),
    ]
    return FakeSession(results), category


def _bulk_session(*, existing=None, categories=None):
    return FakeSession(
        [
            FakeResult(rows=[make_product(sku=sku) for sku in (existing or [])]),
            FakeResult(rows=list(categories or [])),
            FakeResult(rows=[]),
        ]
    )


@pytest.mark.asyncio
async def test_create_product_generates_sku_when_omitted(monkeypatch):
    async def no_op(*_args, **_kwargs):
        return None

    async def fake_generate(_db, _category):
        return "ATC-GH-261013-GEN001"

    monkeypatch.setattr(products, "record_audit_event", no_op)
    monkeypatch.setattr(products, "generate_unique_sku", fake_generate)
    session, _ = _create_session()
    result = await products.create_product(
        ProductCreate(**create_payload()), request(), session, make_user(role="admin")
    )
    assert result["product"]["sku"] == "ATC-GH-261013-GEN001"
    created = session.added[0]
    assert created.sku == "ATC-GH-261013-GEN001"
    assert created.category == "GENERAL HOUSEHOLDS"


@pytest.mark.asyncio
async def test_create_product_preserves_explicit_sku_and_conflicts(monkeypatch):
    async def no_op(*_args, **_kwargs):
        return None

    async def fail_generate(*_args, **_kwargs):  # pragma: no cover - must not run
        raise AssertionError("generator must not run for explicit SKUs")

    monkeypatch.setattr(products, "record_audit_event", no_op)
    monkeypatch.setattr(products, "generate_unique_sku", fail_generate)
    session, _ = _create_session()
    result = await products.create_product(
        ProductCreate(**create_payload(sku="  TEA-100  ")),
        request(),
        session,
        make_user(role="admin"),
    )
    assert result["product"]["sku"] == "TEA-100"

    conflict_session, _ = _create_session(existing_sku="TEA-100")
    with pytest.raises(HTTPException) as error:
        await products.create_product(
            ProductCreate(**create_payload(sku="TEA-100")),
            request(),
            conflict_session,
            make_user(role="admin"),
        )
    assert error.value.status_code == 409
    assert error.value.detail == "SKU_ALREADY_EXISTS"


@pytest.mark.asyncio
async def test_bulk_upsert_generates_missing_skus(monkeypatch):
    generated = iter(["ATC-GH-261013-BULK01", "ATC-TOY-261013-BULK02"])

    async def fake_generate(_db, _category):
        return next(generated)

    async def no_op(*_args, **_kwargs):
        return None

    monkeypatch.setattr(products, "generate_unique_sku", fake_generate)
    monkeypatch.setattr(products, "record_audit_event", no_op)
    monkeypatch.setattr(products, "sync_product_images", no_op)
    session = _bulk_session(
        categories=[
            ProductCategory(id=1, name="GENERAL HOUSEHOLDS", active=True),
            ProductCategory(id=2, name="TOYS", active=True),
        ]
    )
    body = products.BulkProductsRequest(
        products=[
            ProductCreate(**create_payload(name="One")),
            ProductCreate(**create_payload(sku="KEEP-1", name="Two", category="TOYS")),
        ]
    )
    result = await execute_bulk_upsert(body, request(), session, make_user(role="admin"))
    assert result == {"ok": True, "created": 2, "updated": 0}
    skus = sorted(p.sku for p in session.added if isinstance(p, Product))
    assert skus == ["ATC-GH-261013-BULK01", "KEEP-1"]


@pytest.mark.asyncio
async def test_replace_product_blank_sku_keeps_existing():
    product = make_product(sku="KEEP-1")
    product.updated_at = datetime.now(timezone.utc)
    category = ProductCategory(id=1, name="Beverages", active=True)

    class ReplaceSession(FakeSession):
        async def execute(self, statement, **kwargs):
            statement_str = str(statement)
            self.statements.append(statement)
            if "FROM product_categories" in statement_str:
                return FakeResult(rows=[category])
            if "FROM products" in statement_str and "product_images" not in statement_str:
                return FakeResult(product)
            return FakeResult(rows=[])

    body = products.ProductReplace(
        name="Tea",
        category="Beverages",
        price=Decimal("10.00"),
        stock=10,
        expected_updated_at=product.updated_at,
    )
    assert body.sku is None
    result = await products.replace_product(
        product.id, body, request(), ReplaceSession([]), make_user(role="admin")
    )
    assert result["product"]["sku"] == "KEEP-1"
    assert product.sku == "KEEP-1"

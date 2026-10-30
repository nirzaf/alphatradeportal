"""SKU auto-generation regressions: omitted/blank SKUs generate unique values."""

import re
from contextlib import asynccontextmanager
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
    @asynccontextmanager
    async def begin_nested(self):
        yield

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
    with pytest.raises(ValidationError):
        ProductCreate(**create_payload(sku=None))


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


def _create_session(*, category_name="GENERAL HOUSEHOLDS", existing_sku=None, explicit=False):
    category = ProductCategory(id=1, name=category_name, active=True)
    results = [
        FakeResult(category),
        FakeResult(None if existing_sku is None else make_product(sku=existing_sku)),
        FakeResult(rows=[]),
        FakeResult(rows=[]),
        FakeResult(rows=[]),
        FakeResult(rows=[]),
    ]
    if explicit or existing_sku is not None:
        results[0], results[1] = results[1], results[0]
    return FakeSession(results, users=[make_user(role="admin")]), category


def _bulk_session(*, existing=None, categories=None):
    return FakeSession(
        [
            FakeResult(rows=[make_product(sku=sku) for sku in (existing or [])]),
            FakeResult(rows=list(categories or [])),
            FakeResult(rows=[]),
        ],
        users=[make_user(role="admin")],
    )


@pytest.mark.asyncio
async def test_create_product_generates_sku_when_omitted(monkeypatch):
    actor = make_user(role="admin")

    async def no_op(*_args, **_kwargs):
        return None

    async def fake_generate(_db, _category, **_kwargs):
        return "ATC-GH-261013-GEN001"

    monkeypatch.setattr(products, "record_audit_event", no_op)
    monkeypatch.setattr(products, "generate_unique_sku", fake_generate)
    session, _ = _create_session()
    result = await products.create_product(
        ProductCreate(**create_payload()), request(), session, actor
    )
    assert result["product"]["sku"] == "ATC-GH-261013-GEN001"
    created = session.added[0]
    assert created.sku == "ATC-GH-261013-GEN001"
    assert created.category == "GENERAL HOUSEHOLDS"


@pytest.mark.asyncio
async def test_create_product_preserves_explicit_sku_and_conflicts(monkeypatch):
    actor = make_user(role="admin")

    async def no_op(*_args, **_kwargs):
        return None

    async def fail_generate(*_args, **_kwargs):  # pragma: no cover - must not run
        raise AssertionError("generator must not run for explicit SKUs")

    monkeypatch.setattr(products, "record_audit_event", no_op)
    monkeypatch.setattr(products, "generate_unique_sku", fail_generate)
    session, _ = _create_session(explicit=True)
    result = await products.create_product(
        ProductCreate(**create_payload(sku="  TEA-100  ")),
        request(),
        session,
        actor,
    )
    assert result["product"]["sku"] == "TEA-100"

    conflict_session, _ = _create_session(existing_sku="TEA-100")
    with pytest.raises(HTTPException) as error:
        await products.create_product(
            ProductCreate(**create_payload(sku="TEA-100")),
            request(),
            conflict_session,
            actor,
        )
    assert error.value.status_code == 409
    assert error.value.detail == "SKU_ALREADY_EXISTS"


@pytest.mark.asyncio
async def test_bulk_upsert_generates_missing_skus(monkeypatch):
    actor = make_user(role="admin")
    generated = iter(["ATC-GH-261013-BULK01", "ATC-TOY-261013-BULK02"])

    async def fake_generate(_db, _category, **_kwargs):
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
    result = await execute_bulk_upsert(body, request(), session, actor)
    assert result == {"ok": True, "created": 2, "updated": 0}
    skus = sorted(p.sku for p in session.added if isinstance(p, Product))
    assert skus == ["ATC-GH-261013-BULK01", "KEEP-1"]


@pytest.mark.asyncio
async def test_replace_product_blank_sku_keeps_existing():
    actor = make_user(role="admin")
    product = make_product(sku="KEEP-1")
    product.updated_at = datetime.now(timezone.utc)
    category = ProductCategory(id=1, name="Beverages", active=True)

    class ReplaceSession(FakeSession):
        async def execute(self, statement, *args, **kwargs):
            statement_str = str(statement)
            if (
                statement_str.startswith("SELECT pg_advisory_xact_lock")
                or (
                    getattr(statement, "is_update", False)
                    and statement.table.name == "pricing_revision"
                )
                or "FROM portal_users" in statement_str
                or "FROM access_role_permissions" in statement_str
                or "FROM user_permission_overrides" in statement_str
            ):
                return await super().execute(statement, *args, **kwargs)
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
        product.id, body, request(), ReplaceSession([], users=[actor]), actor
    )
    assert result["product"]["sku"] == "KEEP-1"
    assert product.sku == "KEEP-1"


@pytest.mark.asyncio
@pytest.mark.parametrize("failures", [2, 5])
async def test_generated_insert_retries_without_rolling_back_outer_transaction(
    monkeypatch, failures
):
    from sqlalchemy.exc import IntegrityError

    class CollisionSession(FakeSession):
        calls = 0

        async def flush(self):
            self.calls += 1
            if self.calls <= failures:
                raise IntegrityError("insert", {}, Exception("unique SKU"))

        async def rollback(self):
            raise AssertionError("Outer category/upload locks must survive")

    monkeypatch.setattr(products, "is_sku_collision", lambda error: True)

    async def generate(*args, **kwargs):
        return "ATC-GH-261014-ABCDEF"

    monkeypatch.setattr(products, "_resolve_product_sku", generate)
    session = CollisionSession([])
    product = make_product(sku="COLLISION")
    if failures == 5:
        with pytest.raises(HTTPException) as caught:
            await products._insert_generated_product(session, product, request_id="test", row=2)
        assert caught.value.status_code == 409
        assert caught.value.detail["errors"][0]["field"] == "products.2.sku"
        assert session.calls == 5
    else:
        await products._insert_generated_product(session, product, request_id="test")
        assert session.calls == failures + 1
        assert product.sku == "ATC-GH-261014-ABCDEF"


def test_legacy_explicit_null_is_rejected_but_omission_generates():
    from app.modules.catalog.schemas import ProductCreate as LegacyCreate

    assert LegacyCreate(**create_payload()).sku is None
    with pytest.raises(ValidationError):
        LegacyCreate(**create_payload(sku=None))


@pytest.mark.asyncio
async def test_generator_skips_reserved_and_stored_candidates_and_exhausts(monkeypatch):
    from app.modules.catalog import sku as generator

    draws = iter(["RESERVED", "STORED", "AVAILABLE"])
    monkeypatch.setattr(generator, "build_sku_candidate", lambda category: next(draws))
    queried = []

    async def exists(db, candidate):
        queried.append(candidate)
        return candidate == "STORED"

    monkeypatch.setattr(generator, "sku_exists", exists)
    assert await generator.generate_unique_sku(None, "Toys", exclude={"RESERVED"}) == "AVAILABLE"
    assert queried == ["STORED", "AVAILABLE"]
    monkeypatch.setattr(generator, "build_sku_candidate", lambda category: "RESERVED")
    with pytest.raises(RuntimeError):
        await generator.generate_unique_sku(None, "Toys", exclude={"RESERVED"})
    monkeypatch.setattr(generator, "build_sku_candidate", lambda category: "STORED")
    with pytest.raises(HTTPException) as caught:
        await products._resolve_product_sku(None, None, "Toys", row=4)
    assert caught.value.status_code == 409
    assert caught.value.detail["errors"][0]["field"] == "products.4.sku"


@pytest.mark.asyncio
async def test_bulk_generation_excludes_explicit_and_earlier_generated_skus(monkeypatch):
    actor = make_user(role="admin")
    from app.modules.catalog import sku as generator

    candidates = iter(["EXPLICIT", "GENERATED-A", "GENERATED-A", "GENERATED-B"])
    monkeypatch.setattr(generator, "build_sku_candidate", lambda category: next(candidates))

    async def not_stored(*args):
        return False

    async def no_op(*args, **kwargs):
        return None

    monkeypatch.setattr(generator, "sku_exists", not_stored)
    monkeypatch.setattr(products, "record_audit_event", no_op)
    monkeypatch.setattr(products, "sync_product_images", no_op)
    session = _bulk_session(
        categories=[ProductCategory(id=1, name="GENERAL HOUSEHOLDS", active=True)]
    )
    body = products.BulkProductsRequest(
        products=[
            ProductCreate(**create_payload()),
            ProductCreate(**create_payload(sku="EXPLICIT")),
            ProductCreate(**create_payload(sku=" ")),
        ]
    )
    result = await execute_bulk_upsert(body, request(), session, actor)
    assert result["created"] == 3
    assert {p.sku for p in session.added if isinstance(p, Product)} == {
        "GENERATED-A",
        "GENERATED-B",
        "EXPLICIT",
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("sku_collision", [True, False])
async def test_explicit_insert_never_retries_and_preserves_error_type(monkeypatch, sku_collision):
    from sqlalchemy.exc import IntegrityError

    failure = IntegrityError("insert", {}, Exception("constraint failure"))

    class FailedInsert(FakeSession):
        calls = 0
        rolled_back = False

        async def flush(self):
            self.calls += 1
            raise failure

        async def rollback(self):
            self.rolled_back = True

    monkeypatch.setattr(products, "is_sku_collision", lambda error: sku_collision)
    session = FailedInsert([])
    expected = HTTPException if sku_collision else IntegrityError
    with pytest.raises(expected) as caught:
        await products._insert_new_product(
            session,
            make_product(sku="EXPLICIT"),
            sku_generated=False,
            request_id="explicit-race",
            actor_user_id=1,
        )
    assert session.calls == 1
    assert session.rolled_back
    if sku_collision:
        assert caught.value.status_code == 409
    else:
        assert caught.value is failure


@pytest.mark.asyncio
async def test_legacy_create_uses_shared_generator_and_emits_correlated_log(monkeypatch):
    actor = make_user(role="admin")
    from app.modules.catalog import router as legacy
    from app.modules.catalog.schemas import ProductCreate as LegacyCreate

    events = []

    async def generate(*args, **kwargs):
        return "ATC-GH-261014-ABCDEF"

    async def no_op(*args, **kwargs):
        return []

    monkeypatch.setattr(products, "generate_unique_sku", generate)
    monkeypatch.setattr(legacy, "sync_product_images", no_op)
    monkeypatch.setattr(legacy, "enhancement_status", no_op)
    monkeypatch.setattr(legacy, "log_event", lambda **event: events.append(event))
    session, _ = _create_session()
    result = await legacy.upsert_product(LegacyCreate(**create_payload()), session, actor)
    assert result.ok
    assert session.added[0].sku == "ATC-GH-261014-ABCDEF"
    generated = [event for event in events if event["action"] == "product.sku_generated"]
    assert len(generated) == 1
    assert generated[0]["category"] == "GENERAL HOUSEHOLDS"
    assert generated[0]["actor_user_id"] == actor.id


def test_generated_sku_input_schema_is_optional_but_not_nullable():
    from app.modules.catalog.schemas import ProductCreate as LegacyCreate

    for model in [ProductCreate, products.ProductReplace, LegacyCreate]:
        schema = model.model_json_schema()
        assert "sku" not in schema.get("required", [])
        assert schema["properties"]["sku"]["type"] == "string"
        assert "anyOf" not in schema["properties"]["sku"]


@pytest.fixture(autouse=True)
def inventory_creation_unit_boundary(catalog_inventory_boundary):
    return catalog_inventory_boundary

from decimal import Decimal

import pytest
from fastapi import HTTPException
from starlette.requests import Request

from app.config import settings
from app.models.product import Product, ProductCategory, ProductImage, ProductImageEnhancement
from app.routers import products
from app.routers.products import (
    BulkProductsRequest,
    CategoryCreate,
    CategoryPatch,
    ProductCreate,
    _product_out,
    _product_row,
    bulk_upsert,
    catalog_detail,
    create_category,
    list_catalog,
    patch_category,
)

from .conftest import FakeResult, FakeSession, make_user


def make_product(sku="SKU-1"):
    product = Product(
        id=1, sku=sku, name="Ceylon Tea", category="Beverages", pack="12 boxes",
        price=Decimal("100.00"), old_price=Decimal("120.00"), stock=10,
        reserved_stock=2, minimum_order=1, order_increment=1, active=True,
    )
    product.images = []
    return product


def product_body(sku):
    return ProductCreate(
        sku=sku, name=f"Product {sku}", category="Beverages", pack="case",
        price=Decimal("50.00"), image_urls=[f"https://cdn.test/{sku}.jpg"], stock=5,
    )


def request():
    return Request({"type": "http", "method": "POST", "path": "/", "headers": []})


def test_product_output_serializes_both_enhancement_states_and_fallback(monkeypatch):
    product = make_product()
    original = ProductImage(id=1, product_id=1, url="https://cdn.test/original.jpg", position=0)
    enhanced = ProductImage(id=2, product_id=1, url="https://cdn.test/second.jpg", position=1)
    enhanced.enhancement = ProductImageEnhancement(
        product_image_id=2, source_sha256="a" * 64, status="pending_approval",
        optimized_url="https://cdn.test/approved.webp", candidate_url="https://cdn.test/candidate.webp",
        model="test", prompt_version="v1", attempts=2, last_error="previous failure",
        reviewed_by=9,
    )
    product.images = [original, enhanced]

    output = _product_out(product)
    assert output["image"] == original.url
    assert output["imageAssets"][0]["status"] == "not_started"
    assert output["imageAssets"][1]["candidateUrl"] == "https://cdn.test/candidate.webp"
    assert output["imageAssets"][1]["attempts"] == 2

    product.images = []
    product.image_url = "https://cdn.test/legacy.jpg"
    monkeypatch.setattr(settings, "enable_inventory", False)
    assert "stock" not in _product_row(product)
    monkeypatch.setattr(settings, "enable_inventory", True)
    assert _product_row(product)["stock"] == 8


@pytest.mark.asyncio
async def test_catalog_filters_sorting_pagination_and_empty_page(monkeypatch):
    product = make_product()
    monkeypatch.setattr(settings, "enable_inventory", True)
    filtered = FakeSession([FakeResult(value=3), FakeResult(rows=[product])])
    result = await list_catalog(
        filtered, make_user(), page=1, limit=2, search="tea", category="Beverages",
        on_offer=True, in_stock=True, sort="-price",
    )
    assert result["nextPage"] == 2
    assert result["items"][0]["name"] == "Ceylon Tea"

    monkeypatch.setattr(settings, "enable_inventory", False)
    empty = await list_catalog(FakeSession([FakeResult(value=0), FakeResult(rows=[])]), make_user())
    assert empty["nextPage"] is None

    with pytest.raises(HTTPException, match="Unsupported sort field"):
        await list_catalog(FakeSession([]), make_user(), sort="unknown")


@pytest.mark.asyncio
async def test_catalog_detail_returns_product_or_not_found():
    product = make_product()
    assert (await catalog_detail(1, FakeSession([FakeResult(product)]), make_user()))["name"] == product.name
    with pytest.raises(HTTPException, match="Product not found"):
        await catalog_detail(999, FakeSession([FakeResult(None)]), make_user())


class CategorySession(FakeSession):
    def __init__(self, results, category=None):
        super().__init__(results)
        self.category = category

    async def get(self, _model, _object_id):
        return self.category


@pytest.mark.asyncio
async def test_category_create_and_patch_cover_conflicts_and_all_updates():
    admin = make_user(role="admin")
    existing = ProductCategory(id=1, name="Existing", sort_order=1, active=True)
    with pytest.raises(HTTPException, match="CATEGORY_ALREADY_EXISTS"):
        await create_category(CategoryCreate(name=" Existing "), FakeSession([FakeResult(existing)]), admin)

    created_session = FakeSession([FakeResult(None)])
    result = await create_category(CategoryCreate(name=" New ", sort_order=3), created_session, admin)
    assert result["category"]["name"] == "New"

    with pytest.raises(HTTPException, match="Category not found"):
        await patch_category(1, CategoryPatch(active=False), CategorySession([], None), admin)

    category = ProductCategory(id=1, name="Old", sort_order=1, active=True)
    conflict = ProductCategory(id=2, name="New", sort_order=2, active=True)
    with pytest.raises(HTTPException, match="CATEGORY_ALREADY_EXISTS"):
        await patch_category(1, CategoryPatch(name="New"), CategorySession([FakeResult(conflict)], category), admin)

    category = ProductCategory(id=1, name="Old", sort_order=1, active=True)
    session = CategorySession([FakeResult(None), FakeResult()], category)
    assert (await patch_category(1, CategoryPatch(name="New", sort_order=5, active=False), session, admin))["ok"]
    assert (category.name, category.sort_order, category.active) == ("New", 5, False)


@pytest.mark.asyncio
async def test_bulk_upsert_rejects_duplicates_then_creates_and_updates_atomically(monkeypatch):
    admin = make_user(role="admin")
    duplicate = BulkProductsRequest(products=[product_body("DUP"), product_body("DUP")])
    with pytest.raises(HTTPException) as error:
        await bulk_upsert(duplicate, request(), FakeSession([]), admin)
    assert error.value.status_code == 422

    async def no_op(*_args, **_kwargs):
        return None

    monkeypatch.setattr(products, "sync_product_images", no_op)
    monkeypatch.setattr(products, "ensure_category", no_op)
    monkeypatch.setattr(products.audit_service, "record_event", no_op)
    existing = make_product("EXISTING")
    session = FakeSession([FakeResult(rows=[existing])])
    result = await bulk_upsert(
        BulkProductsRequest(products=[product_body("EXISTING"), product_body("NEW")]),
        request(), session, admin,
    )
    assert result == {"ok": True, "created": 1, "updated": 1}
    assert existing.name == "Product EXISTING"
    assert any(isinstance(item, Product) and item.sku == "NEW" for item in session.added)

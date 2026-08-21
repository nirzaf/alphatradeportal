import inspect

import pytest

from .conftest import FakeResult, FakeSession, make_user
from app.modules.catalog.models import Product, ProductCategory, ProductImage, ProductImageEnhancement
from app.modules.catalog import router as catalog, products_router as products
from app.modules.catalog.schemas import ProductCreate as LegacyProductCreate, ProductBulkImport
from app.modules.catalog.service import _build_filter_conditions, require_active_category, sync_product_images


def test_catalog_filters_require_an_active_category_and_apply_optional_inventory_filters():
    baseline = _build_filter_conditions()
    filtered = _build_filter_conditions(
        search=" tea ",
        category="Beverages",
        on_offer=True,
        in_stock=True,
        enable_inventory=True,
    )
    inventory_disabled = _build_filter_conditions(in_stock=True, enable_inventory=False)

    assert len(baseline) == 2
    assert "product_categories" in str(baseline[1])
    assert len(filtered) == 6
    assert "reserved_stock" in str(filtered[-1])
    assert len(inventory_disabled) == len(baseline)


def test_product_mutations_never_enqueue_image_enhancement_automatically():
    mutation_handlers = [
        catalog.upsert_product,
        catalog.bulk_upsert_products,
        products.create_product,
        products.patch_product,
        products.replace_product,
        products.bulk_upsert,
    ]

    for handler in mutation_handlers:
        assert "enqueue_product_images" not in inspect.getsource(handler)


@pytest.mark.asyncio
async def test_sync_product_images_preserves_identity_and_enhancement_when_reordered():
    front = ProductImage(id=11, product_id=7, url="https://cdn.example/front.jpg", position=0)
    back = ProductImage(id=12, product_id=7, url="https://cdn.example/back.jpg", position=1)
    front.enhancement = ProductImageEnhancement(
        product_image_id=11,
        optimized_url="https://cdn.example/front-approved.webp",
        status="approved",
        source_sha256="a" * 64,
        model="gemini-3.1-flash-image",
        prompt_version="test",
    )
    product = Product(id=7, sku="SKU-7", name="Product", category="Other", pack="", price=1, stock=1)
    product.images = [front, back]
    session = FakeSession([FakeResult(rows=[front, back])])

    await sync_product_images(session, product, [back.url, front.url])

    assert product.images == [back, front]
    assert [image.id for image in product.images] == [12, 11]
    assert [image.position for image in product.images] == [0, 1]
    assert front.enhancement.optimized_url == "https://cdn.example/front-approved.webp"
    assert session.deleted == []


@pytest.mark.asyncio
async def test_sync_product_images_deletes_only_removed_images():
    retained = ProductImage(id=11, product_id=7, url="https://cdn.example/front.jpg", position=0)
    removed = ProductImage(id=12, product_id=7, url="https://cdn.example/back.jpg", position=1)
    product = Product(id=7, sku="SKU-7", name="Product", category="Other", pack="", price=1, stock=1)
    product.images = [retained, removed]
    session = FakeSession([FakeResult(rows=[retained, removed])])

    await sync_product_images(session, product, [retained.url, "https://cdn.example/new.jpg"])

    assert session.deleted == [removed]
    assert product.images[0] is retained
    assert product.images[1].url == "https://cdn.example/new.jpg"


@pytest.mark.asyncio
async def test_sync_product_images_enforces_the_defensive_twelve_image_cap():
    product = Product(id=7, sku="SKU-7", name="Product", category="Other", pack="case", price=1, stock=1)
    with pytest.raises(Exception) as error:
        await sync_product_images(FakeSession([]), product, [f"https://cdn.example/{index}.jpg" for index in range(13)])
    assert error.value.status_code == 422


@pytest.mark.asyncio
async def test_category_requirement_rejects_missing_and_inactive_but_retains_current_category():
    with pytest.raises(Exception, match="CATEGORY_NOT_FOUND"):
        await require_active_category(FakeSession([FakeResult(None)]), "Missing")

    inactive = ProductCategory(id=1, name="Archived", sort_order=1, active=False)
    with pytest.raises(Exception, match="CATEGORY_INACTIVE"):
        await require_active_category(FakeSession([FakeResult(inactive)]), "Archived")

    retained = await require_active_category(
        FakeSession([FakeResult(inactive)]), " Archived ", allow_existing_name="archived",
    )
    assert retained is inactive


@pytest.mark.asyncio
async def test_legacy_catalog_create_is_strict_and_delegates_bulk_requests(monkeypatch):
    admin = make_user(role="admin")
    body = LegacyProductCreate(
        sku="LEGACY-1", name="Legacy", category="Beverages", pack="case", price=1, stock=0,
        image_url=" https://cdn.example/front.jpg ",
        image_urls=["https://cdn.example/front.jpg", "https://cdn.example/back.jpg"],
    )
    with pytest.raises(Exception) as duplicate_error:
        await catalog.upsert_product(body, FakeSession([FakeResult(91)]), admin)
    assert duplicate_error.value.status_code == 409

    active_category = ProductCategory(id=1, name="Beverages", sort_order=1, active=True)

    async def enhancement_stub(_db, _product_id):
        return []

    monkeypatch.setattr(catalog, "enhancement_status", enhancement_stub)
    created = await catalog.upsert_product(
        body,
        FakeSession([FakeResult(None), FakeResult(active_category), FakeResult(rows=[])]),
        admin,
    )
    assert created.ok is True
    assert created.product["imageAssets"] == []

    async def bulk_stub(canonical_body, request, db, actor):
        assert canonical_body.products[0].sku == "LEGACY-1"
        assert actor is admin
        return {"ok": True, "created": 1, "updated": 2}

    monkeypatch.setattr(catalog, "bulk_upsert", bulk_stub)
    result = await catalog.bulk_upsert_products(
        ProductBulkImport(products=[body]), object(), FakeSession([]), admin,
    )
    assert result.count == 3


def test_legacy_product_schema_rejects_thirteen_unique_images():
    with pytest.raises(Exception, match="no more than 12"):
        LegacyProductCreate(
            sku="LEGACY-13", name="Legacy", category="Beverages", pack="case", price=1,
            image_url="https://cdn.example/cover.jpg",
            image_urls=[f"https://cdn.example/{index}.jpg" for index in range(12)],
        )

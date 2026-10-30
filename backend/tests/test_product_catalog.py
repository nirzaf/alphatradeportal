import inspect
from datetime import datetime, timezone
from decimal import Decimal
from unittest.mock import AsyncMock

import pytest
from app.modules.catalog import products_router as products
from app.modules.catalog import router as catalog
from app.modules.catalog import service as catalog_service
from app.modules.catalog.models import (
    Product,
    ProductAdditionalCategory,
    ProductCategory,
    ProductImage,
    ProductImageEnhancement,
    ProductImageJob,
)
from app.modules.catalog.products_router import ProductCreate, ProductPatch, ProductReplace
from app.modules.catalog.schemas import ProductBulkImport
from app.modules.catalog.schemas import ProductCreate as LegacyProductCreate
from app.modules.catalog.service import (
    _build_filter_conditions,
    list_catalog_products,
    require_active_category,
    sync_additional_categories,
    sync_product_images,
    validate_additional_categories,
)

from .conftest import FakeResult, FakeRow, FakeSession, make_user


def test_additional_category_payloads_distinguish_omission_clear_and_invalid_values():
    create_values = {
        "name": "Phone",
        "category": "Smartphones",
        "price": "10.00",
    }
    created = ProductCreate.model_validate(create_values)
    assert created.additional_category_ids == []
    assert "additional_category_ids" not in created.model_fields_set
    assert ProductCreate.model_validate(
        {**create_values, "additional_category_ids": [3, 4]}
    ).additional_category_ids == [3, 4]
    for invalid in (None, ["3"], [True]):
        with pytest.raises(ValueError):
            ProductCreate.model_validate({**create_values, "additional_category_ids": invalid})
    assert ProductCreate.model_validate(
        {**create_values, "additional_category_ids": [3, 3]}
    ).additional_category_ids == [3, 3]

    omitted_patch = ProductPatch.model_validate({"expected_updated_at": "2026-01-01T00:00:00Z"})
    clearing_patch = ProductPatch.model_validate(
        {"expected_updated_at": "2026-01-01T00:00:00Z", "additional_category_ids": []}
    )
    assert "additional_category_ids" not in omitted_patch.model_fields_set
    assert clearing_patch.model_fields_set == {"expected_updated_at", "additional_category_ids"}
    with pytest.raises(ValueError):
        ProductPatch.model_validate(
            {"expected_updated_at": "2026-01-01T00:00:00Z", "additional_category_ids": None}
        )
    replace = ProductReplace.model_validate(create_values)
    assert "additional_category_ids" not in replace.model_fields_set


def test_additional_category_validation_and_link_reconciliation():
    root = ProductCategory(id=1, name="Offers", active=True, sort_order=1)
    child = ProductCategory(id=2, name="Featured", parent_id=1, active=True, sort_order=1)
    inactive = ProductCategory(id=3, name="Old offers", active=False, sort_order=2)
    categories = {item.name.lower(): item for item in [root, child, inactive]}
    selected = validate_additional_categories(categories, [2], "Smartphones")
    product = Product(sku="MULTI-1", name="Phone", category="Smartphones", price=1)
    previous, current = sync_additional_categories(product, selected)
    assert previous == [] and current == [2]
    assert isinstance(product.additional_category_links[0], ProductAdditionalCategory)
    assert product.additional_category_links[0].category is child
    with pytest.raises(Exception, match="PRIMARY_CATEGORY_DUPLICATED"):
        validate_additional_categories(categories, [2], "Featured")
    with pytest.raises(Exception, match="CATEGORY_NOT_FOUND"):
        validate_additional_categories(categories, [999], "Smartphones")
    with pytest.raises(Exception, match="CATEGORY_INACTIVE"):
        validate_additional_categories(categories, [3], "Smartphones")
    with pytest.raises(Exception, match="DUPLICATE_ADDITIONAL_CATEGORY"):
        validate_additional_categories(categories, [2, 2], "Smartphones")
    retained = validate_additional_categories(
        categories,
        [3],
        "Smartphones",
        existing_ids={3},
        allow_existing_inactive=True,
    )
    assert retained == [inactive]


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


def test_catalog_product_row_matches_responsive_image_source_contract():
    image = ProductImage(
        id=11,
        product_id=7,
        url="https://cdn.example/source.jpg",
        position=0,
        responsive_sources=[
            {
                "url": "https://cdn.example/variants/320.webp",
                "width": 320,
                "height": 180,
                "type": "image/webp",
            }
        ],
        responsive_source_url="https://cdn.example/source.jpg",
    )
    product = Product(
        id=7,
        sku="SKU-7",
        name="Product",
        category="Other",
        pack="",
        price=1,
        stock=1,
        minimum_order=1,
        order_increment=1,
        show_stock_to_buyers=False,
    )
    product.images = [image]

    row = catalog_service.catalog_product_row(product, include_inventory=False)
    response_product = products.CatalogPageResponse.CatalogProduct.model_validate(row)

    assert response_product.imageSources[0].type == "image/webp"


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
    product = Product(
        id=7, sku="SKU-7", name="Product", category="Other", pack="", price=1, stock=1
    )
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
    product = Product(
        id=7, sku="SKU-7", name="Product", category="Other", pack="", price=1, stock=1
    )
    product.images = [retained, removed]
    session = FakeSession([FakeResult(rows=[retained, removed])])

    await sync_product_images(session, product, [retained.url, "https://cdn.example/new.jpg"])

    assert session.deleted == [removed]
    assert product.images[0] is retained
    assert product.images[1].url == "https://cdn.example/new.jpg"


@pytest.mark.asyncio
async def test_sync_product_images_tombstones_queued_sources_and_cleans_derived_objects(
    monkeypatch,
):
    removed = ProductImage(
        id=12,
        product_id=7,
        url="https://cdn.example/old.jpg",
        position=0,
        responsive_sources=[{"objectKey": "products/variants/12/hash/320.webp"}],
    )
    enhancement = ProductImageEnhancement(
        product_image_id=removed.id,
        optimized_url="https://cdn.example/products/optimized/old.webp",
        candidate_url="https://cdn.example/products/optimized/candidate.webp",
        status="queued",
        model="mai-image-2-5-flash",
        prompt_version="prompt-v1",
    )
    active_job = ProductImageJob(
        id=19,
        enhancement_id=1,
        idempotency_key="old-job",
        status="processing",
        claim_token="claim",
        claimed_by="worker",
        claimed_at=datetime.now(timezone.utc),
        heartbeat_at=datetime.now(timezone.utc),
        locked_until=datetime.now(timezone.utc),
    )
    removed.enhancement = enhancement
    enhancement.jobs = [active_job]
    product = Product(
        id=7, sku="SKU-7", name="Product", category="Other", pack="", price=1, stock=1
    )
    product.images = [removed]
    session = FakeSession([FakeResult(rows=[removed])])
    derived_cleanup = AsyncMock(return_value=True)
    original_cleanup = AsyncMock(return_value=True)
    monkeypatch.setattr(catalog_service, "enqueue_derived_asset_cleanup", derived_cleanup)
    monkeypatch.setattr(catalog_service, "enqueue_storage_object_cleanup", original_cleanup)

    await sync_product_images(session, product, ["https://cdn.example/new.jpg"])

    assert removed.deleted_at is not None
    assert active_job.status == "superseded"
    assert active_job.claim_token is None
    assert derived_cleanup.await_count == 3
    original_cleanup.assert_awaited_once_with(session, removed.url, object_kind="original")
    assert [image.url for image in product.images] == ["https://cdn.example/new.jpg"]
    assert product.image_url == "https://cdn.example/new.jpg"


@pytest.mark.asyncio
async def test_sync_product_images_enforces_the_defensive_twelve_image_cap():
    product = Product(
        id=7, sku="SKU-7", name="Product", category="Other", pack="case", price=1, stock=1
    )
    with pytest.raises(Exception) as error:
        await sync_product_images(
            FakeSession([]), product, [f"https://cdn.example/{index}.jpg" for index in range(13)]
        )
    assert error.value.status_code == 422


@pytest.mark.asyncio
async def test_category_requirement_rejects_missing_and_inactive_but_retains_current_category():
    with pytest.raises(Exception, match="CATEGORY_NOT_FOUND"):
        await require_active_category(FakeSession([FakeResult(None)]), "Missing")

    inactive = ProductCategory(id=1, name="Archived", sort_order=1, active=False)
    with pytest.raises(Exception, match="CATEGORY_INACTIVE"):
        await require_active_category(FakeSession([FakeResult(inactive)]), "Archived")

    retained = await require_active_category(
        FakeSession([FakeResult(inactive)]),
        " Archived ",
        allow_existing_name="archived",
    )
    assert retained is inactive


@pytest.mark.asyncio
async def test_legacy_catalog_create_is_strict_and_delegates_bulk_requests(monkeypatch):
    admin = make_user(role="admin")
    body = LegacyProductCreate(
        sku="LEGACY-1",
        name="Legacy",
        category="Beverages",
        pack="case",
        price=1,
        stock=0,
        image_url=" https://cdn.example/front.jpg ",
        image_urls=["https://cdn.example/front.jpg", "https://cdn.example/back.jpg"],
    )
    active_category = ProductCategory(id=1, name="Beverages", sort_order=1, active=True)
    with pytest.raises(Exception) as duplicate_error:
        await catalog.upsert_product(
            body,
            FakeSession(
                [FakeResult(91), FakeResult(active_category), FakeResult(rows=[active_category])],
                users=[admin],
            ),
            admin,
        )
    assert duplicate_error.value.status_code == 409

    active_category = ProductCategory(id=1, name="Beverages", sort_order=1, active=True)

    async def enhancement_stub(_db, _product_id):
        return []

    monkeypatch.setattr(catalog, "enhancement_status", enhancement_stub)
    created = await catalog.upsert_product(
        body,
        FakeSession(
            [
                FakeResult(None),
                FakeResult(active_category),
                FakeResult(rows=[active_category]),
                FakeResult(rows=[]),
            ],
            users=[admin],
        ),
        admin,
    )
    assert created.ok is True
    assert created.product["imageAssets"] == []

    async def bulk_stub(canonical_body, request, db, actor, **kwargs):
        assert canonical_body.products[0].sku == "LEGACY-1"
        assert actor is admin
        return {"ok": True, "created": 1, "updated": 2}

    monkeypatch.setattr(catalog, "execute_bulk_upsert", bulk_stub)
    result = await catalog.bulk_upsert_products(
        ProductBulkImport(products=[body]),
        object(),
        FakeSession([], users=[admin]),
        admin,
    )
    assert result.count == 3


def test_legacy_product_schema_rejects_thirteen_unique_images():
    with pytest.raises(Exception, match="no more than 12"):
        LegacyProductCreate(
            sku="LEGACY-13",
            name="Legacy",
            category="Beverages",
            pack="case",
            price=1,
            image_url="https://cdn.example/cover.jpg",
            image_urls=[f"https://cdn.example/{index}.jpg" for index in range(12)],
        )


class CatalogSession(FakeSession):
    def __init__(self, results, bind):
        super().__init__(results)
        self.bind = bind

    def get_bind(self):
        return self.bind


@pytest.mark.asyncio
async def test_catalog_facets_are_bounded_and_continuation_reuses_cached_metadata():
    catalog_service._best_seller_cache.clear()
    catalog_service._category_localization_cache.clear()
    now = datetime.now(timezone.utc)
    products_for_first_page = []
    for product_id in (1, 2):
        product = Product(
            id=product_id,
            sku=f"SKU-{product_id}",
            name=f"Product {product_id}",
            description="Performance fixture",
            category="GLASSWARES",
            pack="case",
            price=Decimal("2500.00"),
            old_price=Decimal("3000.00") if product_id == 1 else None,
            stock=20,
            reserved_stock=2,
            minimum_order=1,
            order_increment=1,
            featured_rank=product_id,
            show_stock_to_buyers=True,
            active=True,
            created_at=now,
        )
        product.images = []
        products_for_first_page.append(product)

    bind = object()
    first_page = CatalogSession(
        [
            FakeResult(rows=products_for_first_page),
            FakeResult(rows=[FakeRow(product_id=1)]),
            FakeResult(
                rows=[
                    ProductCategory(
                        id=1,
                        name="GLASSWARES",
                        active=True,
                        sort_order=1,
                        localized={"si": "වීදුරු භාණ්ඩ"},
                    )
                ]
            ),
            FakeResult(rows=[FakeRow(target_category_id=1, count=2)]),
            FakeResult(
                rows=[
                    FakeRow(
                        row_type="aggregate",
                        total_count=2,
                        in_stock_count=2,
                        offer_count=1,
                        bucket=None,
                        bucket_count=None,
                    ),
                    FakeRow(
                        row_type="bucket",
                        total_count=None,
                        in_stock_count=None,
                        offer_count=None,
                        bucket=0,
                        bucket_count=2,
                    ),
                ]
            ),
        ],
        bind,
    )

    items, cursor, total, facets = await list_catalog_products(
        db=first_page,
        limit=1,
        enable_inventory=True,
        include_facets=True,
    )

    assert len(first_page.statements) == 5
    assert total == 2
    assert cursor is not None
    assert facets == {
        "totalCount": 2,
        "inStockCount": 2,
        "offerCount": 1,
        "categoryCounts": {"GLASSWARES": 2},
        "priceBuckets": [{"min": 0.0, "max": 4999.99, "count": 2}],
    }
    assert items[0]["merchandisingBadge"] == "best_seller"
    assert items[0]["categoryLocalized"] == {"si": "වීදුරු භාණ්ඩ"}

    continuation_product = products_for_first_page[1]
    continuation = CatalogSession([FakeResult(rows=[continuation_product])], bind)
    continued_items, next_cursor, continued_total, continued_facets = await list_catalog_products(
        db=continuation,
        cursor=cursor,
        limit=1,
        include_facets=False,
    )

    assert len(continuation.statements) == 1
    assert [item["id"] for item in continued_items] == [2]
    assert next_cursor is None
    assert continued_total is None
    assert continued_facets is None
    assert continued_items[0]["categoryLocalized"] == {"si": "වීදුරු භාණ්ඩ"}


def test_catalog_cache_scope_fails_open_without_a_session_bind():
    assert catalog_service._cache_scope(object()) is None


@pytest.fixture(autouse=True)
def inventory_creation_unit_boundary(catalog_inventory_boundary):
    return catalog_inventory_boundary

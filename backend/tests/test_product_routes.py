from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.catalog import products_router as products
from app.modules.catalog.models import (
    Product,
    ProductAdditionalCategory,
    ProductCategory,
    ProductImage,
    ProductImageEnhancement,
)
from app.modules.catalog.products_router import (
    BulkProductsRequest,
    CategoryCreate,
    CategoryPatch,
    ImageEnhancementRequest,
    ProductCreate,
    ProductPatch,
    ProductReplace,
    ProductStatusUpdate,
    _product_out,
    _product_row,
    bulk_upsert,
    catalog_detail,
    create_category,
    create_product,
    delete_category,
    list_admin_products,
    list_catalog,
    patch_category,
    patch_product,
    replace_product,
    sku_availability,
    update_product_status,
)
from app.platform.settings.config import settings
from fastapi import HTTPException
from pydantic import ValidationError
from starlette.requests import Request

from .conftest import FakeResult, make_user
from .conftest import FakeSession as BaseFakeSession


@pytest.fixture(autouse=True)
def isolated_catalog_read_policy(catalog_read_pricing_boundary):
    return catalog_read_pricing_boundary


class FakeSession(BaseFakeSession):
    async def refresh(self, instance, attribute_names=None):
        if isinstance(instance, Product) and not isinstance(instance.updated_at, datetime):
            instance.updated_at = datetime.now(timezone.utc)


def make_product(sku="SKU-1"):
    product = Product(
        id=1,
        sku=sku,
        name="Ceylon Tea",
        category="Beverages",
        pack="12 boxes",
        price=Decimal("100.00"),
        old_price=Decimal("120.00"),
        stock=10,
        reserved_stock=2,
        minimum_order=1,
        order_increment=1,
        active=True,
    )
    product.images = []
    product.updated_at = datetime(2026, 8, 14, tzinfo=timezone.utc)
    return product


@pytest.mark.parametrize("value", [None, 0, 1, 2147483647])
def test_product_patch_accepts_optional_nonnegative_integer_low_stock_threshold(value):
    assert ProductPatch.model_validate({"low_stock_threshold": value}).low_stock_threshold == value


@pytest.mark.parametrize("value", [True, False, -1, 1.5, "1", 2147483648])
def test_product_patch_rejects_non_integer_or_out_of_range_low_stock_threshold(value):
    with pytest.raises(ValidationError):
        ProductPatch.model_validate({"low_stock_threshold": value})


def test_low_stock_threshold_is_patch_only_and_omitted_is_not_a_clear():
    assert "low_stock_threshold" not in ProductCreate.model_fields
    assert "low_stock_threshold" not in ProductReplace.model_fields
    assert "low_stock_threshold" not in ProductPatch.model_validate({}).model_fields_set


def product_body(sku):
    return ProductCreate(
        sku=sku,
        name=f"Product {sku}",
        category="Beverages",
        pack="case",
        price=Decimal("50.00"),
        image_urls=[f"https://cdn.test/{sku}.jpg"],
        stock=5,
    )


def request():
    return Request({"type": "http", "method": "POST", "path": "/", "headers": []})


def test_product_output_serializes_both_enhancement_states_and_fallback(monkeypatch):
    product = make_product()
    product.description = "Wholesale tea description"
    product.updated_at = datetime(2026, 8, 14, tzinfo=timezone.utc)
    original = ProductImage(id=1, product_id=1, url="https://cdn.test/original.jpg", position=0)
    enhanced = ProductImage(id=2, product_id=1, url="https://cdn.test/second.jpg", position=1)
    enhanced.enhancement = ProductImageEnhancement(
        product_image_id=2,
        source_sha256="a" * 64,
        status="pending_approval",
        optimized_url="https://cdn.test/approved.webp",
        candidate_url="https://cdn.test/candidate.webp",
        model="test",
        prompt_version="v1",
        attempts=2,
        last_error="previous failure",
        reviewed_by=9,
    )
    product.images = [original, enhanced]

    output = _product_out(product)
    assert output["image"] == original.url
    assert output["sku"] == "SKU-1"
    assert output["description"] == "Wholesale tea description"
    assert output["updatedAt"] == product.updated_at
    assert output["imageAssets"][0]["status"] == "not_started"
    assert output["imageAssets"][1]["candidateUrl"] == "https://cdn.test/candidate.webp"
    assert output["imageAssets"][1]["attempts"] == 2

    product.images = []
    product.image_url = "https://cdn.test/legacy.jpg"
    product.show_stock_to_buyers = False
    monkeypatch.setattr(settings, "enable_inventory", False)
    assert _product_row(product)["stock"] is None
    monkeypatch.setattr(settings, "enable_inventory", True)
    assert _product_row(product)["stock"] is None
    product.show_stock_to_buyers = True
    assert _product_row(product, enable_inventory=False)["stock"] == 10
    assert (
        _product_row(product, enable_inventory=True)["stock"] == 8
    )  # available = stock - reserved


@pytest.mark.asyncio
async def test_catalog_filters_sorting_pagination_and_empty_page(monkeypatch):
    product = make_product()
    monkeypatch.setattr(settings, "enable_inventory", True)
    filtered = FakeSession(
        [
            FakeResult(value=3),
            FakeResult(rows=[product]),
            FakeResult(rows=[]),
            FakeResult(rows=[]),
        ]
    )
    result = await list_catalog(
        filtered,
        make_user(),
        page=1,
        limit=2,
        search="tea",
        category="Beverages",
        on_offer=True,
        in_stock=True,
        sort="-price",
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
    detail = await catalog_detail(
        1, FakeSession([FakeResult(product), FakeResult(rows=[]), FakeResult(rows=[])]), make_user()
    )
    assert detail["name"] == product.name
    assert detail["sku"] == product.sku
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
        await create_category(
            CategoryCreate(name=" Existing "), FakeSession([FakeResult(existing)]), admin
        )

    class CreateSession(FakeSession):
        async def flush(self):
            for item in self.added:
                if isinstance(item, ProductCategory) and item.id is None:
                    item.id = 3

    created_session = CreateSession([FakeResult(None)])
    result = await create_category(
        CategoryCreate(name=" New ", sort_order=3), created_session, admin
    )
    assert result["category"]["name"] == "New"

    with pytest.raises(HTTPException, match="Category not found"):
        await patch_category(
            1, CategoryPatch(active=False), CategorySession([FakeResult(None)], None), admin
        )

    category = ProductCategory(id=1, name="Old", sort_order=1, active=True)
    conflict = ProductCategory(id=2, name="New", sort_order=2, active=True)
    with pytest.raises(HTTPException, match="CATEGORY_ALREADY_EXISTS"):
        await patch_category(
            1,
            CategoryPatch(name="New"),
            CategorySession([FakeResult(rows=[category]), FakeResult(conflict)], category),
            admin,
        )

    category = ProductCategory(id=1, name="Old", sort_order=1, active=True)
    session = CategorySession(
        [
            FakeResult(rows=[category]),
            FakeResult(None),
            FakeResult(),
            FakeResult(None),
        ],
        category,
    )
    assert (
        await patch_category(
            1, CategoryPatch(name="New", sort_order=5, active=False), session, admin
        )
    )["ok"]
    assert (category.name, category.sort_order, category.active) == ("New", 5, False)


@pytest.mark.asyncio
async def test_delete_category_allows_only_unassigned_leaf_subcategories():
    admin = make_user(role="admin")

    with pytest.raises(HTTPException) as missing:
        await delete_category(99, CategorySession([FakeResult(rows=[])]), admin)
    assert missing.value.status_code == 404

    root = ProductCategory(id=1, name="Root", active=True)
    with pytest.raises(HTTPException) as root_error:
        await delete_category(1, CategorySession([FakeResult(rows=[root])]), admin)
    assert root_error.value.status_code == 409
    assert root_error.value.detail == "CATEGORY_NOT_SUBCATEGORY"

    parent = ProductCategory(id=2, name="Parent", parent_id=1, active=True)
    child = ProductCategory(id=3, name="Child", parent_id=2, active=True)
    with pytest.raises(HTTPException) as children_error:
        await delete_category(2, CategorySession([FakeResult(rows=[root, parent, child])]), admin)
    assert children_error.value.status_code == 409
    assert children_error.value.detail == "CATEGORY_HAS_CHILDREN"

    assigned = ProductCategory(id=4, name="Assigned", parent_id=1, active=True)
    assigned_session = CategorySession([FakeResult(rows=[root, assigned]), FakeResult(value=77)])
    with pytest.raises(HTTPException) as products_error:
        await delete_category(4, assigned_session, admin)
    assert products_error.value.status_code == 409
    assert products_error.value.detail == "CATEGORY_HAS_PRODUCTS"
    assert assigned_session.deleted == []

    empty = ProductCategory(id=5, name="Empty", parent_id=1, active=True)
    empty_session = CategorySession([FakeResult(rows=[root, empty]), FakeResult(value=None)])
    assert await delete_category(5, empty_session, admin) == {"ok": True}
    assert empty_session.deleted == [empty]
    assert empty_session.info["catalog_invalidate_caches"] is True


@pytest.mark.asyncio
async def test_category_with_active_product_cannot_be_deactivated():
    category = ProductCategory(id=1, name="Beverages", active=True)
    session = CategorySession([FakeResult(rows=[category]), FakeResult(value=99)], category)
    with pytest.raises(HTTPException) as error:
        await patch_category(1, CategoryPatch(active=False), session, make_user(role="admin"))
    assert error.value.status_code == 409
    assert error.value.detail == "CATEGORY_HAS_ACTIVE_PRODUCTS"
    assert category.active is True


@pytest.mark.asyncio
async def test_archived_products_do_not_block_category_deactivation():
    category = ProductCategory(id=1, name="Archived products only", active=True)
    # The active-product-only query returns no row when every referenced
    # product is archived (`active = false`).
    session = CategorySession([FakeResult(rows=[category]), FakeResult(value=None)], category)
    result = await patch_category(
        1,
        CategoryPatch(active=False),
        session,
        make_user(role="admin"),
    )
    assert result == {"ok": True}
    assert category.active is False


@pytest.mark.asyncio
async def test_inactive_category_rejects_product_create_move_or_restore():
    inactive = ProductCategory(id=1, name="Archived", active=False)
    admin = make_user(role="admin")

    with pytest.raises(HTTPException) as create_error:
        await create_product(
            ProductCreate(
                sku="NEW-INACTIVE",
                name="Blocked create",
                category="Archived",
                price=Decimal("10.00"),
            ),
            request(),
            FakeSession([FakeResult(None), FakeResult(inactive)], users=[admin]),
            admin,
        )
    assert create_error.value.detail == "CATEGORY_INACTIVE"

    active_product = make_product("MOVE-INACTIVE")
    with pytest.raises(HTTPException) as move_error:
        await patch_product(
            active_product.id,
            ProductPatch(category="Archived", expected_updated_at=active_product.updated_at),
            request(),
            FakeSession(
                [
                    FakeResult(active_product),
                    FakeResult(rows=[inactive]),
                    FakeResult(active_product),
                ],
                users=[admin],
            ),
            admin,
        )
    assert move_error.value.detail["code"] == "CATEGORY_INACTIVE"

    archived_product = make_product("RESTORE-INACTIVE")
    archived_product.active = False
    archived_product.category = "Archived"
    with pytest.raises(HTTPException) as restore_error:
        await update_product_status(
            archived_product.id,
            ProductStatusUpdate(active=True, reason="Catalog review complete"),
            request(),
            FakeSession(
                [
                    FakeResult(archived_product),
                    FakeResult(rows=[inactive]),
                    FakeResult(archived_product),
                ],
                users=[admin],
            ),
            admin,
        )
    assert restore_error.value.detail["code"] == "CATEGORY_INACTIVE"


@pytest.mark.asyncio
async def test_bulk_upsert_rejects_duplicates_then_creates_and_updates_atomically(monkeypatch):
    admin = make_user(role="admin")
    duplicate = BulkProductsRequest(products=[product_body("DUP"), product_body("DUP")])
    with pytest.raises(HTTPException) as error:
        await bulk_upsert(duplicate, request(), FakeSession([], users=[admin]), admin)
    assert error.value.status_code == 422

    async def no_op(*_args, **_kwargs):
        return None

    monkeypatch.setattr(products, "sync_product_images", no_op)
    monkeypatch.setattr(products, "record_audit_event", no_op)
    existing = make_product("EXISTING")
    active_category = ProductCategory(id=1, name="Beverages", sort_order=1, active=True)
    session = FakeSession(
        [
            FakeResult(rows=[existing]),
            FakeResult(rows=[active_category]),
            FakeResult(rows=[existing]),
        ],
        users=[admin],
    )
    result = await bulk_upsert(
        BulkProductsRequest(
            products=[
                product_body("EXISTING").model_copy(update={"stock": existing.stock}),
                product_body("NEW"),
            ]
        ),
        request(),
        session,
        admin,
    )
    assert result == {"ok": True, "created": 1, "updated": 1}
    assert existing.name == "Product EXISTING"
    assert any(isinstance(item, Product) and item.sku == "NEW" for item in session.added)


@pytest.mark.asyncio
async def test_admin_product_list_returns_server_pagination_and_inactive_products():
    product = make_product()
    product.active = False
    session = FakeSession([FakeResult(value=11), FakeResult(rows=[product])])
    result = await list_admin_products(
        session,
        make_user(role="admin"),
        page=2,
        limit=10,
        search="SKU",
        category="Beverages",
        in_stock=True,
        activity="all",
    )
    assert result["page"] == 2
    assert result["totalCount"] == 11
    assert result["nextPage"] is None
    assert result["items"][0]["active"] is False


def test_product_validation_trims_required_values_and_rejects_zero_price():
    body = ProductCreate(
        sku=" SKU ",
        name=" Tea ",
        description=" Product description ",
        category=" Beverages ",
        pack=" case ",
        price=1,
        stock=0,
    )
    assert (body.sku, body.name, body.category, body.pack) == ("SKU", "Tea", "Beverages", "case")
    assert body.description == "Product description"
    assert (
        ProductCreate(
            sku="SKU-OPTIONAL-PACK", name="Tea", category="Beverages", price=1, stock=0
        ).pack
        == ""
    )
    assert ProductPatch(pack="").pack == ""
    assert (
        ProductCreate(sku=" ", name="Tea", category="Beverages", pack="case", price=1, stock=0).sku
        is None
    )
    with pytest.raises(Exception):
        ProductCreate(sku="SKU", name="Tea", category="Beverages", pack="case", price=0, stock=0)
    assert (
        len(
            ProductPatch(
                image_urls=[f"https://cdn.test/{index}.png" for index in range(12)],
                staged_upload_ids=["new"],
            ).image_urls
        )
        == 12
    )
    with pytest.raises(Exception):
        CategoryCreate(name="   ")
    with pytest.raises(Exception, match="no more than 12"):
        ProductCreate(
            sku="SKU",
            name="Tea",
            category="Beverages",
            pack="case",
            price=1,
            image_url="https://cdn.test/cover.png",
            image_urls=[f"https://cdn.test/{index}.png" for index in range(12)],
        )
    with pytest.raises(Exception, match="reason is required"):
        products.ProductStatusUpdate(active=False, reason="   ")
    assert ProductCreate.trim_required_strings(5) == 5


@pytest.mark.asyncio
async def test_product_patch_persists_description(monkeypatch):
    actor = make_user(role="admin")

    async def no_op(*_args, **_kwargs):
        return None

    monkeypatch.setattr(products, "record_audit_event", no_op)
    product = make_product()
    product.updated_at = datetime(2026, 8, 14, tzinfo=timezone.utc)
    category = ProductCategory(id=1, name="Beverages", active=True)
    result = await patch_product(
        product.id,
        ProductPatch(
            description="  Updated product description  ", expected_updated_at=product.updated_at
        ),
        request(),
        FakeSession(
            [FakeResult(product), FakeResult(rows=[category]), FakeResult(product)], users=[actor]
        ),
        actor,
    )
    assert product.description == "Updated product description"
    assert result["product"]["description"] == "Updated product description"


@pytest.mark.asyncio
async def test_product_patch_rejects_a_stale_editor_before_applying_changes():
    product = make_product()
    product.updated_at = datetime(2026, 8, 14, tzinfo=timezone.utc)
    stale_timestamp = product.updated_at - timedelta(minutes=1)
    category = ProductCategory(id=1, name="Beverages", active=True)

    with pytest.raises(HTTPException) as error:
        await patch_product(
            product.id,
            ProductPatch(name="Changed elsewhere", expected_updated_at=stale_timestamp),
            request(),
            FakeSession([FakeResult(product), FakeResult(rows=[category]), FakeResult(product)]),
            make_user(role="admin"),
        )

    assert error.value.status_code == 409
    assert error.value.detail == "PRODUCT_EDIT_CONFLICT"
    assert product.name == "Ceylon Tea"


@pytest.mark.asyncio
async def test_product_patch_rejects_stock_below_reserved_units_before_mutation():
    product = make_product()
    product.updated_at = datetime(2026, 8, 14, tzinfo=timezone.utc)
    category = ProductCategory(id=1, name="Beverages", active=True)

    with pytest.raises(HTTPException) as error:
        await patch_product(
            product.id,
            ProductPatch(stock=1, expected_updated_at=product.updated_at),
            request(),
            FakeSession([FakeResult(product), FakeResult(rows=[category]), FakeResult(product)]),
            make_user(role="admin"),
        )

    assert error.value.status_code == 409
    assert error.value.detail["code"] == "USE_INVENTORY_ADJUSTMENT"
    assert product.stock == 10


@pytest.mark.asyncio
async def test_product_replace_locks_and_rejects_stock_below_reserved_units():
    product = make_product()
    category = ProductCategory(id=1, name="Beverages", active=True)

    with pytest.raises(HTTPException) as error:
        await replace_product(
            product.id,
            ProductReplace(
                expected_updated_at=product.updated_at,
                sku=product.sku,
                name=product.name,
                category=product.category,
                price=product.price,
                stock=1,
            ),
            request(),
            FakeSession([FakeResult(product), FakeResult(rows=[category]), FakeResult(product)]),
            make_user(role="admin"),
        )

    assert error.value.status_code == 409
    assert error.value.detail["code"] == "USE_INVENTORY_ADJUSTMENT"
    assert product.stock == 10


@pytest.mark.asyncio
async def test_bulk_upsert_rejects_stock_below_reserved_before_any_row_changes():
    existing = make_product("EXISTING")
    active_category = ProductCategory(id=1, name="Beverages", sort_order=1, active=True)
    row = product_body("EXISTING").model_copy(update={"stock": 1})

    with pytest.raises(HTTPException) as error:
        await bulk_upsert(
            BulkProductsRequest(products=[row]),
            request(),
            FakeSession(
                [
                    FakeResult(rows=[existing]),
                    FakeResult(rows=[active_category]),
                    FakeResult(rows=[existing]),
                ]
            ),
            make_user(role="admin"),
        )

    assert error.value.status_code == 409
    assert error.value.detail["code"] == "USE_INVENTORY_ADJUSTMENT"
    assert existing.name == "Ceylon Tea"


@pytest.mark.asyncio
async def test_bulk_selling_basis_change_requires_matching_row_version_before_mutation():
    existing = make_product("EXISTING")
    existing.price_unit = "each"
    existing.pieces_per_unit = 1
    active_category = ProductCategory(id=1, name="Beverages", sort_order=1, active=True)
    row = {
        **product_body("EXISTING").model_dump(exclude_unset=True),
        "price_unit": "box",
        "pieces_per_unit": 36,
    }

    with pytest.raises(HTTPException) as error:
        await bulk_upsert(
            BulkProductsRequest(products=[row]),
            request(),
            FakeSession(
                [
                    FakeResult(rows=[existing]),
                    FakeResult(rows=[active_category]),
                    FakeResult(rows=[existing]),
                ]
            ),
            make_user(role="admin"),
        )

    assert error.value.status_code == 428
    assert error.value.detail == "EXPECTED_UPDATED_AT_REQUIRED"
    assert (existing.price_unit, existing.pieces_per_unit, existing.name) == (
        "each",
        1,
        "Ceylon Tea",
    )


@pytest.mark.asyncio
async def test_sku_availability_trims_input_and_reports_existing_records():
    admin = make_user(role="admin")
    assert await sku_availability(" NEW-SKU ", FakeSession([FakeResult(None)]), admin) == {
        "available": True
    }
    assert await sku_availability("EXISTING", FakeSession([FakeResult(1)]), admin) == {
        "available": False
    }
    with pytest.raises(HTTPException, match="SKU_REQUIRED"):
        await sku_availability("   ", FakeSession([]), admin)


@pytest.mark.asyncio
async def test_product_patch_rejects_an_empty_mutation():
    with pytest.raises(HTTPException, match="No fields provided"):
        await patch_product(
            1,
            ProductPatch(expected_updated_at=datetime(2026, 8, 14, tzinfo=timezone.utc)),
            request(),
            FakeSession([FakeResult(make_product())]),
            make_user(role="admin"),
        )


@pytest.mark.asyncio
async def test_product_archive_and_restore_require_a_ready_product(monkeypatch):
    async def no_op(*_args, **_kwargs):
        return None

    monkeypatch.setattr(products, "record_audit_event", no_op)
    admin = make_user(role="admin")
    product = make_product()
    archived = await update_product_status(
        1,
        products.ProductStatusUpdate(active=False, reason="Discontinued"),
        request(),
        FakeSession(
            [
                FakeResult(product),
                FakeResult(rows=[ProductCategory(id=1, name="Beverages", active=True)]),
                FakeResult(product),
            ],
            users=[admin],
        ),
        admin,
    )
    assert archived["product"]["active"] is False

    active_category = ProductCategory(id=1, name="Beverages", sort_order=1, active=True)
    optional_pack_product = make_product()
    optional_pack_product.pack = ""
    optional_pack_product.active = False
    restored = await update_product_status(
        1,
        products.ProductStatusUpdate(active=True),
        request(),
        FakeSession(
            [
                FakeResult(optional_pack_product),
                FakeResult(rows=[active_category]),
                FakeResult(optional_pack_product),
            ],
            users=[admin],
        ),
        admin,
    )
    assert restored["product"]["active"] is True

    inactive_additional_category = ProductCategory(
        id=2, name="Archived offers", sort_order=2, active=False
    )
    inactive_product_with_archived_assignment = make_product()
    inactive_product_with_archived_assignment.active = False
    inactive_product_with_archived_assignment.additional_category_links = [
        ProductAdditionalCategory(
            product_id=inactive_product_with_archived_assignment.id,
            category_id=inactive_additional_category.id,
            category=inactive_additional_category,
        )
    ]
    with pytest.raises(HTTPException, match="CATEGORY_INACTIVE"):
        await update_product_status(
            1,
            products.ProductStatusUpdate(active=True),
            request(),
            FakeSession(
                [
                    FakeResult(inactive_product_with_archived_assignment),
                    FakeResult(rows=[active_category, inactive_additional_category]),
                    FakeResult(inactive_product_with_archived_assignment),
                ],
                users=[admin],
            ),
            admin,
        )

    product.price = Decimal("0")
    with pytest.raises(HTTPException, match="PRODUCT_NOT_READY_FOR_RESTORE"):
        await update_product_status(
            1,
            products.ProductStatusUpdate(active=True),
            request(),
            FakeSession(
                [FakeResult(product), FakeResult(rows=[active_category]), FakeResult(product)],
                users=[admin],
            ),
            admin,
        )


@pytest.mark.asyncio
async def test_full_replace_persists_localized_and_commercial_fields_without_restoring(monkeypatch):
    actor = make_user(role="admin")
    product = make_product()
    product.active = False
    product.low_stock_threshold = 4
    created_at = datetime(2026, 1, 1, tzinfo=timezone.utc)
    product.created_at = created_at
    category = ProductCategory(id=1, name="Beverages", active=False)
    events = []

    async def audit(_db, **event):
        events.append(event)

    async def sync(_db, current, urls, **_kwargs):
        assert urls == []
        current.images = []

    monkeypatch.setattr(products, "record_audit_event", audit)
    monkeypatch.setattr(products, "sync_product_images", sync)
    result = await replace_product(
        product.id,
        ProductReplace(
            sku=product.sku,
            name="Replacement",
            description="Real content",
            category="Beverages",
            pack="case",
            price="19.99",
            old_price="20.00",
            stock=product.stock,
            minimum_order=2,
            order_increment=2,
            max_quantity=8,
            featured_rank=7,
            badge="Wholesale",
            localized={"ta": {"name": "தேநீர்"}},
            expected_updated_at=product.updated_at,
        ),
        request(),
        FakeSession(
            [FakeResult(product), FakeResult(rows=[category]), FakeResult(product)], users=[actor]
        ),
        actor,
    )
    assert result["product"]["localized"] == {"ta": {"name": "தேநீர்"}}
    assert (
        product.price,
        product.old_price,
        product.minimum_order,
        product.order_increment,
        product.max_quantity,
        product.featured_rank,
    ) == (Decimal("19.99"), Decimal("20.00"), 2, 2, 8, 7)
    assert product.active is False and product.reserved_stock == 2
    assert product.created_at == created_at and product.low_stock_threshold == 4
    assert events[0]["previous"]["name"] == "Ceylon Tea"
    assert events[0]["new"]["name"] == "Replacement"
    assert result["product"]["discountPercent"] == 1


@pytest.fixture(autouse=True)
def inventory_creation_unit_boundary(catalog_inventory_boundary):
    return catalog_inventory_boundary


@pytest.mark.asyncio
async def test_product_image_reprocess_returns_conflict_for_uncertain_dispatch(monkeypatch):
    product = SimpleNamespace(
        id=7,
        active=True,
        images=[SimpleNamespace(id=11, enhancement=None)],
    )
    monkeypatch.setattr(products, "_get_product_or_404", AsyncMock(return_value=product))
    monkeypatch.setattr(
        products,
        "enqueue_product_images",
        AsyncMock(side_effect=products.ImageEnhancementError("IMAGE_DISPATCH_UNCERTAIN")),
    )
    audit = AsyncMock()
    monkeypatch.setattr(products, "record_audit_event", audit)

    with pytest.raises(HTTPException) as error:
        await products.queue_image_enhancements(
            7,
            ImageEnhancementRequest(image_ids=[11], force=True),
            request(),
            object(),
            make_user(role="admin"),
        )

    assert error.value.status_code == 409
    assert error.value.detail == "IMAGE_DISPATCH_UNCERTAIN"
    audit.assert_not_awaited()


@pytest.mark.asyncio
async def test_product_image_reprocess_preserves_other_image_enhancement_errors(monkeypatch):
    product = SimpleNamespace(
        id=7,
        active=True,
        images=[SimpleNamespace(id=11, enhancement=None)],
    )
    failure = products.ImageEnhancementError("IMAGE_PROVIDER_UNAVAILABLE")
    monkeypatch.setattr(products, "_get_product_or_404", AsyncMock(return_value=product))
    monkeypatch.setattr(products, "enqueue_product_images", AsyncMock(side_effect=failure))

    with pytest.raises(products.ImageEnhancementError) as error:
        await products.queue_image_enhancements(
            7,
            ImageEnhancementRequest(image_ids=[11], force=True),
            request(),
            object(),
            make_user(role="admin"),
        )

    assert error.value is failure

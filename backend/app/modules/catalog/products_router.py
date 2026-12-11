"""Product catalog and admin product management (spec §7.1, §13).

- Public (session-scoped) paginated catalog: GET /api/catalog, GET /api/catalog/{product_id}
- Admin CRUD with explicit method semantics: POST create, PATCH partial, PUT replace
- Bulk upsert with validate-before-execute semantics and per-row errors (§13.5)

Legacy `/api/v1/admin/catalog` endpoints remain in
backend/app/modules/catalog/router.py for frontend compatibility until the UI
migrates.
"""

from __future__ import annotations

from collections.abc import Sequence
from collections.abc import Set as AbstractSet
from datetime import datetime, timezone
from decimal import Decimal
from typing import Annotated, Any, ClassVar, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import (
    BaseModel,
    BeforeValidator,
    Field,
    StrictInt,
    StrictStr,
    field_validator,
    model_validator,
)
from sqlalchemy import String, cast, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.modules.catalog.access import authorize_product_changes, refresh_product_writer
from app.modules.catalog.admin_schemas import (
    AdminBulkResponse,
    AdminCategoryCreatedResponse,
    AdminCategoryResponse,
    AdminProductDetailResponse,
    AdminProductListResponse,
    AdminProductMutationResponse,
    CatalogMutationOk,
)
from app.modules.catalog.customer_pricing import (
    ContextPriceSnapshot,
    bump_pricing_revision,
    context_price_expression,
    load_catalog_prices,
    load_pricing_context,
    lock_pricing_context,
    product_pricing_state,
)
from app.modules.catalog.export import catalog_csv, catalog_products
from app.modules.catalog.image_enhancement import (
    ImageEnhancementError,
    enhancement_status,
    enqueue_product_images,
    review_product_images,
)
from app.modules.catalog.models import (
    Product,
    ProductAdditionalCategory,
    ProductCategory,
    ProductImage,
    ProductImageEnhancement,
)
from app.modules.catalog.pricing import (
    legacy_or_active_offer_expression,
    resolve_product_price,
)
from app.modules.catalog.service import (
    best_seller_ids,
    category_for_write,
    discount_percent,
    is_new_product,
    list_catalog_products,
    lock_gallery_objects,
    lock_product_categories,
    next_catalog_offer_boundary,
    normalized_image_urls,
    product_category_condition,
    require_active_category,
    sync_additional_categories,
    sync_product_images,
    validate_additional_categories,
)
from app.modules.catalog.sku import SKU_GENERATION_ATTEMPTS, SKU_MAX_LENGTH, generate_unique_sku
from app.modules.catalog.transactions import get_catalog_db, record_catalog_completion
from app.modules.catalog.uploads import claim_uploads, inspect_uploads
from app.modules.catalog.validation import (
    LEGACY_PIECES_PER_UNIT,
    PG_INTEGER_MAX,
    CatalogInput,
    PriceUnit,
    annotate_bulk_offer_errors,
    field_error,
    guard_inventory_unit_change,
    is_sku_collision,
    normalize_optional_sku_input,
    normalize_selling_unit_input,
    omittable_non_null_schema,
    require_edit_precondition,
    selling_unit_changed,
    validate_new_selling_unit,
    validate_projected_product,
    validate_selling_unit_values,
)
from app.platform.auth.access import require_active_user, require_catalog_manager
from app.platform.auth.buyer_commerce_authority import BuyerCommerceAuthority
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.policy import require_permissions
from app.platform.database.database import get_db
from app.platform.database.pagination import page_params
from app.platform.database.search import LIKE_ESCAPE, SEARCH_MAX_LENGTH, contains_pattern
from app.platform.inventory_hooks import (
    initialize_inventory_product,
    prepare_inventory_products,
    validate_selling_unit_correction,
)
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import get_runtime_value, get_runtime_values

from .hierarchy import (
    effective_category_condition,
    fence_categories,
    project_categories,
    validate_parent,
)

catalog_router = APIRouter(prefix="/api/v1/catalog", tags=["catalog"])
admin_products_router = APIRouter(prefix="/api/v1/admin/products", tags=["admin-products"])
admin_product_bulk_router = APIRouter(prefix="/api/v1/admin/products", tags=["admin-products"])
admin_categories_router = APIRouter(prefix="/api/v1/admin/categories", tags=["admin-categories"])

SORTABLE_FIELDS = {"price", "name", "created_at", "featured_rank"}


class ResponsiveImageSource(BaseModel):
    url: str
    width: int = Field(ge=1)
    type: Literal["image/webp", "image/avif"]


class CatalogPageResponse(BaseModel):
    class CatalogProduct(BaseModel):
        id: int
        sku: str
        name: str
        description: str = ""
        localized: dict[str, dict[str, str]] | None = None
        category: str
        categoryLocalized: dict[str, str] | None = None
        pack: str
        priceUnit: PriceUnit = "each"
        piecesPerUnit: int = 1
        customUnitLabel: str | None = None
        price: Decimal
        pricedForQuantity: int = 1
        quantityPricingAvailable: bool = False
        oldPrice: Decimal | None = None
        asOfUtc: datetime | None = None
        nextOfferBoundaryAt: datetime | None = None
        offerEndsAt: datetime | None = None
        stock: int | None = None
        inStock: bool = True
        availability: str = "in_stock"
        showStockToBuyers: bool = False
        inventoryEnabled: bool = False
        image: str | None = None
        images: list[str] = Field(default_factory=list)
        imageSources: list[ResponsiveImageSource] = Field(default_factory=list)
        badge: str | None = None
        merchandisingBadge: Literal["best_seller", "new"] | None = None
        discountPercent: int | None = None
        min: int = 1
        increment: int = 1
        maxQuantity: int | None = None

    asOfUtc: datetime | None = None
    nextOfferBoundaryAt: datetime | None = None
    products: list[CatalogProduct]
    items: list[CatalogProduct]
    nextCursor: str | None = None
    limit: int
    totalCount: int | None = None
    hasMore: bool
    facets: dict[str, Any] | None = None


def _product_row(
    product: Product,
    category_localized: dict[str, dict[str, str]] | None = None,
    *,
    enable_inventory: bool = False,
    merchandising_badge: str | None = None,
    as_of: datetime | None = None,
    pricing_snapshot: ContextPriceSnapshot | None = None,
    quantity_pricing_available: bool = False,
) -> dict[str, Any]:
    as_of = as_of or datetime.now(timezone.utc)
    pricing = (
        pricing_snapshot if pricing_snapshot is not None else resolve_product_price(product, as_of)
    )
    show_stock = bool(getattr(product, "show_stock_to_buyers", False))
    primary_image = product.images[0] if product.images else None
    primary_source = (
        product.preferred_image_urls[0] if product.preferred_image_urls else product.image_url
    )
    is_in_stock = (product.available_stock > 0) if enable_inventory else True
    row: dict[str, Any] = {
        "id": product.id,
        "sku": product.sku,
        "name": product.name,
        "description": product.description or "",
        "localized": product.localized,
        "category": product.category,
        "categoryLocalized": (category_localized or {}).get(product.category),
        "pack": product.pack,
        "priceUnit": getattr(product, "price_unit", None) or "each",
        "piecesPerUnit": getattr(product, "pieces_per_unit", 1) or 1,
        "customUnitLabel": getattr(product, "custom_unit_label", None),
        "asOfUtc": as_of,
        "nextOfferBoundaryAt": pricing.next_offer_boundary_at,
        "offerEndsAt": product.offer_ends_at if pricing.is_scheduled_offer_active else None,
        "price": pricing.effective_price,
        "pricedForQuantity": product.minimum_order,
        "quantityPricingAvailable": quantity_pricing_available,
        "oldPrice": pricing.comparison_price,
        "image": product.preferred_image_urls[0]
        if product.preferred_image_urls
        else product.image_url,
        "images": product.preferred_image_urls,
        "imageSources": (
            primary_image.responsive_sources
            if primary_image is not None and primary_image.responsive_source_url == primary_source
            else []
        ),
        "badge": product.badge,
        "merchandisingBadge": merchandising_badge,
        "discountPercent": discount_percent(pricing.comparison_price, pricing.effective_price),
        "min": product.minimum_order,
        "increment": product.order_increment,
        "maxQuantity": product.max_quantity,
        "showStockToBuyers": show_stock,
        "inventoryEnabled": enable_inventory,
        "inStock": is_in_stock,
        "availability": "in_stock" if is_in_stock else "out_of_stock",
    }
    # Exact stock is only disclosed to buyers when the product opts in via
    # show_stock_to_buyers; otherwise buyers get safe availability only.
    if show_stock:
        row["stock"] = product.available_stock if enable_inventory else product.stock
    else:
        row["stock"] = None
    return row


@catalog_router.get("", deprecated=True, summary="Offset catalog listing (compatibility)")
async def list_catalog(
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _user: Annotated[AuthenticatedUser, Depends(require_active_user)],
    page: int = 1,
    limit: Annotated[int, Query(ge=1, le=10)] = 10,
    search: Annotated[str | None, Query(max_length=SEARCH_MAX_LENGTH)] = None,
    category: str | None = None,
    on_offer: bool | None = None,
    in_stock: bool | None = None,
    sort: str = "featured_rank",
) -> dict[str, Any]:
    pricing_context = await load_pricing_context(db, _user)
    as_of = datetime.now(timezone.utc)
    runtime_values = await get_runtime_values(db)
    enable_inventory = bool(runtime_values.get("enable_inventory", False))
    offset, limit = page_params(page, limit)
    active_category = (
        select(ProductCategory.id)
        .where(
            ProductCategory.name == Product.category,
            effective_category_condition(),
        )
        .exists()
    )
    query = (
        select(Product)
        .options(selectinload(Product.images).selectinload(ProductImage.enhancement))
        .where(Product.active.is_(True), active_category)
    )
    count_query = (
        select(func.count()).select_from(Product).where(Product.active.is_(True), active_category)
    )

    conditions = []
    if search:
        pattern = contains_pattern(search.strip())
        category_search = (
            select(ProductCategory.id)
            .where(
                ProductCategory.name == Product.category,
                or_(
                    ProductCategory.name.ilike(pattern, escape=LIKE_ESCAPE),
                    cast(ProductCategory.localized, String).ilike(pattern, escape=LIKE_ESCAPE),
                ),
            )
            .exists()
        )
        conditions.append(
            or_(
                Product.name.ilike(pattern, escape=LIKE_ESCAPE),
                Product.sku.ilike(pattern, escape=LIKE_ESCAPE),
                cast(Product.localized, String).ilike(pattern, escape=LIKE_ESCAPE),
                category_search,
            )
        )
        additional_category_search = (
            select(ProductAdditionalCategory.product_id)
            .join(ProductCategory, ProductCategory.id == ProductAdditionalCategory.category_id)
            .where(
                ProductAdditionalCategory.product_id == Product.id,
                effective_category_condition(),
                or_(
                    ProductCategory.name.ilike(pattern, escape=LIKE_ESCAPE),
                    cast(ProductCategory.localized, String).ilike(pattern, escape=LIKE_ESCAPE),
                ),
            )
            .exists()
        )
        conditions[-1] = or_(conditions[-1], additional_category_search)
    if category:
        conditions.append(product_category_condition(category))
    if on_offer is True:
        conditions.append(legacy_or_active_offer_expression(Product, as_of))
    if in_stock is True and enable_inventory:
        conditions.append(Product.stock - Product.reserved_stock - Product.non_sellable_stock > 0)
    if conditions:
        query = query.where(*conditions)
        count_query = count_query.where(*conditions)

    descending = sort.startswith("-")
    sort_field = sort.lstrip("-")
    if sort_field not in SORTABLE_FIELDS:
        raise HTTPException(status_code=422, detail=f"Unsupported sort field '{sort_field}'")
    sort_column = (
        context_price_expression(
            Product, context=pricing_context, as_of=as_of, quantity=Product.minimum_order
        )
        if sort_field == "price"
        else getattr(Product, sort_field)
    )
    query = query.order_by(
        sort_column.desc() if descending else sort_column.asc(),
        Product.id.desc() if descending else Product.id.asc(),
    )

    total = (await db.execute(count_query)).scalar_one()
    result = await db.execute(query.offset(offset).limit(limit))
    records = result.scalars().all()
    category_localized: dict[str, dict[str, str]] = {}
    if records:
        category_records = (
            await db.execute(
                select(ProductCategory.name, ProductCategory.localized).where(
                    effective_category_condition()
                )
            )
        ).all()
        category_localized = {name: localized for name, localized in category_records if localized}
    best_sellers = await best_seller_ids(db) if records else set()
    prices = await load_catalog_prices(db, pricing_context, records, as_of=as_of)
    items = [
        _product_row(
            product,
            category_localized,
            as_of=as_of,
            pricing_snapshot=prices[product.id][0],
            quantity_pricing_available=prices[product.id][1],
            enable_inventory=enable_inventory,
            merchandising_badge=(
                "best_seller"
                if product.id in best_sellers
                else "new"
                if is_new_product(product.created_at)
                else None
            ),
        )
        for product in records
    ]
    has_more = page * limit < total
    return {
        "products": items,
        "items": items,
        "page": page,
        "limit": limit,
        "totalCount": total,
        "nextPage": page + 1 if has_more else None,
    }


@catalog_router.get("/v2", summary="Canonical cursor catalog listing")
async def list_catalog_v2(
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _user: Annotated[AuthenticatedUser, Depends(require_active_user)],
    cursor: Annotated[str | None, Query(max_length=4096)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 24,
    search: Annotated[str | None, Query(max_length=SEARCH_MAX_LENGTH)] = None,
    category: str | None = None,
    on_offer: bool | None = None,
    in_stock: bool | None = None,
    sort: str = "featured_rank",
    include_facets: bool | None = None,
) -> CatalogPageResponse:
    return await read_catalog_page(
        db,
        _user,
        cursor=cursor,
        limit=limit,
        search=search,
        category=category,
        on_offer=on_offer,
        in_stock=in_stock,
        sort=sort,
        include_facets=include_facets,
    )


async def read_catalog_page(
    db: AsyncSession,
    _user: AuthenticatedUser,
    *,
    cursor: str | None = None,
    limit: int = 24,
    search: str | None = None,
    category: str | None = None,
    on_offer: bool | None = None,
    in_stock: bool | None = None,
    sort: str = "featured_rank",
    include_facets: bool | None = None,
    authority: BuyerCommerceAuthority | None = None,
) -> CatalogPageResponse:
    pricing_context = (
        await load_pricing_context(db, _user)
        if authority is None
        else await load_pricing_context(db, _user, authority=authority)
    )
    as_of = datetime.now(timezone.utc)
    boundary = await next_catalog_offer_boundary(db, as_of)
    enable_inventory = bool(
        await get_runtime_value(db, "enable_inventory", settings.enable_inventory)
    )
    items, next_cursor, total_count, metadata = await list_catalog_products(
        db=db,
        pricing_context=pricing_context,
        as_of=as_of,
        next_boundary=boundary,
        search=search,
        category=category,
        on_offer=on_offer,
        in_stock=in_stock,
        sort=sort,
        cursor=cursor,
        limit=limit,
        enable_inventory=enable_inventory,
        include_facets=(cursor is None) if include_facets is None else include_facets,
    )
    typed_items = [CatalogPageResponse.CatalogProduct.model_validate(item) for item in items]
    return CatalogPageResponse(
        asOfUtc=as_of,
        nextOfferBoundaryAt=boundary,
        products=typed_items,
        items=typed_items,
        nextCursor=next_cursor,
        limit=limit,
        totalCount=total_count,
        hasMore=next_cursor is not None,
        facets=metadata,
    )


@catalog_router.get("/categories", response_model=list[AdminCategoryResponse])
async def list_catalog_categories(
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _user: Annotated[AuthenticatedUser, Depends(require_active_user)],
) -> list[dict[str, Any]]:
    categories = (await db.execute(select(ProductCategory))).scalars().all()
    return [row for row in project_categories(categories) if row["effectiveActive"]]


def _normalize_supplied_sku(value: Any) -> str | None:
    """Trim an explicit SKU; blank input means "generate one server-side"."""
    if value is None:
        return None
    if isinstance(value, str):
        trimmed = value.strip()
        return trimmed or None
    return value


def _explicit_sku(raw_sku: Any, row: int | None = None) -> str | None:
    """Return the trimmed explicit SKU, or ``None`` when one must be generated."""
    supplied = _normalize_supplied_sku(raw_sku)
    if supplied is not None and len(supplied) > SKU_MAX_LENGTH:
        raise field_error("sku", "SKU_TOO_LONG", "SKU must not exceed 60 characters", row=row)
    return supplied


def _sku_allocation_conflict(row: int | None) -> HTTPException:
    return field_error(
        "sku", "SKU_ALREADY_EXISTS", "Unable to allocate a SKU; retry", status=409, row=row
    )


async def _resolve_product_sku(
    db: AsyncSession,
    raw_sku: Any,
    category: str,
    row: int | None = None,
    *,
    exclude: AbstractSet[str] = frozenset(),
) -> str:
    """Return the explicit SKU, or a generated one that is unique and not excluded.

    ``category`` must be the resolved ``ProductCategory.name``, never raw input.
    Exhausting the generator is a 409 ``SKU_ALREADY_EXISTS``, like an exhausted
    insert retry.
    """
    supplied = _explicit_sku(raw_sku, row=row)
    if supplied is not None:
        return supplied
    resolved_category = category.strip() if isinstance(category, str) else ""
    try:
        return await generate_unique_sku(db, resolved_category or None, exclude=exclude)
    except RuntimeError as error:
        raise _sku_allocation_conflict(row) from error


async def _insert_generated_product(
    db: AsyncSession,
    product: Product,
    *,
    request_id: str | None,
    row: int | None = None,
    reserved_skus: AbstractSet[str] = frozenset(),
    actor_user_id: int | None = None,
) -> str:
    """Insert a new product whose SKU was generated; return the SKU that was stored.

    Each attempt is its own SAVEPOINT, so a SKU collision rolls back only that
    INSERT. Category, upload and gallery row locks taken earlier in the request
    stay held, and no previously loaded ORM state is expired. ``product`` must
    not be in the session yet: it is added inside the savepoint, because
    ``begin_nested`` flushes pending objects before the SAVEPOINT exists. A
    collision regenerates the SKU (never one in ``reserved_skus`` or already
    rejected) up to ``SKU_GENERATION_ATTEMPTS`` total attempts, then raises a
    409 ``SKU_ALREADY_EXISTS`` keyed by ``row``.
    """
    # Read before the first attempt and never from ORM state after a rollback.
    sku = product.sku
    category_name = product.category
    rejected: set[str] = set()
    attempt = 1
    while True:
        try:
            async with db.begin_nested():
                db.add(product)
                await db.flush()
        except IntegrityError as error:
            if not is_sku_collision(error):
                raise
            rejected.add(sku)
            if attempt >= SKU_GENERATION_ATTEMPTS:
                log_event(
                    action="product.create.failed",
                    status=409,
                    level="WARN",
                    status_code=409,
                    message="Generated SKU attempts exhausted",
                    component="products",
                    actor_user_id=actor_user_id,
                    sku=sku,
                    category=category_name,
                    row=row,
                    attempts=attempt,
                    request_id=request_id,
                    error_type=type(error.orig).__name__,
                    outcome="failure",
                )
                raise _sku_allocation_conflict(row) from error
            log_event(
                action="product.create.sku_collision",
                status=409,
                level="WARN",
                status_code=409,
                message="Generated SKU collided; retrying with a fresh SKU",
                component="products",
                actor_user_id=actor_user_id,
                sku=sku,
                category=category_name,
                row=row,
                attempt=attempt,
                request_id=request_id,
                error_type=type(error.orig).__name__,
                outcome="retry",
            )
            attempt += 1
            sku = await _resolve_product_sku(
                db, None, category_name, row=row, exclude=frozenset({*reserved_skus, *rejected})
            )
            product.sku = sku
            continue
        return sku


async def _insert_new_product(
    db: AsyncSession,
    product: Product,
    *,
    sku_generated: bool,
    request_id: str | None,
    actor_user_id: int | None,
) -> str:
    """Single-product insert shared by the canonical and legacy create routes.

    A generated SKU retries through ``_insert_generated_product``. An explicit
    SKU gets exactly one attempt and a collision is 409 ``SKU_ALREADY_EXISTS``.
    """
    if sku_generated:
        sku = await _insert_generated_product(
            db, product, request_id=request_id, actor_user_id=actor_user_id
        )
        if actor_user_id is None:
            raise HTTPException(403, detail={"code": "INSUFFICIENT_PERMISSION"})
        await initialize_inventory_product(
            db, product.id, actor_id=actor_user_id, request_id=request_id
        )
        await db.refresh(product, attribute_names=["additional_category_links"])
        return sku
    sku = product.sku
    db.add(product)
    try:
        await db.flush()
    except IntegrityError as error:
        await db.rollback()
        if not is_sku_collision(error):
            raise
        log_event(
            action="product.create.failed",
            status=409,
            level="WARN",
            status_code=409,
            message="Product creation failed due to race condition",
            component="products",
            actor_user_id=actor_user_id,
            sku=sku,
            request_id=request_id,
            error_type=type(error.orig).__name__,
            outcome="failure",
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS"
        ) from error
    if actor_user_id is None:
        raise HTTPException(403, detail={"code": "INSUFFICIENT_PERMISSION"})
    await initialize_inventory_product(
        db, product.id, actor_id=actor_user_id, request_id=request_id
    )
    await db.refresh(product, attribute_names=["additional_category_links"])
    return sku


class CategoryCreate(BaseModel):
    parent_id: int | None = Field(default=None, alias="parentId", ge=1)
    name: str = Field(min_length=1, max_length=100)
    sort_order: int = Field(default=100, ge=0, le=10000)
    localized: dict[str, str] | None = None

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class CategoryPatch(BaseModel):
    parent_id: int | None = Field(default=None, alias="parentId", ge=1)

    @field_validator("name", "sort_order", "active", mode="before", check_fields=False)
    @classmethod
    def reject_required_null(cls, value):
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    name: str | None = Field(default=None, min_length=1, max_length=100)
    sort_order: int | None = Field(default=None, ge=0, le=10000)
    active: bool | None = None
    localized: dict[str, str] | None = None

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


@admin_categories_router.get("", response_model=list[AdminCategoryResponse])
async def list_admin_categories(
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> list[dict[str, Any]]:
    categories = (await db.execute(select(ProductCategory))).scalars().all()
    return project_categories(categories)


def _is_category_name_conflict(error: IntegrityError) -> bool:
    cause = getattr(error.orig, "__cause__", None) or error.orig
    return getattr(cause, "constraint_name", None) in {
        "uq_product_categories_name_lower",
        "uq_product_categories_name",
        "product_categories_name_key",
    }


@admin_categories_router.post(
    "", status_code=status.HTTP_201_CREATED, response_model=AdminCategoryCreatedResponse
)
async def create_category(
    body: CategoryCreate,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    await fence_categories(db, mutation=True)
    hierarchy = (
        (await db.execute(select(ProductCategory).order_by(ProductCategory.id))).scalars().all()
        if body.parent_id is not None
        else []
    )
    validate_parent(hierarchy, None, body.parent_id)
    name = body.name.strip()
    existing = (
        await db.execute(
            select(ProductCategory).where(func.lower(ProductCategory.name) == name.lower())
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="CATEGORY_ALREADY_EXISTS")
    category = ProductCategory(
        name=name,
        localized=body.localized,
        sort_order=body.sort_order,
        active=True,
        parent_id=body.parent_id,
    )
    db.add(category)
    try:
        await db.flush()
    except IntegrityError as error:
        await db.rollback()
        if _is_category_name_conflict(error):
            raise HTTPException(status_code=409, detail="CATEGORY_ALREADY_EXISTS") from error
        raise
    db.info["catalog_invalidate_caches"] = True
    return {
        "ok": True,
        "category": next(
            row for row in project_categories([*hierarchy, category]) if row["id"] == category.id
        ),
    }


@admin_categories_router.patch("/{category_id}", response_model=CatalogMutationOk)
async def patch_category(
    category_id: int,
    body: CategoryPatch,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    await fence_categories(db, mutation=True)
    hierarchy = (
        (await db.execute(select(ProductCategory).order_by(ProductCategory.id).with_for_update()))
        .scalars()
        .all()
    )
    category = next((item for item in hierarchy if item.id == category_id), None)
    if category is None:
        raise HTTPException(status_code=404, detail="Category not found")
    updates = body.model_dump(exclude_unset=True)
    if "parent_id" in updates and updates["parent_id"] != category.parent_id:
        validate_parent(hierarchy, category.id, updates["parent_id"])
        category.parent_id = updates["parent_id"]
    if updates.get("active") is True and category.parent_id is not None:
        validate_parent(hierarchy, None, category.parent_id)
    if "name" in updates:
        old_name = category.name
        new_name = updates["name"].strip()
        conflict = (
            await db.execute(
                select(ProductCategory).where(
                    func.lower(ProductCategory.name) == new_name.lower(),
                    ProductCategory.id != category_id,
                )
            )
        ).scalar_one_or_none()
        if conflict is not None:
            raise HTTPException(status_code=409, detail="CATEGORY_ALREADY_EXISTS")
        category.name = new_name
        try:
            await db.flush()
        except IntegrityError as error:
            await db.rollback()
            if _is_category_name_conflict(error):
                raise HTTPException(status_code=409, detail="CATEGORY_ALREADY_EXISTS") from error
            raise
        await db.execute(
            update(Product).where(Product.category == old_name).values(category=new_name)
        )
    if "sort_order" in updates:
        category.sort_order = updates["sort_order"]
    if "active" in updates:
        if category.active and updates["active"] is False:
            active_product = (
                await db.execute(
                    select(Product.id)
                    .where(
                        product_category_condition(category.name, include_inactive=True),
                        Product.active.is_(True),
                    )
                    .limit(1)
                )
            ).scalar_one_or_none()
            if active_product is not None:
                raise HTTPException(status_code=409, detail="CATEGORY_HAS_ACTIVE_PRODUCTS")
        category.active = updates["active"]
    if "localized" in updates:
        category.localized = updates["localized"]
    db.info["catalog_invalidate_caches"] = True
    await db.flush()
    await db.flush()
    return {"ok": True}


@admin_categories_router.delete("/{category_id}", response_model=CatalogMutationOk)
async def delete_category(
    category_id: int,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, bool]:
    """Delete an unassigned leaf subcategory without cascading taxonomy changes."""
    await fence_categories(db, mutation=True)
    hierarchy = (
        (await db.execute(select(ProductCategory).order_by(ProductCategory.id).with_for_update()))
        .scalars()
        .all()
    )
    category = next((item for item in hierarchy if item.id == category_id), None)
    if category is None:
        raise HTTPException(status_code=404, detail="Category not found")
    if category.parent_id is None:
        raise HTTPException(status_code=409, detail="CATEGORY_NOT_SUBCATEGORY")
    if any(item.parent_id == category.id for item in hierarchy):
        raise HTTPException(status_code=409, detail="CATEGORY_HAS_CHILDREN")

    assigned_product = (
        await db.execute(
            select(Product.id)
            .where(product_category_condition(category.name, include_inactive=True))
            .limit(1)
        )
    ).scalar_one_or_none()
    if assigned_product is not None:
        raise HTTPException(status_code=409, detail="CATEGORY_HAS_PRODUCTS")

    await db.delete(category)
    await db.flush()
    db.info["catalog_invalidate_caches"] = True
    return {"ok": True}


@catalog_router.get("/{product_id}")
async def catalog_detail(
    product_id: int,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _user: Annotated[AuthenticatedUser, Depends(require_active_user)],
) -> dict[str, Any]:
    return await read_catalog_detail(product_id, db, _user)


async def read_catalog_detail(
    product_id: int,
    db: AsyncSession,
    _user: AuthenticatedUser,
    *,
    authority: BuyerCommerceAuthority | None = None,
) -> dict[str, Any]:
    pricing_context = (
        await load_pricing_context(db, _user)
        if authority is None
        else await load_pricing_context(db, _user, authority=authority)
    )
    as_of = datetime.now(timezone.utc)
    runtime_values = await get_runtime_values(db)
    active_category = (
        select(ProductCategory.id)
        .where(
            ProductCategory.name == Product.category,
            effective_category_condition(),
        )
        .exists()
    )
    product = (
        await db.execute(
            select(Product)
            .options(selectinload(Product.images).selectinload(ProductImage.enhancement))
            .where(Product.id == product_id, Product.active.is_(True), active_category)
        )
    ).scalar_one_or_none()
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found")
    category_records = (
        await db.execute(
            select(ProductCategory.name, ProductCategory.localized).where(
                effective_category_condition()
            )
        )
    ).all()
    category_localized = {name: localized for name, localized in category_records if localized}
    best_sellers = await best_seller_ids(db)
    pricing, available = (await load_catalog_prices(db, pricing_context, [product], as_of=as_of))[
        product.id
    ]
    return _product_row(
        product,
        category_localized,
        as_of=as_of,
        pricing_snapshot=pricing,
        quantity_pricing_available=available,
        enable_inventory=bool(runtime_values.get("enable_inventory", False)),
        merchandising_badge=(
            "best_seller"
            if product.id in best_sellers
            else "new"
            if is_new_product(product.created_at)
            else None
        ),
    )


class ProductCreate(CatalogInput):
    # Optional and never null on input: omitted or blank generates on create and
    # keeps the stored SKU on replace; explicit null is a 422.
    sku: str | None = Field(
        default=None, max_length=SKU_MAX_LENGTH, json_schema_extra=omittable_non_null_schema
    )
    name: str = Field(min_length=1, max_length=180)
    description: str = Field(default="", max_length=10000)
    category: str = Field(min_length=1, max_length=100)
    additional_category_ids: list[StrictInt] = Field(
        default_factory=list, max_length=100, json_schema_extra=omittable_non_null_schema
    )
    pack: str = Field(default="", max_length=120)
    price: Decimal = Field(gt=0, max_digits=14, decimal_places=2)
    price_unit: PriceUnit = "each"
    pieces_per_unit: StrictInt | None = Field(default=None, ge=1, le=PG_INTEGER_MAX)
    custom_unit_label: StrictStr | None = Field(default=None, max_length=40)
    old_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    offer_price: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    offer_starts_at: datetime | None = None
    offer_ends_at: datetime | None = None
    image_url: str | None = None
    image_urls: list[str] = Field(default_factory=list, max_length=12)
    staged_upload_ids: list[str] = Field(default_factory=list, max_length=12)
    badge: str | None = Field(default=None, max_length=40)
    minimum_order: int = Field(default=1, ge=1, le=PG_INTEGER_MAX)
    order_increment: int = Field(default=1, ge=1, le=PG_INTEGER_MAX)
    max_quantity: int | None = Field(default=None, ge=1, le=PG_INTEGER_MAX)
    stock: int = Field(default=0, ge=0, le=PG_INTEGER_MAX)
    featured_rank: int = Field(default=100, ge=0, le=PG_INTEGER_MAX)
    show_stock_to_buyers: bool = False
    active: bool = True
    localized: dict[str, dict[str, str]] | None = None

    @field_validator("max_quantity")
    @classmethod
    def maximum_not_below_minimum(cls, value, info):
        if value is not None and value < info.data.get("minimum_order", 1):
            raise ValueError("Maximum quantity must not be below minimum order")
        return value

    @field_validator("sku", mode="before")
    @classmethod
    def normalize_optional_sku(cls, value: Any) -> Any:
        return normalize_optional_sku_input(value)

    @field_validator("name", "description", "category", "pack", mode="before")
    @classmethod
    def trim_required_strings(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @field_validator("additional_category_ids", mode="before")
    @classmethod
    def additional_categories_must_not_be_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    @model_validator(mode="after")
    def validate_image_count(self) -> "ProductCreate":
        explicit_urls = list(
            dict.fromkeys(
                url.strip() for url in [self.image_url, *self.image_urls] if url and url.strip()
            )
        )
        if len(explicit_urls) > 12:
            raise ValueError("A product supports no more than 12 images")
        return validate_new_selling_unit(self, validate=self.pieces_per_unit is not None)

    @model_validator(mode="before")
    @classmethod
    def normalize_selling_unit_fields(cls, values: Any) -> Any:
        return normalize_selling_unit_input(values)


class ProductReplace(ProductCreate):
    preserve_omitted_selling_unit: ClassVar[bool] = True
    expected_updated_at: datetime | None = None

    @model_validator(mode="before")
    @classmethod
    def normalize_selling_unit_fields(cls, values: Any) -> Any:
        return normalize_selling_unit_input(values, clear_label_when_standard=True)


class ProductPatch(CatalogInput):
    expected_updated_at: datetime | None = None
    sku: StrictStr | None = Field(
        default=None, max_length=SKU_MAX_LENGTH, json_schema_extra=omittable_non_null_schema
    )
    name: str | None = Field(default=None, min_length=1, max_length=180)
    description: str | None = Field(default=None, max_length=10000)
    category: str | None = Field(default=None, min_length=1, max_length=100)
    additional_category_ids: list[StrictInt] | None = Field(
        default=None, max_length=100, json_schema_extra=omittable_non_null_schema
    )
    pack: str | None = Field(default=None, max_length=120)
    price: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    price_unit: PriceUnit | None = Field(default=None, json_schema_extra=omittable_non_null_schema)
    pieces_per_unit: StrictInt | None = Field(default=None, ge=1, le=PG_INTEGER_MAX)
    custom_unit_label: StrictStr | None = Field(default=None, max_length=40)
    old_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    offer_price: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    offer_starts_at: datetime | None = None
    offer_ends_at: datetime | None = None
    image_url: str | None = None
    image_urls: list[str] | None = Field(default=None, max_length=12)
    staged_upload_ids: list[str] = Field(default_factory=list, max_length=12)
    badge: str | None = Field(default=None, max_length=40)
    minimum_order: int | None = Field(default=None, ge=1, le=PG_INTEGER_MAX)
    order_increment: int | None = Field(default=None, ge=1, le=PG_INTEGER_MAX)
    max_quantity: int | None = Field(default=None, ge=1, le=PG_INTEGER_MAX)
    stock: int | None = Field(default=None, ge=0, le=PG_INTEGER_MAX)
    low_stock_threshold: StrictInt | None = Field(default=None, ge=0, le=PG_INTEGER_MAX)
    featured_rank: int | None = Field(default=None, ge=0, le=PG_INTEGER_MAX)
    show_stock_to_buyers: bool | None = None
    localized: dict[str, dict[str, str]] | None = None

    @model_validator(mode="before")
    @classmethod
    def normalize_selling_unit_fields(cls, values: Any) -> Any:
        return normalize_selling_unit_input(
            values, infer_legacy=True, clear_label_when_standard=True
        )

    @field_validator("name", "description", "category", "pack", mode="before")
    @classmethod
    def trim_optional_strings(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @field_validator("sku", mode="before")
    @classmethod
    def require_nonblank_sku(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("This field cannot be null")
        if isinstance(value, str):
            value = value.strip()
            if not value:
                raise ValueError("SKU cannot be blank")
        return value

    @field_validator("additional_category_ids", mode="before")
    @classmethod
    def additional_categories_must_not_be_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    @model_validator(mode="after")
    def validate_image_count(self) -> "ProductPatch":
        explicit_urls = list(
            dict.fromkeys(
                url.strip()
                for url in [self.image_url, *(self.image_urls or [])]
                if url and url.strip()
            )
        )
        if len(explicit_urls) > 12:
            raise ValueError("A product supports no more than 12 images")
        return self


class SellingUnitCorrection(CatalogInput):
    expected_updated_at: datetime | None = None
    expected_inventory_unit_version: StrictInt = Field(ge=1, le=PG_INTEGER_MAX)
    expected_stock: StrictInt = Field(ge=0, le=PG_INTEGER_MAX)
    expected_reserved_stock: StrictInt = Field(ge=0, le=PG_INTEGER_MAX)
    expected_non_sellable_stock: StrictInt = Field(ge=0, le=PG_INTEGER_MAX)
    price_unit: PriceUnit
    pieces_per_unit: StrictInt = Field(ge=1, le=PG_INTEGER_MAX)
    custom_unit_label: StrictStr | None = Field(..., max_length=40)
    price: Decimal
    old_price: Decimal | None = Field(...)
    offer_price: Decimal | None = Field(...)
    offer_starts_at: datetime | None = Field(...)
    offer_ends_at: datetime | None = Field(...)
    confirmed_metadata_only: Literal[True]
    reason: StrictStr = Field(min_length=10, max_length=500)

    @field_validator("reason", mode="before")
    @classmethod
    def trim_reason(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_selling_unit(self) -> "SellingUnitCorrection":
        validate_selling_unit_values(self.price_unit, self.pieces_per_unit, self.custom_unit_label)
        return self


class ProductStatusUpdate(CatalogInput):
    expected_updated_at: datetime | None = None
    active: bool
    reason: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def require_archive_reason(self) -> "ProductStatusUpdate":
        if not self.active and not (self.reason and self.reason.strip()):
            raise ValueError("A reason is required to archive a product")
        return self


def _product_image_out(image: ProductImage) -> dict[str, Any]:
    enhancement = image.__dict__.get("enhancement")
    if not isinstance(enhancement, ProductImageEnhancement):
        return {
            "imageId": image.id,
            "position": image.position,
            "originalUrl": image.url,
            "optimizedUrl": None,
            "candidateUrl": None,
            "status": "not_started",
            "model": None,
            "attempts": 0,
            "lastError": None,
            "processedAt": None,
            "reviewedAt": None,
            "reviewedBy": None,
        }
    return {
        "imageId": image.id,
        "position": image.position,
        "originalUrl": image.url,
        "optimizedUrl": enhancement.optimized_url,
        "candidateUrl": enhancement.candidate_url,
        "status": enhancement.status,
        "model": enhancement.model,
        "attempts": enhancement.attempts,
        "lastError": enhancement.last_error,
        "processedAt": enhancement.processed_at,
        "reviewedAt": enhancement.reviewed_at,
        "reviewedBy": enhancement.reviewed_by,
    }


def _product_out(product: Product) -> dict[str, Any]:
    from app.modules.catalog.pricing import resolve_product_price

    pricing = resolve_product_price(product, datetime.now(timezone.utc))
    start = product.offer_starts_at
    end = product.offer_ends_at
    offer_status = (
        "none"
        if start is None
        else "archived"
        if not product.active
        else "active"
        if pricing.is_scheduled_offer_active
        else "scheduled"
        if pricing.next_offer_boundary_at
        else "expired"
    )
    show_stock = getattr(product, "show_stock_to_buyers", False)
    return {
        "id": product.id,
        "sku": product.sku,
        "name": product.name,
        "description": getattr(product, "description", "") or "",
        "localized": product.localized,
        "category": product.category,
        "additionalCategoryIds": sorted(
            link.category_id if link.category_id is not None else link.category.id
            for link in product.__dict__.get("additional_category_links", [])
        ),
        "pack": product.pack,
        "price": product.price,
        "priceUnit": getattr(product, "price_unit", None) or "each",
        "piecesPerUnit": getattr(product, "pieces_per_unit", 1) or 1,
        "customUnitLabel": getattr(product, "custom_unit_label", None),
        "oldPrice": product.old_price,
        "offerPrice": product.offer_price,
        "offerStartsAt": start,
        "offerEndsAt": end,
        "offerStatus": offer_status,
        "effectivePrice": pricing.effective_price,
        "discountPercent": discount_percent(product.old_price, product.price),
        "stock": product.stock,
        "reservedStock": product.reserved_stock,
        "onHandStock": product.stock,
        "nonSellableStock": product.non_sellable_stock,
        "availableStock": product.available_stock
        if product.reserved_stock is not None and product.non_sellable_stock is not None
        else None,
        "inventoryInitialized": product.inventory_initialized,
        "inventoryUnitVersion": product.inventory_unit_version,
        "lowStockThreshold": product.low_stock_threshold,
        "show_stock_to_buyers": show_stock,
        "showStockToBuyers": show_stock,
        "image": product.preferred_image_urls[0]
        if product.preferred_image_urls
        else product.image_url,
        "images": product.preferred_image_urls,
        "imageAssets": [_product_image_out(image) for image in product.images],
        "badge": product.badge,
        "min": product.minimum_order,
        "increment": product.order_increment,
        "maxQuantity": product.max_quantity,
        "featuredRank": product.featured_rank,
        "active": product.active,
        "createdAt": product.created_at,
        "updatedAt": product.updated_at,
    }


@admin_products_router.get("", response_model=AdminProductListResponse)
async def list_admin_products(
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
    page: Annotated[int, Query(ge=1)] = 1,
    limit: Annotated[
        Literal[10], BeforeValidator(lambda value: 10 if value == "10" else value), Query()
    ] = 10,
    search: Annotated[str | None, Query(max_length=SEARCH_MAX_LENGTH)] = None,
    category: str | None = None,
    in_stock: bool | None = None,
    activity: Literal["active", "archived", "all"] = "active",
) -> dict[str, Any]:
    conditions = []
    cleaned_search = " ".join((search or "").strip().split())
    if cleaned_search:
        pattern = contains_pattern(cleaned_search)
        additional_category_search = (
            select(ProductAdditionalCategory.product_id)
            .join(ProductCategory, ProductCategory.id == ProductAdditionalCategory.category_id)
            .where(
                ProductAdditionalCategory.product_id == Product.id,
                or_(
                    ProductCategory.name.ilike(pattern, escape=LIKE_ESCAPE),
                    cast(ProductCategory.localized, String).ilike(pattern, escape=LIKE_ESCAPE),
                ),
            )
            .exists()
        )
        conditions.append(
            or_(
                Product.sku.ilike(pattern, escape=LIKE_ESCAPE),
                Product.name.ilike(pattern, escape=LIKE_ESCAPE),
                Product.category.ilike(pattern, escape=LIKE_ESCAPE),
                additional_category_search,
                Product.pack.ilike(pattern, escape=LIKE_ESCAPE),
            )
        )
    if category:
        conditions.append(product_category_condition(category, include_inactive=True))
    if in_stock and (await get_runtime_values(db)).get("enable_inventory", False):
        conditions.append(Product.stock - Product.reserved_stock - Product.non_sellable_stock > 0)
    if activity == "active":
        conditions.append(Product.active.is_(True))
    elif activity == "archived":
        conditions.append(Product.active.is_(False))

    count_query = select(func.count()).select_from(Product).where(*conditions)
    query = (
        select(Product)
        .options(
            selectinload(Product.images).selectinload(ProductImage.enhancement),
            selectinload(Product.additional_category_links),
        )
        .where(*conditions)
        .order_by(Product.created_at.desc(), Product.id.desc())
        .offset((page - 1) * limit)
        .limit(limit)
    )
    total = int((await db.execute(count_query)).scalar_one())
    items = [_product_out(product) for product in (await db.execute(query)).scalars().all()]
    return {
        "items": items,
        "page": page,
        "limit": limit,
        "totalCount": total,
        "nextPage": page + 1 if page * limit < total else None,
    }


@admin_products_router.get(
    "/export",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/csv": {"schema": {"type": "string", "format": "binary"}}}}},
)
async def export_admin_products(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
    identity: CurrentIdentity,
) -> StreamingResponse:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_EXPORT_FORBIDDEN")
    return StreamingResponse(
        catalog_csv(await catalog_products(db)),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="catalog.csv"',
            "Cache-Control": "no-store",
        },
    )


@admin_products_router.get("/sku-availability")
async def sku_availability(
    sku: Annotated[str, Query(min_length=1, max_length=60)],
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
    exclude_product_id: Annotated[int | None, Query(ge=1)] = None,
) -> dict[str, bool]:
    normalized_sku = sku.strip()
    if not normalized_sku:
        raise HTTPException(status_code=422, detail="SKU_REQUIRED")
    statement = select(Product.id).where(Product.sku == normalized_sku)
    if exclude_product_id is not None:
        statement = statement.where(Product.id != exclude_product_id)
    existing = (await db.execute(statement)).scalar_one_or_none()
    return {"available": existing is None}


@admin_products_router.get("/{product_id}", response_model=AdminProductDetailResponse)
async def get_admin_product(
    product_id: int,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    return _product_out(await _get_product_or_404(db, product_id))


@admin_products_router.post(
    "/{product_id}/selling-unit-correction", response_model=AdminProductMutationResponse
)
async def correct_selling_unit(
    product_id: int,
    body: SellingUnitCorrection,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    if body.expected_updated_at is None:
        raise HTTPException(status_code=428, detail="EXPECTED_UPDATED_AT_REQUIRED")
    product, _ = await _lock_product_for_write(db, product_id, admin)
    pricing_before = product_pricing_state(product)
    if (
        body.expected_inventory_unit_version != product.inventory_unit_version
        or body.expected_stock != product.stock
        or body.expected_reserved_stock != product.reserved_stock
        or body.expected_non_sellable_stock != product.non_sellable_stock
    ):
        raise HTTPException(409, detail={"code": "SELLING_UNIT_CORRECTION_INVENTORY_STALE"})
    require_edit_precondition(product, body.expected_updated_at)
    if not selling_unit_changed(
        product,
        {
            "price_unit": body.price_unit,
            "pieces_per_unit": body.pieces_per_unit,
            "custom_unit_label": body.custom_unit_label,
        },
    ):
        raise HTTPException(409, detail={"code": "SELLING_UNIT_CORRECTION_NO_CHANGE"})
    if (
        body.price != product.price
        or body.old_price != product.old_price
        or body.offer_price != product.offer_price
        or body.offer_starts_at != product.offer_starts_at
        or body.offer_ends_at != product.offer_ends_at
    ):
        raise HTTPException(409, detail={"code": "SELLING_UNIT_CORRECTION_PRICE_REVIEW_STALE"})

    await validate_selling_unit_correction(db, product)
    projection = {
        "price_unit": body.price_unit,
        "pieces_per_unit": body.pieces_per_unit,
        "custom_unit_label": body.custom_unit_label,
        "price": body.price,
        "old_price": body.old_price,
        "offer_price": body.offer_price,
        "offer_starts_at": body.offer_starts_at,
        "offer_ends_at": body.offer_ends_at,
        "stock": product.stock,
    }
    validate_projected_product(projection, previous=product)
    await authorize_product_changes(
        db,
        admin,
        {
            "price_unit": body.price_unit,
            "pieces_per_unit": body.pieces_per_unit,
            "custom_unit_label": body.custom_unit_label,
        },
        product,
    )

    previous = _audit_product_state(product)
    previous["inventory_unit_version"] = product.inventory_unit_version
    preserved_stock = {
        name: getattr(product, name) for name in ("stock", "reserved_stock", "non_sellable_stock")
    }
    product.price_unit = body.price_unit
    product.pieces_per_unit = body.pieces_per_unit
    product.custom_unit_label = body.custom_unit_label
    product.inventory_unit_version += 1
    product.updated_at = func.clock_timestamp()
    new = _audit_product_state(product)
    new["inventory_unit_version"] = product.inventory_unit_version
    new["selling_unit_correction"] = {
        "product_id": product.id,
        "metadata_only": True,
        "preserved_stock": preserved_stock,
    }
    request_id = request.headers.get("x-request-id")
    await record_audit_event(
        db,
        event_type="product_selling_unit_corrected",
        actor_id=admin.id,
        target_type="product",
        target_id=_product_audit_target_id(product),
        previous=previous,
        new=new,
        reason=body.reason,
        request_id=request_id,
    )
    await _refresh_product_timestamp(db, product, pricing_before=pricing_before)
    return {"ok": True, "product": _product_out(product)}


@admin_products_router.post(
    "", status_code=status.HTTP_201_CREATED, response_model=AdminProductMutationResponse
)
async def create_product(
    body: ProductCreate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    await authorize_product_changes(db, admin, body.model_dump(), None)
    request_id = request.headers.get("x-request-id")
    log_event(
        action="product.create.started",
        status=200,
        level="INFO",
        status_code=200,
        message="Creating product",
        component="products",
        actor_user_id=admin.id,
        sku=_normalize_supplied_sku(body.sku),
        request_id=request_id,
    )
    validate_new_selling_unit(body, require_count=True, validate=True)
    validate_projected_product(body.model_dump(exclude_unset=True))
    supplied_sku = _normalize_supplied_sku(body.sku)
    sku_generated = supplied_sku is None
    if supplied_sku is not None:
        sku = supplied_sku
        existing = (
            await db.execute(select(Product.id).where(Product.sku == sku))
        ).scalar_one_or_none()
        if existing is not None:
            log_event(
                action="product.create.failed",
                status=409,
                level="WARN",
                status_code=409,
                message="Product creation blocked by existing SKU",
                component="products",
                actor_user_id=admin.id,
                sku=sku,
                request_id=request_id,
                outcome="failure",
            )
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS")
    product_ids = await prepare_inventory_products(db, 1, actor_id=admin.id, request_id=request_id)
    category = await require_active_category(db, body.category.strip())
    if body.additional_category_ids:
        categories = await lock_product_categories(db, [category.name])
        additional_categories = validate_additional_categories(
            categories, body.additional_category_ids, category.name
        )
    else:
        additional_categories = []
    # Captured once, before any insert attempt: generation uses the resolved
    # name, and retries never read ORM attributes after a savepoint rollback.
    category_name = category.name
    if supplied_sku is None:
        sku = await _resolve_product_sku(db, None, category_name)
    else:
        sku = supplied_sku
    # Upload, gallery and category locks are taken in the outer transaction, so
    # a generated-SKU retry (a savepoint rollback) keeps every one of them.
    staged_records = await inspect_uploads(
        db, actor_user_id=admin.id, upload_ids=body.staged_upload_ids
    )
    image_urls = normalized_image_urls(
        [*body.image_urls, *[record.public_url for record in staged_records]], body.image_url
    )
    await lock_gallery_objects(db, image_urls)
    product = Product(
        id=product_ids[0],
        sku=sku,
        name=body.name,
        description=body.description,
        category=category_name,
        pack=body.pack,
        price=body.price,
        price_unit=body.price_unit,
        pieces_per_unit=body.pieces_per_unit,
        custom_unit_label=body.custom_unit_label,
        old_price=body.old_price,
        offer_price=body.offer_price,
        offer_starts_at=body.offer_starts_at,
        offer_ends_at=body.offer_ends_at,
        image_url=body.image_url,
        badge=body.badge,
        minimum_order=body.minimum_order,
        order_increment=body.order_increment,
        max_quantity=body.max_quantity,
        stock=body.stock,
        featured_rank=body.featured_rank,
        show_stock_to_buyers=body.show_stock_to_buyers,
        active=body.active,
        localized=body.localized,
    )
    sync_additional_categories(product, additional_categories)
    sku = await _insert_new_product(
        db,
        product,
        sku_generated=sku_generated,
        request_id=request_id,
        actor_user_id=admin.id,
    )
    if sku_generated:
        # One event per stored generated SKU, emitted once its insert succeeded.
        log_event(
            action="product.sku_generated",
            status=200,
            level="INFO",
            status_code=200,
            message="Generated a unique product SKU",
            component="products",
            actor_user_id=admin.id,
            sku=sku,
            category=category_name,
            request_id=request_id,
        )
    await claim_uploads(
        db,
        actor_user_id=admin.id,
        product=product,
        upload_ids=body.staged_upload_ids,
        records=staged_records,
    )
    await sync_product_images(db, product, image_urls, lifecycle_locked=True)
    await record_audit_event(
        db,
        event_type="product_created",
        actor_id=admin.id,
        target_type="product",
        target_id=_product_audit_target_id(product),
        new={
            "sku": sku,
            "name": body.name,
            "price": str(body.price),
            "price_unit": body.price_unit,
            "pieces_per_unit": body.pieces_per_unit,
            "custom_unit_label": body.custom_unit_label,
            "old_price": str(body.old_price),
            "offer_price": str(body.offer_price),
            "offer_starts_at": str(body.offer_starts_at),
            "offer_ends_at": str(body.offer_ends_at),
            "additional_category_ids": sorted(
                link.category_id for link in product.additional_category_links
            ),
        },
        request_id=request.headers.get("x-request-id"),
    )
    log_event(
        action="product.created.prepared",
        outcome="pending_commit",
        status=200,
        level="INFO",
        status_code=200,
        message="Product created",
        component="products",
        actor_user_id=admin.id,
        product_id=product.id,
        sku=sku,
        sku_generated=sku_generated,
        request_id=request_id,
    )
    record_catalog_completion(db, "product.write.completed", request_id, product_id=product.id)
    await _refresh_product_timestamp(db, product)
    return {
        "ok": True,
        "product": _product_out(product),
    }


async def _get_product_or_404(
    db: AsyncSession, product_id: int, *, for_update: bool = False
) -> Product:
    query = (
        select(Product)
        .options(
            selectinload(Product.images).selectinload(ProductImage.enhancement),
            selectinload(Product.additional_category_links),
        )
        .where(Product.id == product_id)
    )
    if for_update:
        query = query.with_for_update().execution_options(populate_existing=True)
    product = (await db.execute(query)).scalar_one_or_none()
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found")
    return product


def _product_audit_target_id(product: Product) -> str | int:
    # audit_events.target_id predates 60-character SKUs and is limited to 40.
    # Keep short/generated SKU targets; long SKU events use the immutable ID,
    # with the complete business reference retained in new_values instead.
    return product.sku if len(product.sku) <= 40 else product.id


def _audit_product_state(product: Product) -> dict[str, Any]:
    result: dict[str, Any] = {
        field: str(getattr(product, field))
        for field in (
            "sku",
            "name",
            "category",
            "price",
            "price_unit",
            "pieces_per_unit",
            "custom_unit_label",
            "old_price",
            "offer_price",
            "offer_starts_at",
            "offer_ends_at",
            "stock",
            "low_stock_threshold",
            "minimum_order",
            "order_increment",
            "max_quantity",
            "featured_rank",
            "badge",
            "active",
        )
    }
    result["localized_languages"] = sorted((product.localized or {}).keys())
    result["image_count"] = len(product.images)
    result["additional_category_ids"] = sorted(
        link.category_id if link.category_id is not None else link.category.id
        for link in product.__dict__.get("additional_category_links", [])
    )
    return result


async def _lock_product_for_write(
    db: AsyncSession, product_id: int, actor: AuthenticatedUser, target_name: str | None = None
) -> tuple[Product, dict[str, ProductCategory]]:
    await lock_pricing_context(db)
    await refresh_product_writer(db, actor)
    snapshot = await _get_product_or_404(db, product_id)
    original_name = snapshot.category
    categories = await lock_product_categories(db, [original_name, target_name or original_name])
    product = await _get_product_or_404(db, product_id, for_update=True)
    if product.category != original_name:
        raise HTTPException(status_code=409, detail="PRODUCT_EDIT_CONFLICT")
    return product, categories


async def _refresh_product_timestamp(
    db: AsyncSession, product: Product, *, pricing_before: tuple | None = None
) -> None:
    """One commercial revision per command, then load the server timestamp."""
    if pricing_before is None or product_pricing_state(product) != pricing_before:
        await bump_pricing_revision(db)
    await db.flush()
    await db.refresh(product, attribute_names=["updated_at"])


@admin_products_router.patch("/{product_id}", response_model=AdminProductMutationResponse)
async def patch_product(
    product_id: int,
    body: ProductPatch,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    request_id = request.headers.get("x-request-id")
    log_event(
        action="product.update.started",
        status=200,
        level="INFO",
        status_code=200,
        message="Updating product",
        component="products",
        actor_user_id=admin.id,
        product_id=product_id,
        request_id=request_id,
    )
    updates = body.model_dump(exclude_unset=True)
    expected = updates.pop("expected_updated_at", None)
    if expected is None:
        raise HTTPException(status_code=428, detail="EXPECTED_UPDATED_AT_REQUIRED")
    if not updates or set(updates) == {"staged_upload_ids"} and not updates["staged_upload_ids"]:
        raise field_error("product", "EMPTY_PRODUCT_PATCH", "No fields provided")
    product, categories = await _lock_product_for_write(
        db, product_id, admin, updates.get("category")
    )
    pricing_before = product_pricing_state(product)
    require_edit_precondition(product, expected)
    requested_sku = updates.get("sku")
    if requested_sku is not None and requested_sku != product.sku:
        conflict = await db.scalar(select(Product.id).where(Product.sku == requested_sku))
        if conflict is not None and conflict != product.id:
            raise field_error("sku", "SKU_ALREADY_EXISTS", "SKU already exists", status=409)
    target_name = updates.get("category", product.category)
    category = category_for_write(
        categories,
        target_name,
        allow_inactive=not product.active and target_name == product.category,
    )
    requested_additional_ids = updates.pop("additional_category_ids", None)
    existing_additional_ids = {link.category_id for link in product.additional_category_links}
    category_names_by_id = {item.id: item.name for item in categories.values()}
    primary_changed = category.name.casefold() != product.category.casefold()
    if requested_additional_ids is not None or primary_changed:
        retained_ids = (
            requested_additional_ids
            if requested_additional_ids is not None
            else [
                category_id
                for category_id in existing_additional_ids
                if category_names_by_id[category_id].casefold() != category.name.casefold()
            ]
        )
        selected_additional_categories = validate_additional_categories(
            categories,
            retained_ids,
            category.name,
            existing_ids=existing_additional_ids,
            allow_existing_inactive=not product.active,
        )
    else:
        selected_additional_categories = None
    validate_projected_product(updates, previous=product)
    await guard_inventory_unit_change(db, product, updates)
    permission_projection = dict(updates)
    if requested_additional_ids is not None:
        permission_projection["additional_category_ids"] = requested_additional_ids
    await authorize_product_changes(db, admin, permission_projection, product)
    updates.pop("sku", None)
    requested_images = updates.pop("image_urls", None)
    upload_ids = updates.pop("staged_upload_ids", [])
    staged_records = await inspect_uploads(db, actor_user_id=admin.id, upload_ids=upload_ids)
    staged_urls = [record.public_url for record in staged_records]
    gallery_changed = requested_images is not None or "image_url" in updates or bool(staged_urls)
    image_urls = None
    if gallery_changed:
        base = (
            requested_images
            if requested_images is not None
            else product.image_urls
            if staged_urls
            else []
        )
        image_urls = normalized_image_urls([*base, *staged_urls], updates.get("image_url"))
    if image_urls is not None:
        await lock_gallery_objects(db, image_urls)
    if "category" in updates:
        updates["category"] = category.name
    previous = _audit_product_state(product)
    price_changed = "price" in updates and updates["price"] != product.price
    if selected_additional_categories is not None:
        sync_additional_categories(product, selected_additional_categories)
    if selling_unit_changed(product, updates):
        product.inventory_unit_version = (product.inventory_unit_version or 1) + 1
    for field, value in updates.items():
        setattr(product, field, value)
    await claim_uploads(
        db, actor_user_id=admin.id, product=product, upload_ids=upload_ids, records=staged_records
    )
    if image_urls is not None:
        await sync_product_images(db, product, image_urls, lifecycle_locked=True)
    if requested_sku is not None:
        product.sku = requested_sku
    product.updated_at = func.clock_timestamp()
    try:
        await record_audit_event(
            db,
            event_type="price_changed" if price_changed else "product_updated",
            actor_id=admin.id,
            target_type="product",
            target_id=_product_audit_target_id(product),
            previous=previous,
            new=_audit_product_state(product),
            request_id=request.headers.get("x-request-id"),
        )
        await db.flush()
    except IntegrityError as error:
        await db.rollback()
        if is_sku_collision(error):
            raise field_error(
                "sku", "SKU_ALREADY_EXISTS", "SKU already exists", status=409
            ) from error
        raise
    log_event(
        action="product.updated.prepared",
        outcome="pending_commit",
        status=200,
        level="INFO",
        status_code=200,
        message="Product updated",
        component="products",
        actor_user_id=admin.id,
        product_id=product.id,
        request_id=request_id,
    )
    record_catalog_completion(db, "product.write.completed", request_id, product_id=product.id)
    await _refresh_product_timestamp(db, product, pricing_before=pricing_before)
    return {
        "ok": True,
        "product": _product_out(product),
    }


@admin_products_router.patch("/{product_id}/status", response_model=AdminProductMutationResponse)
async def update_product_status(
    product_id: int,
    body: ProductStatusUpdate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    if admin.role != "super_admin":
        await require_permissions(admin, db, "catalog.write")
    request_id = request.headers.get("x-request-id")
    log_event(
        action="product.update_status.started",
        status=200,
        level="INFO",
        status_code=200,
        message="Updating product status",
        component="products",
        actor_user_id=admin.id,
        product_id=product_id,
        request_id=request_id,
    )
    product, categories = await _lock_product_for_write(db, product_id, admin)
    pricing_before = product_pricing_state(product)
    require_edit_precondition(product, body.expected_updated_at, required=False)
    category_for_write(categories, product.category, allow_inactive=not body.active)
    validate_additional_categories(
        categories,
        [link.category_id for link in product.additional_category_links],
        product.category,
        existing_ids={link.category_id for link in product.additional_category_links},
        allow_existing_inactive=not body.active,
    )
    has_required_identity = True
    if body.active:
        has_required_identity = all(
            value and value.strip() for value in (product.sku, product.name)
        )
    if body.active:
        validate_projected_product(
            {"minimum_order": product.minimum_order, "max_quantity": product.max_quantity},
            previous=product,
        )
    if not has_required_identity or product.price <= 0:
        log_event(
            action="product.update_status.failed",
            status=422,
            level="WARN",
            status_code=422,
            message="Product not ready for restore",
            component="products",
            actor_user_id=admin.id,
            product_id=product_id,
            request_id=request_id,
            outcome="failure",
        )
        raise HTTPException(status_code=422, detail="PRODUCT_NOT_READY_FOR_RESTORE")
    previous_active = product.active
    product.active = body.active
    product.updated_at = func.clock_timestamp()
    await record_audit_event(
        db,
        event_type="product_restored" if body.active else "product_archived",
        actor_id=admin.id,
        target_type="product",
        target_id=_product_audit_target_id(product),
        previous={"active": previous_active},
        new={"sku": product.sku, "active": body.active},
        reason=body.reason.strip() if body.reason else None,
        request_id=request.headers.get("x-request-id"),
    )
    log_event(
        action="product.updated_status.prepared",
        outcome="pending_commit",
        status=200,
        level="INFO",
        status_code=200,
        message="Product status changed",
        component="products",
        actor_user_id=admin.id,
        product_id=product.id,
        previous_active=previous_active,
        new_active=body.active,
        request_id=request_id,
    )
    await db.flush()
    record_catalog_completion(db, "product.write.completed", request_id, product_id=product.id)
    await _refresh_product_timestamp(db, product, pricing_before=pricing_before)
    return {
        "ok": True,
        "product": _product_out(product),
    }


@admin_products_router.put("/{product_id}", response_model=AdminProductMutationResponse)
async def replace_product(
    product_id: int,
    body: ProductReplace,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    request_id = request.headers.get("x-request-id")
    log_event(
        action="product.replace.started",
        status=200,
        level="INFO",
        status_code=200,
        message="Replacing product",
        component="products",
        actor_user_id=admin.id,
        product_id=product_id,
        request_id=request_id,
    )
    if body.expected_updated_at is None:
        raise HTTPException(status_code=428, detail="EXPECTED_UPDATED_AT_REQUIRED")
    product, categories = await _lock_product_for_write(db, product_id, admin, body.category)
    pricing_before = product_pricing_state(product)
    require_edit_precondition(product, body.expected_updated_at)
    category = category_for_write(
        categories,
        body.category,
        allow_inactive=not product.active and body.category == product.category,
    )
    existing_additional_ids = {link.category_id for link in product.additional_category_links}
    category_names_by_id = {item.id: item.name for item in categories.values()}
    primary_changed = category.name.casefold() != product.category.casefold()
    additional_was_supplied = "additional_category_ids" in body.model_fields_set
    if additional_was_supplied or primary_changed:
        requested_ids = (
            body.additional_category_ids
            if additional_was_supplied
            else [
                category_id
                for category_id in existing_additional_ids
                if category_names_by_id[category_id].casefold() != category.name.casefold()
            ]
        )
        selected_additional_categories = validate_additional_categories(
            categories,
            requested_ids,
            category.name,
            existing_ids=existing_additional_ids,
            allow_existing_inactive=not product.active,
        )
    else:
        selected_additional_categories = None
    projected = body.model_dump()
    # PUT preserves stock when omitted; the input model's create default is not
    # authority to overwrite an existing product projection.
    if "stock" not in body.model_fields_set:
        projected.pop("stock", None)
    for field in (
        "offer_price",
        "offer_starts_at",
        "offer_ends_at",
        "price_unit",
        "pieces_per_unit",
        "custom_unit_label",
    ):
        if field not in body.model_fields_set:
            projected.pop(field, None)
    if (
        "price_unit" in body.model_fields_set
        and "pieces_per_unit" not in body.model_fields_set
        and body.price_unit is not None
    ):
        inferred_count = (
            1 if body.price_unit == "each" else LEGACY_PIECES_PER_UNIT.get(body.price_unit)
        )
        if inferred_count is not None:
            projected["pieces_per_unit"] = inferred_count
    if projected.get("offer_price") is not None and "old_price" not in body.model_fields_set:
        projected["old_price"] = product.old_price
    validate_projected_product(projected, previous=product)
    await guard_inventory_unit_change(db, product, projected)
    staged_records = await inspect_uploads(
        db, actor_user_id=admin.id, upload_ids=body.staged_upload_ids
    )
    projected_images = normalized_image_urls(
        [*body.image_urls, *[record.public_url for record in staged_records]], body.image_url
    )
    permission_projection = dict(projected)
    permission_projection.pop("active", None)  # Replacement does not change archival state.
    permission_projection.pop("additional_category_ids", None)
    permission_projection["sku"] = _normalize_supplied_sku(body.sku) or product.sku
    permission_projection["old_price"] = (
        body.old_price
    )  # Actual replacement, not validation-only basis.
    permission_projection["image_urls"] = projected_images
    permission_projection["image_url"] = projected_images[0] if projected_images else None
    if selected_additional_categories is not None:
        permission_projection["additional_category_ids"] = [
            item.id for item in selected_additional_categories
        ]
    await authorize_product_changes(db, admin, permission_projection, product)
    await lock_gallery_objects(db, projected_images)
    replacement_sku = _normalize_supplied_sku(body.sku) or product.sku
    if replacement_sku != product.sku:
        conflict = (
            await db.execute(select(Product).where(Product.sku == replacement_sku))
        ).scalar_one_or_none()
        if conflict is not None and conflict.id != product.id:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS")
    previous = _audit_product_state(product)
    if selling_unit_changed(product, projected):
        product.inventory_unit_version = (product.inventory_unit_version or 1) + 1
    product.sku = replacement_sku
    product.name = body.name
    product.description = body.description
    product.localized = body.localized
    product.updated_at = func.clock_timestamp()
    product.category = category.name
    if selected_additional_categories is not None:
        sync_additional_categories(product, selected_additional_categories)
    product.pack = body.pack
    product.price = body.price
    if "price_unit" in body.model_fields_set:
        product.price_unit = body.price_unit
    if "pieces_per_unit" in projected:
        product.pieces_per_unit = projected["pieces_per_unit"]
    if "custom_unit_label" in body.model_fields_set:
        product.custom_unit_label = body.custom_unit_label
    product.old_price = body.old_price
    for field in ("offer_price", "offer_starts_at", "offer_ends_at"):
        if field in body.model_fields_set:
            setattr(product, field, getattr(body, field))
    product.image_url = body.image_url
    product.badge = body.badge
    product.minimum_order = body.minimum_order
    product.order_increment = body.order_increment
    product.max_quantity = body.max_quantity
    if "stock" in projected:
        product.stock = projected["stock"]
    product.featured_rank = body.featured_rank
    product.show_stock_to_buyers = body.show_stock_to_buyers
    try:
        await db.flush()
    except IntegrityError as error:
        await db.rollback()
        if is_sku_collision(error):
            raise field_error(
                "sku", "SKU_ALREADY_EXISTS", "SKU already exists", status=409
            ) from error
        raise
    # Archival is controlled exclusively by PATCH /status so replacement
    # cannot silently restore an archived record without an audited decision.
    await claim_uploads(
        db,
        actor_user_id=admin.id,
        product=product,
        upload_ids=body.staged_upload_ids,
        records=staged_records,
    )
    await sync_product_images(db, product, projected_images, lifecycle_locked=True)
    await record_audit_event(
        db,
        event_type="product_replaced",
        actor_id=admin.id,
        target_type="product",
        target_id=_product_audit_target_id(product),
        previous=previous,
        new=_audit_product_state(product),
        request_id=request.headers.get("x-request-id"),
    )
    log_event(
        action="product.replaced.prepared",
        outcome="pending_commit",
        status=200,
        level="INFO",
        status_code=200,
        message="Product replaced",
        component="products",
        actor_user_id=admin.id,
        product_id=product.id,
        request_id=request_id,
    )
    try:
        await db.flush()
    except IntegrityError as error:
        await db.rollback()
        if is_sku_collision(error):
            raise field_error(
                "sku", "SKU_ALREADY_EXISTS", "SKU already exists", status=409
            ) from error
        raise
    record_catalog_completion(db, "product.write.completed", request_id, product_id=product.id)
    await _refresh_product_timestamp(db, product, pricing_before=pricing_before)
    return {
        "ok": True,
        "product": _product_out(product),
    }


class ImageEnhancementRequest(BaseModel):
    image_ids: list[int] | None = Field(default=None, min_length=1, max_length=12)
    force: bool = False


@admin_products_router.post(
    "/{product_id}/image-enhancements",
    responses={409: {"description": "An earlier provider dispatch has an unresolved outcome."}},
)
async def queue_image_enhancements(
    product_id: int,
    body: ImageEnhancementRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    product = await _get_product_or_404(db, product_id)
    if not product.active:
        return {
            "ok": True,
            "queued": 0,
            "message": "No enhancement work was queued for this archived product.",
            "items": await enhancement_status(db, product_id),
        }
    valid_image_ids = {image.id for image in product.images}
    if body.image_ids is not None:
        selected_ids = list(dict.fromkeys(body.image_ids))
        if any(image_id not in valid_image_ids for image_id in selected_ids):
            raise HTTPException(status_code=404, detail="One or more product images were not found")
    else:
        selected_ids = None
    selected_image_ids = set(selected_ids or valid_image_ids)
    selected_statuses = {
        image.enhancement.status
        for image in product.images
        if image.id in selected_image_ids and image.enhancement is not None
    }
    is_retry = body.force and bool(selected_statuses & {"failed", "paused"})
    try:
        queued = await enqueue_product_images(
            db,
            product_id,
            image_ids=selected_ids,
            force=body.force,
            requested_by=admin.id,
        )
    except ImageEnhancementError as error:
        if error.code == "IMAGE_DISPATCH_UNCERTAIN":
            raise HTTPException(status_code=409, detail=error.code) from error
        raise
    await record_audit_event(
        db,
        event_type=(
            "product_image_enhancement_retry"
            if is_retry
            else "product_image_enhancement_reprocess"
            if body.force
            else "product_image_enhancement_queued"
        ),
        actor_id=admin.id,
        target_type="product",
        target_id=product_id,
        new={"image_ids": sorted(selected_image_ids), "queued": queued},
        request_id=request.headers.get("x-request-id"),
    )
    return {
        "ok": True,
        "queued": queued,
        "message": "Image enhancement queued. You will be notified when it is ready for review."
        if queued
        else "No enhancement work was queued.",
        "items": await enhancement_status(db, product_id),
    }


class ImageEnhancementReviewRequest(BaseModel):
    image_ids: list[int] = Field(min_length=1, max_length=12)
    decision: Literal["approve", "reject"]
    # New Admin clients bind approval to the exact candidate generation and
    # completed queue attempt they displayed. These maps are additive so old
    # clients remain readable during the migration window.
    generation_by_image_id: dict[int, int] | None = Field(default=None, min_length=1, max_length=12)
    job_id_by_image_id: dict[int, int] | None = Field(default=None, min_length=1, max_length=12)


@admin_products_router.post("/{product_id}/image-enhancements/review")
async def review_image_enhancements(
    product_id: int,
    body: ImageEnhancementReviewRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    await _get_product_or_404(db, product_id)
    image_ids = list(dict.fromkeys(body.image_ids))
    try:
        await review_product_images(
            db,
            product_id,
            image_ids,
            body.decision,
            admin.id,
            expected_generations=body.generation_by_image_id,
            expected_job_ids=body.job_id_by_image_id,
        )
    except ImageEnhancementError as error:
        if str(error) == "IMAGE_ENHANCEMENT_REVIEW_CONFLICT":
            raise HTTPException(status_code=409, detail=str(error)) from error
        raise
    await record_audit_event(
        db,
        event_type="product_image_enhancement_approved"
        if body.decision == "approve"
        else "product_image_enhancement_rejected",
        actor_id=admin.id,
        target_type="product",
        target_id=product_id,
        new={"image_ids": image_ids},
        request_id=request.headers.get("x-request-id"),
    )
    return {"ok": True, "items": await enhancement_status(db, product_id)}


@admin_products_router.get("/{product_id}/image-enhancements")
async def get_image_enhancements(
    product_id: int,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    await _get_product_or_404(db, product_id)
    return {"items": await enhancement_status(db, product_id)}


class BulkProductUpsert(ProductCreate):
    expected_updated_at: datetime | None = None


class BulkProductsRequest(BaseModel):
    @model_validator(mode="before")
    @classmethod
    def offer_row_errors(cls, values: Any) -> Any:
        if isinstance(values, dict) and isinstance(values.get("products"), list):
            values = dict(values)
            normalized_products = []
            for row in values["products"]:
                if isinstance(row, ProductCreate) and not isinstance(row, BulkProductUpsert):
                    row_values = row.model_dump(exclude_unset=True)
                    # A validated blank SKU is represented as None internally;
                    # omit it when converting the model back to wire input so
                    # bulk generation keeps the established blank-SKU behavior.
                    if row_values.get("sku") is None:
                        row_values.pop("sku", None)
                    normalized_products.append(row_values)
                else:
                    normalized_products.append(row)
            values["products"] = normalized_products
        return annotate_bulk_offer_errors(values, ProductCreate)

    products: list[BulkProductUpsert] = Field(min_length=1, max_length=5000)


class ReviewedBulkProductUpsert(BulkProductUpsert):
    low_stock_threshold: StrictInt | None = Field(default=None, ge=0, le=PG_INTEGER_MAX)


class ReviewedBulkProductsRequest(BulkProductsRequest):
    products: list[ReviewedBulkProductUpsert] = Field(min_length=1, max_length=5000)


@admin_product_bulk_router.post("/bulk-upsert", response_model=AdminBulkResponse)
async def bulk_upsert(
    body: BulkProductsRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    return await execute_bulk_upsert(body, request, db, admin)


def validate_locked_reviewed_rows(
    snapshots: list[dict[str, Any]], products: Sequence[Product]
) -> None:
    """Recheck every reviewed row after the owning product locks are held."""
    by_sku = {product.sku: product for product in products}
    for row in snapshots:
        product = by_sku.get(row["sku"])
        if row["action"] == "create":
            if product is not None:
                raise HTTPException(409, detail={"code": "PLAN_STALE"})
        elif (
            product is None
            or product.id != row["product_id"]
            or product.updated_at != row["updated_at"]
            or product.inventory_unit_version != row["unit_version"]
        ):
            raise HTTPException(409, detail={"code": "PLAN_STALE"})


async def execute_bulk_upsert(
    body: BulkProductsRequest,
    request: Request,
    db: AsyncSession,
    admin: AuthenticatedUser,
    *,
    legacy_fields: list[set[str]] | None = None,
    reviewed_fields: list[set[str]] | None = None,
    prepared_ids: list[int] | None = None,
    reviewed_snapshots: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Atomic authoritative upsert, or an explicit field-preserving projection."""
    if legacy_fields is not None and reviewed_fields is not None:
        raise ValueError("Conflicting projection modes")
    request_id = request.headers.get("x-request-id")
    log_event(
        action="product.bulk.started",
        status=200,
        component="products",
        request_id=request_id,
        count=len(body.products),
    )
    # None marks a row whose SKU is generated; explicit SKUs upsert by SKU.
    supplied_skus: list[str | None] = []
    explicit_skus: set[str] = set()
    seen_uploads: set[str] = set()
    for index, row in enumerate(body.products):
        supplied = _explicit_sku(row.sku, row=index)
        if supplied is not None:
            if supplied in explicit_skus:
                raise field_error(
                    "sku", "DUPLICATE_SKU_IN_BATCH", "Duplicate SKU within payload", row=index
                )
            explicit_skus.add(supplied)
        supplied_skus.append(supplied)
        if seen_uploads.intersection(row.staged_upload_ids):
            raise field_error(
                "staged_upload_ids",
                "INVALID_PRODUCT_UPLOAD",
                "An upload cannot belong to two products",
                row=index,
            )
        seen_uploads.update(row.staged_upload_ids)
    snapshots = (
        (
            await db.execute(
                select(Product)
                .options(
                    selectinload(Product.additional_category_links), selectinload(Product.images)
                )
                .where(Product.sku.in_(explicit_skus))
            )
        )
        .scalars()
        .all()
    )
    original_categories = {product.sku: product.category for product in snapshots}
    new_indices = [
        index
        for index, sku in enumerate(supplied_skus)
        if sku is None or sku not in original_categories
    ]
    if prepared_ids is None:
        prepared_ids = await prepare_inventory_products(
            db, len(new_indices), actor_id=admin.id, request_id=request_id
        )
    elif len(prepared_ids) != len(new_indices):
        raise HTTPException(409, detail={"code": "PLAN_STALE"})
    creation_ids = dict(zip(new_indices, prepared_ids, strict=True))
    if not new_indices:
        await lock_pricing_context(db)
    await refresh_product_writer(db, admin)
    names = [row.category for row in body.products] + list(original_categories.values())
    categories = await lock_product_categories(db, names)
    # Resolve every row's category before generating any SKU: an unknown category
    # fails first, and generated SKUs use the resolved name, never raw input. A
    # generated row is always a new product, so its category must be active.
    generated_categories: dict[int, str] = {}
    for index, row in enumerate(body.products):
        if supplied_skus[index] is None:
            generated_categories[index] = category_for_write(
                categories, row.category, row=index
            ).name
        else:
            category_for_write(categories, row.category, allow_inactive=True, row=index)
    # A generated SKU never equals an explicit SKU or another generated SKU of
    # this payload; the same set guards insert-time regeneration below.
    reserved_skus = set(explicit_skus)
    resolved_skus: list[str] = []
    for index, supplied in enumerate(supplied_skus):
        if supplied is None:
            supplied = await _resolve_product_sku(
                db,
                None,
                generated_categories[index],
                row=index,
                exclude=frozenset(reserved_skus),
            )
            reserved_skus.add(supplied)
        resolved_skus.append(supplied)
    # Only explicit SKUs can match stored products: a generated row always
    # inserts, and a concurrent writer taking its SKU surfaces as an insert
    # collision that regenerates instead of updating someone else's product.
    current = (
        (
            await db.execute(
                select(Product)
                .options(
                    selectinload(Product.additional_category_links), selectinload(Product.images)
                )
                .where(
                    Product.sku.in_(
                        explicit_skus
                        | {row["sku"] for row in (reviewed_snapshots or []) if row["sku"]}
                    )
                )
                .order_by(Product.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )
    if reviewed_snapshots is not None:
        await refresh_product_writer(db, admin)
        validate_locked_reviewed_rows(reviewed_snapshots, current)
    by_sku = {product.sku: product for product in current}
    staged = await inspect_uploads(db, actor_user_id=admin.id, upload_ids=sorted(seen_uploads))
    uploads_by_id = {record.id: record for record in staged}
    projections = []
    from app.modules.catalog.pricing import OFFER_FIELDS

    legacy_scalar_fields = {
        "name",
        "category",
        "pack",
        "price",
        "stock",
        "show_stock_to_buyers",
        "price_unit",
        "pieces_per_unit",
        "custom_unit_label",
    } | OFFER_FIELDS
    for index, row in enumerate(body.products):
        resolved_sku = resolved_skus[index]
        product = by_sku.get(resolved_sku) if supplied_skus[index] is not None else None
        if product is not None and (
            resolved_sku not in original_categories
            or product.category != original_categories[resolved_sku]
        ):
            raise field_error(
                "sku",
                "PRODUCT_EDIT_CONFLICT",
                "Product changed during import",
                status=409,
                row=index,
            )
        reviewed_status = (
            reviewed_fields is not None
            and product is not None
            and "active" in reviewed_fields[index]
        )
        restoring = bool(
            reviewed_status and row.active and product is not None and not product.active
        )
        category = category_for_write(
            categories,
            row.category,
            allow_inactive=product is not None
            and (not row.active if reviewed_status else not product.active)
            and product.category == row.category,
            row=index,
        )
        values = row.model_dump(
            exclude={
                "sku",
                "image_url",
                "image_urls",
                "staged_upload_ids",
                "active",
                "additional_category_ids",
                "expected_updated_at",
            }
        )
        provided = (
            reviewed_fields[index]
            if reviewed_fields is not None
            else row.model_fields_set
            if legacy_fields is None
            else legacy_fields[index]
        )
        if product is not None and "stock" not in provided:
            values.pop("stock", None)
        if "low_stock_threshold" not in provided:
            values.pop("low_stock_threshold", None)
        if product is not None and "price_unit" not in row.model_fields_set:
            values.pop("price_unit", None)
        inferred_legacy_count = (
            "price_unit" in row.model_fields_set
            and "pieces_per_unit" not in row.model_fields_set
            and row.price_unit in (*LEGACY_PIECES_PER_UNIT, "each")
            and row.pieces_per_unit is not None
        )
        if (
            product is not None
            and "pieces_per_unit" not in row.model_fields_set
            and not inferred_legacy_count
        ):
            values.pop("pieces_per_unit", None)
        if product is not None and "custom_unit_label" not in row.model_fields_set:
            values.pop("custom_unit_label", None)
            if "price_unit" in row.model_fields_set and row.price_unit != "custom":
                values["custom_unit_label"] = None
        additional_ids_supplied = "additional_category_ids" in row.model_fields_set and (
            (reviewed_fields is None or "additional_category_ids" in reviewed_fields[index])
            and (legacy_fields is None or "additional_category_ids" in legacy_fields[index])
        )
        existing_additional_ids = (
            {link.category_id for link in product.additional_category_links}
            if product is not None
            else set()
        )
        category_names_by_id = {item.id: item.name for item in categories.values()}
        primary_changed = (
            product is not None and category.name.casefold() != product.category.casefold()
        )
        if additional_ids_supplied or primary_changed or product is None:
            selected_ids = (
                row.additional_category_ids
                if additional_ids_supplied
                else [
                    category_id
                    for category_id in existing_additional_ids
                    if category_names_by_id[category_id].casefold() != category.name.casefold()
                ]
                if primary_changed
                else []
            )
            selected_additional_categories = validate_additional_categories(
                categories,
                selected_ids,
                category.name,
                existing_ids=existing_additional_ids,
                allow_existing_inactive=product is not None
                and not (row.active if reviewed_status else product.active),
                row=index,
            )
        else:
            selected_additional_categories = None
            if restoring and product is not None:
                validate_additional_categories(
                    categories, sorted(existing_additional_ids), category.name, row=index
                )
        include_gallery = True
        if legacy_fields is not None and product is not None:
            provided = legacy_fields[index]
            if "price_unit" in row.model_fields_set and row.price_unit != "custom":
                provided = provided | {"custom_unit_label"}
            values = {
                key: value
                for key, value in values.items()
                if key in legacy_scalar_fields
                and key in provided
                or key in {"description", "localized"}
                and key in provided
                and bool(value)
                and (
                    key != "localized"
                    or any(any(text for text in fields.values()) for fields in value.values())
                )
            }
            include_gallery = bool(row.image_url or row.image_urls)
        if reviewed_fields is not None and product is not None:
            selected_fields = reviewed_fields[index]
            values = {key: value for key, value in values.items() if key in selected_fields}
            if "active" in selected_fields:
                values["active"] = row.active
            include_gallery = False
        for field in OFFER_FIELDS - row.model_fields_set:
            values.pop(field, None)
        if "category" in values:
            values["category"] = category.name
        if values.get("offer_price") is not None and "old_price" not in row.model_fields_set:
            values.pop("old_price", None)
        if product is None:
            if row.expected_updated_at is not None:
                raise field_error(
                    "expected_updated_at",
                    "UNEXPECTED_EDIT_PRECONDITION",
                    "An edit precondition is valid only when updating an existing product",
                    row=index,
                )
            validate_new_selling_unit(row, require_count=True, validate=True)
        elif row.expected_updated_at is not None:
            require_edit_precondition(product, row.expected_updated_at, required=False)
        previous_basis = (
            (product.price_unit, product.pieces_per_unit, product.custom_unit_label)
            if product is not None
            else None
        )
        projected_basis = (
            (
                values.get("price_unit", product.price_unit),
                values.get("pieces_per_unit", product.pieces_per_unit),
                values.get("custom_unit_label", product.custom_unit_label),
            )
            if product is not None
            else None
        )
        if product is not None and projected_basis != previous_basis:
            require_edit_precondition(product, row.expected_updated_at)
        validate_projected_product(values, previous=product, row=index)
        if restoring and product is not None:
            validate_projected_product(
                {
                    **values,
                    "minimum_order": values.get("minimum_order", product.minimum_order),
                    "max_quantity": values.get("max_quantity", product.max_quantity),
                },
                previous=product,
                row=index,
            )
            if (
                not product.sku.strip()
                or not str(values.get("name", product.name)).strip()
                or values.get("price", product.price) <= 0
            ):
                raise HTTPException(422, detail={"code": "PRODUCT_NOT_READY_FOR_RESTORE"})
        if product is not None:
            await guard_inventory_unit_change(db, product, values)
        records = [uploads_by_id[identifier] for identifier in dict.fromkeys(row.staged_upload_ids)]
        image_urls = (
            normalized_image_urls(
                [*row.image_urls, *[record.public_url for record in records]], row.image_url
            )
            if include_gallery
            else None
        )
        projections.append(
            (
                resolved_sku,
                row,
                product,
                values,
                records,
                image_urls,
                selected_additional_categories,
            )
        )
    for _, row, product, values, records, image_urls, selected_categories in projections:
        permission_projection = dict(values)
        if selected_categories is not None:
            permission_projection["additional_category_ids"] = [
                item.id for item in selected_categories
            ]
        if image_urls is not None:
            permission_projection["image_urls"] = image_urls
        if records:
            permission_projection["staged_upload_ids"] = row.staged_upload_ids
        await authorize_product_changes(db, admin, permission_projection, product)
    commercial_before = [
        product_pricing_state(item[2]) if item[2] is not None else None for item in projections
    ]
    image_rows: dict[str, int] = {}
    for row_index, (_, _, _, _, _, gallery, _) in enumerate(projections):
        for url in gallery or []:
            image_rows.setdefault(url, row_index)
    await lock_gallery_objects(db, list(image_rows), row_by_url=image_rows)
    created = updated = 0
    current_index = 0
    stored_generated: list[tuple[int, str]] = []
    try:
        for current_index, (
            resolved_sku,
            row,
            product,
            values,
            records,
            image_urls,
            selected_additional_categories,
        ) in enumerate(projections):
            is_new_product = product is None
            previous_active = product.active if product is not None else None
            previous_unit_state = (
                {
                    "price_unit": product.price_unit,
                    "pieces_per_unit": product.pieces_per_unit,
                    "custom_unit_label": product.custom_unit_label,
                    "price": str(product.price),
                    "stock": product.stock,
                }
                if product is not None
                else None
            )
            before_offer = (
                {
                    key: str(getattr(product, key, None))
                    for key in (*OFFER_FIELDS, "price", "old_price")
                }
                if product is not None
                else None
            )
            if product is None:
                product = Product(
                    id=creation_ids[current_index],
                    sku=resolved_sku,
                    active=row.active,
                    image_url=image_urls[0] if image_urls else None,
                    **values,
                )
                previous_category_ids = []
                if selected_additional_categories is not None:
                    _, new_category_ids = sync_additional_categories(
                        product, selected_additional_categories
                    )
                else:
                    new_category_ids = []
                if supplied_skus[current_index] is None:
                    # Savepoint-per-attempt retry: a collision regenerates only
                    # this row's SKU while the batch and its locks stay intact.
                    stored_sku = await _insert_generated_product(
                        db,
                        product,
                        request_id=request_id,
                        row=current_index,
                        reserved_skus=reserved_skus,
                        actor_user_id=admin.id,
                    )
                    reserved_skus.add(stored_sku)
                    stored_generated.append((current_index, stored_sku))
                else:
                    db.add(product)
                    await db.flush()
                await initialize_inventory_product(
                    db, product.id, actor_id=admin.id, request_id=request_id
                )
                await db.refresh(product, attribute_names=["additional_category_links"])
                created += 1
            else:
                previous_category_ids = sorted(
                    link.category_id for link in product.additional_category_links
                )
                if selling_unit_changed(product, values):
                    product.inventory_unit_version = (product.inventory_unit_version or 1) + 1
                for field, value in values.items():
                    setattr(product, field, value)
                if selected_additional_categories is not None:
                    _, new_category_ids = sync_additional_categories(
                        product, selected_additional_categories
                    )
                else:
                    new_category_ids = previous_category_ids
                updated += 1
                product.updated_at = func.clock_timestamp()
            if (
                reviewed_fields is not None
                and previous_active is not None
                and product.active != previous_active
            ):
                await record_audit_event(
                    db,
                    event_type="product_restored" if product.active else "product_archived",
                    actor_id=admin.id,
                    target_type="product",
                    target_id=_product_audit_target_id(product),
                    previous={"active": previous_active},
                    new={"sku": product.sku, "active": product.active},
                    request_id=request_id,
                )
            current_unit_state = {
                "price_unit": product.price_unit,
                "pieces_per_unit": product.pieces_per_unit,
                "custom_unit_label": product.custom_unit_label,
                "price": str(product.price),
                "stock": product.stock,
            }
            if (
                previous_unit_state is None
                and product.price_unit != "each"
                or previous_unit_state is not None
                and any(
                    previous_unit_state.get(key) != current_unit_state.get(key)
                    for key in ("price_unit", "pieces_per_unit", "custom_unit_label")
                )
            ):
                await record_audit_event(
                    db,
                    event_type=(
                        "product_price_unit_created"
                        if is_new_product
                        else "product_price_unit_changed"
                    ),
                    actor_id=admin.id,
                    target_type="product",
                    target_id=_product_audit_target_id(product),
                    previous=previous_unit_state,
                    new=current_unit_state,
                    request_id=request_id,
                )
            if OFFER_FIELDS.intersection(values):
                await record_audit_event(
                    db,
                    event_type="product_offer_updated",
                    actor_id=admin.id,
                    target_type="product",
                    target_id=_product_audit_target_id(product),
                    previous=before_offer,
                    new={
                        key: str(getattr(product, key, None))
                        for key in (*OFFER_FIELDS, "price", "old_price")
                    },
                    request_id=request_id,
                )
            if previous_category_ids != new_category_ids:
                await record_audit_event(
                    db,
                    event_type="product_additional_categories_updated",
                    actor_id=admin.id,
                    target_type="product",
                    target_id=_product_audit_target_id(product),
                    previous={"additional_category_ids": previous_category_ids},
                    new={"additional_category_ids": new_category_ids},
                    request_id=request_id,
                )
            await claim_uploads(
                db,
                actor_user_id=admin.id,
                product=product,
                upload_ids=row.staged_upload_ids,
                records=records,
            )
            if image_urls is not None:
                await sync_product_images(db, product, image_urls, lifecycle_locked=True)
        if any(
            before is None or product_pricing_state(item[2]) != before
            for before, item in zip(commercial_before, projections, strict=True)
        ):
            await bump_pricing_revision(db)
        await record_audit_event(
            db,
            event_type="product_bulk_import",
            actor_id=admin.id,
            target_type="product",
            new={"created": created, "updated": updated},
            request_id=request_id,
        )
        await db.flush()
    except IntegrityError as error:
        # Generated rows resolve their own collisions above, so a SKU collision
        # here is an explicit SKU racing a concurrent writer: no retry.
        if reviewed_fields is None:
            await db.rollback()
        if is_sku_collision(error):
            if reviewed_fields is not None:
                raise HTTPException(409, detail={"code": "PLAN_STALE"}) from error
            raise field_error(
                "sku", "SKU_ALREADY_EXISTS", "SKU already exists", status=409, row=current_index
            ) from error
        raise
    for row_index, stored_sku in stored_generated:
        log_event(
            action="product.sku_generated",
            status=200,
            level="INFO",
            status_code=200,
            message="Generated a unique product SKU",
            component="products",
            actor_user_id=admin.id,
            sku=stored_sku,
            category=generated_categories[row_index],
            row=row_index,
            request_id=request_id,
        )
    record_catalog_completion(
        db, "product.bulk.completed", request_id, created=created, updated=updated
    )
    return {"ok": True, "created": created, "updated": updated}

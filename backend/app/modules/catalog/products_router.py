"""Product catalog and admin product management (spec §7.1, §13).

- Public (session-scoped) paginated catalog: GET /api/catalog, GET /api/catalog/{product_id}
- Admin CRUD with explicit method semantics: POST create, PATCH partial, PUT replace
- Bulk upsert with validate-before-execute semantics and per-row errors (§13.5)

Legacy `/api/admin/catalog` endpoints remain in routers/catalog.py for
frontend compatibility until the UI migrates.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import String, cast, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.modules.catalog.image_enhancement import (
    ImageEnhancementError,
    enhancement_status,
    enqueue_product_images,
    review_product_images,
)
from app.modules.catalog.models import (
    Product,
    ProductCategory,
    ProductImage,
    ProductImageEnhancement,
)
from app.modules.catalog.service import (
    best_seller_ids,
    discount_percent,
    invalidate_catalog_caches,
    is_new_product,
    list_catalog_products,
    normalized_image_urls,
    require_active_category,
    sync_product_images,
)
from app.modules.catalog.uploads import claim_uploads
from app.platform.auth.access import require_active_user, require_catalog_manager
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_db
from app.platform.database.pagination import page_params
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import get_runtime_value, get_runtime_values

catalog_router = APIRouter(prefix="/api/v1/catalog", tags=["catalog"])
admin_products_router = APIRouter(prefix="/api/v1/admin/products", tags=["admin-products"])
admin_product_bulk_router = APIRouter(prefix="/api/v1/admin/products", tags=["admin-products"])
admin_categories_router = APIRouter(prefix="/api/v1/admin/categories", tags=["admin-categories"])

SORTABLE_FIELDS = {"price", "name", "created_at", "featured_rank"}


def _ensure_stock_covers_reservations(product: Product, requested_stock: int | None) -> None:
    if requested_stock is None or requested_stock >= product.reserved_stock:
        return
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "STOCK_BELOW_RESERVED",
            "message": "Stock cannot be lower than units already reserved for open orders",
            "stock": requested_stock,
            "reservedStock": product.reserved_stock,
        },
    )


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
        price: Decimal
        oldPrice: Decimal | None = None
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
) -> dict[str, Any]:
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
        "price": product.price,
        "oldPrice": product.old_price,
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
        "discountPercent": discount_percent(product.old_price, product.price),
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
    db: Annotated[AsyncSession, Depends(get_db)],
    _user: Annotated[AuthenticatedUser, Depends(require_active_user)],
    page: int = 1,
    limit: Annotated[int, Query(ge=1, le=10)] = 10,
    search: str | None = None,
    category: str | None = None,
    on_offer: bool | None = None,
    in_stock: bool | None = None,
    sort: str = "featured_rank",
) -> dict[str, Any]:
    runtime_values = await get_runtime_values(db)
    enable_inventory = bool(runtime_values.get("enable_inventory", False))
    offset, limit = page_params(page, limit)
    active_category = (
        select(ProductCategory.id)
        .where(
            ProductCategory.name == Product.category,
            ProductCategory.active.is_(True),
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
        category_search = (
            select(ProductCategory.id)
            .where(
                ProductCategory.name == Product.category,
                cast(ProductCategory.localized, String).ilike(f"%{search.strip()}%"),
            )
            .exists()
        )
        conditions.append(
            or_(
                Product.name.ilike(f"%{search}%"),
                Product.sku.ilike(f"%{search}%"),
                cast(Product.localized, String).ilike(f"%{search}%"),
                category_search,
            )
        )
    if category:
        conditions.append(Product.category == category)
    if on_offer is True:
        conditions.append(Product.old_price.is_not(None))
    if in_stock is True and enable_inventory:
        conditions.append(Product.stock > Product.reserved_stock)
    if conditions:
        query = query.where(*conditions)
        count_query = count_query.where(*conditions)

    descending = sort.startswith("-")
    sort_field = sort.lstrip("-")
    if sort_field not in SORTABLE_FIELDS:
        raise HTTPException(status_code=422, detail=f"Unsupported sort field '{sort_field}'")
    sort_column = getattr(Product, sort_field)
    query = query.order_by(sort_column.desc() if descending else sort_column.asc())

    total = (await db.execute(count_query)).scalar_one()
    result = await db.execute(query.offset(offset).limit(limit))
    records = result.scalars().all()
    category_localized: dict[str, dict[str, str]] = {}
    if records:
        category_records = (
            await db.execute(
                select(ProductCategory.name, ProductCategory.localized).where(
                    ProductCategory.active.is_(True)
                )
            )
        ).all()
        category_localized = {name: localized for name, localized in category_records if localized}
    best_sellers = await best_seller_ids(db) if records else set()
    items = [
        _product_row(
            product,
            category_localized,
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
    db: Annotated[AsyncSession, Depends(get_db)],
    _user: Annotated[AuthenticatedUser, Depends(require_active_user)],
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 24,
    search: str | None = None,
    category: str | None = None,
    on_offer: bool | None = None,
    in_stock: bool | None = None,
    sort: str = "featured_rank",
    include_facets: bool | None = None,
) -> CatalogPageResponse:
    enable_inventory = bool(
        await get_runtime_value(db, "enable_inventory", settings.enable_inventory)
    )
    items, next_cursor, total_count, metadata = await list_catalog_products(
        db=db,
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
        products=typed_items,
        items=typed_items,
        nextCursor=next_cursor,
        limit=limit,
        totalCount=total_count,
        hasMore=next_cursor is not None,
        facets=metadata,
    )


@catalog_router.get("/categories")
async def list_catalog_categories(
    db: Annotated[AsyncSession, Depends(get_db)],
    _user: Annotated[AuthenticatedUser, Depends(require_active_user)],
) -> list[dict[str, Any]]:
    categories = (
        (
            await db.execute(
                select(ProductCategory)
                .where(ProductCategory.active.is_(True))
                .order_by(ProductCategory.sort_order, ProductCategory.name)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": category.id,
            "name": category.name,
            "localized": category.localized,
            "sortOrder": category.sort_order,
        }
        for category in categories
    ]


class CategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    sort_order: int = Field(default=100, ge=0, le=10000)
    localized: dict[str, str] | None = None

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class CategoryPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    sort_order: int | None = Field(default=None, ge=0, le=10000)
    active: bool | None = None
    localized: dict[str, str] | None = None

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


@admin_categories_router.get("")
async def list_admin_categories(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> list[dict[str, Any]]:
    categories = (
        (
            await db.execute(
                select(ProductCategory).order_by(ProductCategory.sort_order, ProductCategory.name)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": category.id,
            "name": category.name,
            "localized": category.localized,
            "sortOrder": category.sort_order,
            "active": category.active,
        }
        for category in categories
    ]


@admin_categories_router.post("", status_code=status.HTTP_201_CREATED)
async def create_category(
    body: CategoryCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    name = body.name.strip()
    existing = (
        await db.execute(
            select(ProductCategory).where(func.lower(ProductCategory.name) == name.lower())
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="CATEGORY_ALREADY_EXISTS")
    category = ProductCategory(
        name=name, localized=body.localized, sort_order=body.sort_order, active=True
    )
    db.add(category)
    await db.flush()
    invalidate_catalog_caches()
    return {
        "ok": True,
        "category": {
            "id": category.id,
            "name": category.name,
            "localized": category.localized,
            "sortOrder": category.sort_order,
            "active": True,
        },
    }


@admin_categories_router.patch("/{category_id}")
async def patch_category(
    category_id: int,
    body: CategoryPatch,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    category = (
        await db.execute(
            select(ProductCategory).where(ProductCategory.id == category_id).with_for_update()
        )
    ).scalar_one_or_none()
    if category is None:
        raise HTTPException(status_code=404, detail="Category not found")
    updates = body.model_dump(exclude_unset=True)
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
                        Product.category == category.name,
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
    invalidate_catalog_caches()
    return {"ok": True}


@catalog_router.get("/{product_id}")
async def catalog_detail(
    product_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    _user: Annotated[AuthenticatedUser, Depends(require_active_user)],
) -> dict[str, Any]:
    runtime_values = await get_runtime_values(db)
    active_category = (
        select(ProductCategory.id)
        .where(
            ProductCategory.name == Product.category,
            ProductCategory.active.is_(True),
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
                ProductCategory.active.is_(True)
            )
        )
    ).all()
    category_localized = {name: localized for name, localized in category_records if localized}
    best_sellers = await best_seller_ids(db)
    return _product_row(
        product,
        category_localized,
        enable_inventory=bool(runtime_values.get("enable_inventory", False)),
        merchandising_badge=(
            "best_seller"
            if product.id in best_sellers
            else "new"
            if is_new_product(product.created_at)
            else None
        ),
    )


class ProductCreate(BaseModel):
    sku: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=180)
    description: str = Field(default="", max_length=10000)
    category: str = Field(min_length=1, max_length=100)
    pack: str = Field(default="", max_length=120)
    price: Decimal = Field(gt=0, max_digits=14, decimal_places=2)
    old_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    image_url: str | None = None
    image_urls: list[str] = Field(default_factory=list, max_length=12)
    staged_upload_ids: list[str] = Field(default_factory=list, max_length=12)
    badge: str | None = Field(default=None, max_length=40)
    minimum_order: int = Field(default=1, ge=1)
    order_increment: int = Field(default=1, ge=1)
    max_quantity: int | None = Field(default=None, ge=1)
    stock: int = Field(default=0, ge=0)
    featured_rank: int = Field(default=100, ge=0)
    show_stock_to_buyers: bool = False
    active: bool = True
    localized: dict[str, dict[str, str]] | None = None

    @field_validator("sku", "name", "description", "category", "pack", mode="before")
    @classmethod
    def trim_required_strings(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_image_count(self) -> "ProductCreate":
        explicit_urls = list(
            dict.fromkeys(
                url.strip() for url in [self.image_url, *self.image_urls] if url and url.strip()
            )
        )
        if len(explicit_urls) + len(set(self.staged_upload_ids)) > 12:
            raise ValueError("A product supports no more than 12 images")
        return self


class ProductPatch(BaseModel):
    expected_updated_at: datetime | None = None
    name: str | None = Field(default=None, min_length=1, max_length=180)
    description: str | None = Field(default=None, max_length=10000)
    category: str | None = Field(default=None, min_length=1, max_length=100)
    pack: str | None = Field(default=None, max_length=120)
    price: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    old_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    image_url: str | None = None
    image_urls: list[str] | None = Field(default=None, max_length=12)
    staged_upload_ids: list[str] = Field(default_factory=list, max_length=12)
    badge: str | None = Field(default=None, max_length=40)
    minimum_order: int | None = Field(default=None, ge=1)
    order_increment: int | None = Field(default=None, ge=1)
    max_quantity: int | None = Field(default=None, ge=1)
    stock: int | None = Field(default=None, ge=0)
    featured_rank: int | None = Field(default=None, ge=0)
    show_stock_to_buyers: bool | None = None
    localized: dict[str, dict[str, str]] | None = None

    @field_validator("name", "description", "category", "pack", mode="before")
    @classmethod
    def trim_optional_strings(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_image_count(self) -> "ProductPatch":
        explicit_urls = list(
            dict.fromkeys(
                url.strip()
                for url in [self.image_url, *(self.image_urls or [])]
                if url and url.strip()
            )
        )
        if len(explicit_urls) + len(set(self.staged_upload_ids)) > 12:
            raise ValueError("A product supports no more than 12 images")
        return self


class ProductStatusUpdate(BaseModel):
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
    show_stock = getattr(product, "show_stock_to_buyers", False)
    return {
        "id": product.id,
        "sku": product.sku,
        "name": product.name,
        "description": getattr(product, "description", "") or "",
        "localized": product.localized,
        "category": product.category,
        "pack": product.pack,
        "price": product.price,
        "oldPrice": product.old_price,
        "stock": product.stock,
        "reservedStock": product.reserved_stock,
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


@admin_products_router.get("")
async def list_admin_products(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
    page: Annotated[int, Query(ge=1)] = 1,
    limit: Annotated[int, Query(ge=10, le=10)] = 10,
    search: str | None = None,
    category: str | None = None,
    in_stock: bool | None = None,
    activity: Literal["active", "archived", "all"] = "active",
) -> dict[str, Any]:
    conditions = []
    cleaned_search = " ".join((search or "").strip().split())
    if cleaned_search:
        pattern = f"%{cleaned_search}%"
        conditions.append(
            or_(
                Product.sku.ilike(pattern),
                Product.name.ilike(pattern),
                Product.category.ilike(pattern),
                Product.pack.ilike(pattern),
            )
        )
    if category:
        conditions.append(Product.category == category)
    if in_stock:
        conditions.append(Product.stock > 0)
    if activity == "active":
        conditions.append(Product.active.is_(True))
    elif activity == "archived":
        conditions.append(Product.active.is_(False))

    count_query = select(func.count()).select_from(Product).where(*conditions)
    query = (
        select(Product)
        .options(selectinload(Product.images).selectinload(ProductImage.enhancement))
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


@admin_products_router.get("/sku-availability")
async def sku_availability(
    sku: Annotated[str, Query(min_length=1, max_length=60)],
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, bool]:
    normalized_sku = sku.strip()
    if not normalized_sku:
        raise HTTPException(status_code=422, detail="SKU_REQUIRED")
    existing = (
        await db.execute(select(Product.id).where(Product.sku == normalized_sku))
    ).scalar_one_or_none()
    return {"available": existing is None}


@admin_products_router.get("/{product_id}")
async def get_admin_product(
    product_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    return _product_out(await _get_product_or_404(db, product_id))


@admin_products_router.post("", status_code=status.HTTP_201_CREATED)
async def create_product(
    body: ProductCreate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    request_id = request.headers.get("x-request-id")
    log_event(
        action="product.create.started",
        status=200,
        level="INFO",
        status_code=200,
        message="Creating product",
        component="products",
        actor_user_id=admin.id,
        sku=body.sku,
        request_id=request_id,
    )
    category = await require_active_category(db, body.category)
    existing = (
        await db.execute(select(Product).where(Product.sku == body.sku))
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
            sku=body.sku,
            request_id=request_id,
            outcome="failure",
        )
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS")
    product = Product(
        sku=body.sku,
        name=body.name,
        description=body.description,
        category=category.name,
        pack=body.pack,
        price=body.price,
        old_price=body.old_price,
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
    db.add(product)
    try:
        await db.flush()
    except IntegrityError as error:
        await db.rollback()
        log_event(
            action="product.create.failed",
            status=409,
            level="WARN",
            status_code=409,
            message="Product creation failed due to race condition",
            component="products",
            actor_user_id=admin.id,
            sku=body.sku,
            request_id=request_id,
            error=str(error),
            outcome="failure",
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="SKU_ALREADY_EXISTS",
        ) from error
    staged_urls = await claim_uploads(
        db,
        actor_user_id=admin.id,
        product=product,
        upload_ids=body.staged_upload_ids,
    )
    image_urls = normalized_image_urls([*body.image_urls, *staged_urls], body.image_url)
    await sync_product_images(db, product, image_urls)
    await record_audit_event(
        db,
        event_type="product_created",
        actor_id=admin.id,
        target_type="product",
        target_id=product.sku,
        new={"name": body.name, "price": str(body.price)},
        request_id=request.headers.get("x-request-id"),
    )
    log_event(
        action="product.created",
        status=200,
        level="INFO",
        status_code=200,
        message="Product created",
        component="products",
        actor_user_id=admin.id,
        product_id=product.id,
        sku=product.sku,
        request_id=request_id,
    )
    await _refresh_product_timestamp(db, product)
    return {"ok": True, "product": _product_out(product)}


async def _get_product_or_404(
    db: AsyncSession, product_id: int, *, for_update: bool = False
) -> Product:
    query = (
        select(Product)
        .options(selectinload(Product.images).selectinload(ProductImage.enhancement))
        .where(Product.id == product_id)
    )
    if for_update:
        query = query.with_for_update().execution_options(populate_existing=True)
    product = (await db.execute(query)).scalar_one_or_none()
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found")
    return product


async def _refresh_product_timestamp(db: AsyncSession, product: Product) -> None:
    """Load the server-maintained timestamp before serializing an async ORM object."""
    await db.refresh(product, attribute_names=["updated_at"])


@admin_products_router.patch("/{product_id}")
async def patch_product(
    product_id: int,
    body: ProductPatch,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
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
    product_snapshot = await _get_product_or_404(db, product_id)
    original_category_name = product_snapshot.category
    updates = body.model_dump(exclude_unset=True)
    if not updates:
        log_event(
            action="product.update.failed",
            status=422,
            level="WARN",
            status_code=422,
            message="Product update rejected with empty mutation",
            component="products",
            actor_user_id=admin.id,
            product_id=product_id,
            request_id=request_id,
            outcome="failure",
        )
        raise HTTPException(status_code=422, detail="No fields provided")
    expected_updated_at = updates.pop("expected_updated_at", None)
    target_category_name = updates.get("category") or original_category_name
    final_active = bool(updates.get("active", product_snapshot.active))
    category = await require_active_category(
        db,
        target_category_name,
        allow_existing_name=original_category_name if not final_active else None,
    )
    # Category rows are always locked before product rows, matching category
    # rename/deactivation and avoiding a product→category deadlock cycle.
    product = await _get_product_or_404(db, product_id, for_update=True)
    _ensure_stock_covers_reservations(product, updates.get("stock"))
    if product.category != original_category_name:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="PRODUCT_EDIT_CONFLICT",
        )
    if expected_updated_at is not None and product.updated_at != expected_updated_at:
        log_event(
            action="product.update.failed",
            status=409,
            level="WARN",
            status_code=409,
            message="Product edit conflict",
            component="products",
            actor_user_id=admin.id,
            product_id=product_id,
            request_id=request_id,
            outcome="failure",
        )
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="PRODUCT_EDIT_CONFLICT")
    requested_image_urls = updates.pop("image_urls", None)
    staged_upload_ids = updates.pop("staged_upload_ids", [])
    if "category" in updates and updates["category"]:
        updates["category"] = category.name
    previous = {field: getattr(product, field) for field in updates}
    price_changed = "price" in updates and updates["price"] != product.price
    for field, value in updates.items():
        setattr(product, field, value)
    staged_urls = await claim_uploads(
        db,
        actor_user_id=admin.id,
        product=product,
        upload_ids=staged_upload_ids,
    )
    if requested_image_urls is not None or "image_url" in updates or staged_urls:
        if requested_image_urls is not None:
            base_image_urls = requested_image_urls
        elif staged_urls:
            base_image_urls = product.image_urls
        else:
            base_image_urls = []
        raw_image_urls = [updates.get("image_url"), *base_image_urls, *staged_urls]
        unique_image_urls = list(
            dict.fromkeys(url.strip() for url in raw_image_urls if url and url.strip())
        )
        if len(unique_image_urls) > 12:
            log_event(
                action="product.update.failed",
                status=422,
                level="WARN",
                status_code=422,
                message="Product image limit exceeded",
                component="products",
                actor_user_id=admin.id,
                product_id=product.id,
                request_id=request_id,
                image_count=len(unique_image_urls),
                outcome="failure",
            )
            raise HTTPException(status_code=422, detail="TOO_MANY_PRODUCT_IMAGES")
        await sync_product_images(
            db,
            product,
            normalized_image_urls([*base_image_urls, *staged_urls], updates.get("image_url")),
        )
    await record_audit_event(
        db,
        event_type="price_changed" if price_changed else "product_updated",
        actor_id=admin.id,
        target_type="product",
        target_id=product.sku,
        previous={k: str(v) for k, v in previous.items()},
        new={k: str(v) for k, v in updates.items()},
        request_id=request.headers.get("x-request-id"),
    )
    await db.flush()
    log_event(
        action="product.updated",
        status=200,
        level="INFO",
        status_code=200,
        message="Product updated",
        component="products",
        actor_user_id=admin.id,
        product_id=product.id,
        request_id=request_id,
    )
    await _refresh_product_timestamp(db, product)
    return {"ok": True, "product": _product_out(product)}


@admin_products_router.patch("/{product_id}/status")
async def update_product_status(
    product_id: int,
    body: ProductStatusUpdate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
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
    product = await _get_product_or_404(db, product_id, for_update=True)
    has_required_identity = True
    if body.active:
        await require_active_category(db, product.category)
        has_required_identity = all(
            value and value.strip() for value in (product.sku, product.name)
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
    await record_audit_event(
        db,
        event_type="product_restored" if body.active else "product_archived",
        actor_id=admin.id,
        target_type="product",
        target_id=product.sku,
        previous={"active": previous_active},
        new={"active": body.active},
        reason=body.reason.strip() if body.reason else None,
        request_id=request.headers.get("x-request-id"),
    )
    log_event(
        action="product.updated_status",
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
    await _refresh_product_timestamp(db, product)
    return {"ok": True, "product": _product_out(product)}


@admin_products_router.put("/{product_id}")
async def replace_product(
    product_id: int,
    body: ProductCreate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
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
    product = await _get_product_or_404(db, product_id)
    category = await require_active_category(
        db,
        body.category,
        allow_existing_name=product.category if not product.active else None,
    )
    if body.sku != product.sku:
        conflict = (
            await db.execute(select(Product).where(Product.sku == body.sku))
        ).scalar_one_or_none()
        if conflict is not None and conflict.id != product.id:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS")
    _ensure_stock_covers_reservations(product, body.stock)
    previous = {"sku": product.sku, "name": product.name, "price": str(product.price)}
    product.sku = body.sku
    product.name = body.name
    product.description = body.description
    product.category = category.name
    product.pack = body.pack
    product.price = body.price
    product.old_price = body.old_price
    product.image_url = body.image_url
    product.badge = body.badge
    product.minimum_order = body.minimum_order
    product.order_increment = body.order_increment
    product.max_quantity = body.max_quantity
    product.stock = body.stock
    product.featured_rank = body.featured_rank
    product.show_stock_to_buyers = body.show_stock_to_buyers
    # Archival is controlled exclusively by PATCH /status so replacement
    # cannot silently restore an archived record without an audited decision.
    staged_urls = await claim_uploads(
        db,
        actor_user_id=admin.id,
        product=product,
        upload_ids=body.staged_upload_ids,
    )
    await sync_product_images(
        db, product, normalized_image_urls([*body.image_urls, *staged_urls], body.image_url)
    )
    await record_audit_event(
        db,
        event_type="product_replaced",
        actor_id=admin.id,
        target_type="product",
        target_id=product.sku,
        previous=previous,
        new={"name": body.name, "price": str(body.price)},
        request_id=request.headers.get("x-request-id"),
    )
    log_event(
        action="product.replaced",
        status=200,
        level="INFO",
        status_code=200,
        message="Product replaced",
        component="products",
        actor_user_id=admin.id,
        product_id=product.id,
        request_id=request_id,
    )
    await _refresh_product_timestamp(db, product)
    return {"ok": True, "product": _product_out(product)}


class ImageEnhancementRequest(BaseModel):
    image_ids: list[int] | None = Field(default=None, min_length=1, max_length=12)
    force: bool = False


@admin_products_router.post("/{product_id}/image-enhancements")
async def queue_image_enhancements(
    product_id: int,
    body: ImageEnhancementRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    product = await _get_product_or_404(db, product_id)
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
    queued = await enqueue_product_images(
        db,
        product_id,
        image_ids=selected_ids,
        force=body.force,
        requested_by=admin.id,
    )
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
        "message": "Image enhancement queued. You will be notified when it is ready for review.",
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
    db: Annotated[AsyncSession, Depends(get_db)],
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
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    await _get_product_or_404(db, product_id)
    return {"items": await enhancement_status(db, product_id)}


class BulkProductsRequest(BaseModel):
    products: list[ProductCreate] = Field(min_length=1, max_length=5000)


@admin_product_bulk_router.post("/bulk-upsert")
async def bulk_upsert(
    body: BulkProductsRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    """Validate-before-execute bulk import (§13.5): any invalid row aborts with
    per-row errors and no writes are performed."""
    errors: list[dict[str, Any]] = []
    seen_skus: dict[str, int] = {}
    for index, row in enumerate(body.products):
        if row.sku in seen_skus:
            errors.append(
                {
                    "row": index,
                    "field": "sku",
                    "error": f"Duplicate SKU '{row.sku}' within payload (first at row {seen_skus[row.sku]})",
                }
            )
        else:
            seen_skus[row.sku] = index
    if errors:
        raise HTTPException(
            status_code=422, detail={"message": "Validation failed", "errors": errors}
        )

    existing_result = await db.execute(
        select(Product)
        .where(Product.sku.in_([row.sku for row in body.products]))
        .order_by(Product.id)
        .with_for_update()
    )
    by_sku = {product.sku: product for product in existing_result.scalars().all()}

    category_names = {row.category.lower(): row.category for row in body.products}
    category_records = (
        (
            await db.execute(
                select(ProductCategory).where(
                    func.lower(ProductCategory.name).in_(list(category_names))
                )
            )
        )
        .scalars()
        .all()
    )
    category_by_name = {category.name.lower(): category for category in category_records}
    for index, row in enumerate(body.products):
        category = category_by_name.get(row.category.lower())
        existing_product = by_sku.get(row.sku)
        retaining_existing = (
            existing_product is not None
            and existing_product.category.lower() == row.category.lower()
        )
        if category is None:
            errors.append({"row": index, "field": "category", "error": "Category does not exist"})
        elif not category.active and not retaining_existing:
            errors.append({"row": index, "field": "category", "error": "Category is inactive"})
    if errors:
        raise HTTPException(
            status_code=422, detail={"message": "Validation failed", "errors": errors}
        )

    for row in body.products:
        existing_product = by_sku.get(row.sku)
        if existing_product is not None:
            _ensure_stock_covers_reservations(existing_product, row.stock)

    created = 0
    updated = 0
    for row in body.products:
        product = by_sku.get(row.sku)
        category = category_by_name[row.category.lower()]
        if product is None:
            product = Product(
                sku=row.sku,
                name=row.name,
                category=category.name,
                pack=row.pack,
                price=row.price,
                old_price=row.old_price,
                image_url=row.image_url,
                badge=row.badge,
                minimum_order=row.minimum_order,
                order_increment=row.order_increment,
                max_quantity=row.max_quantity,
                stock=row.stock,
                featured_rank=row.featured_rank,
                show_stock_to_buyers=row.show_stock_to_buyers,
                active=row.active,
                localized=row.localized,
            )
            db.add(product)
            await db.flush()
            staged_urls = await claim_uploads(
                db,
                actor_user_id=admin.id,
                product=product,
                upload_ids=row.staged_upload_ids,
            )
            await sync_product_images(
                db,
                product,
                normalized_image_urls([*row.image_urls, *staged_urls], row.image_url),
            )
            created += 1
        else:
            product.name = row.name
            product.category = category.name
            product.pack = row.pack
            product.localized = row.localized
            product.price = row.price
            product.old_price = row.old_price
            product.image_url = row.image_url
            product.badge = row.badge
            product.minimum_order = row.minimum_order
            product.order_increment = row.order_increment
            product.max_quantity = row.max_quantity
            product.stock = row.stock
            product.featured_rank = row.featured_rank
            product.show_stock_to_buyers = row.show_stock_to_buyers
            staged_urls = await claim_uploads(
                db,
                actor_user_id=admin.id,
                product=product,
                upload_ids=row.staged_upload_ids,
            )
            await sync_product_images(
                db,
                product,
                normalized_image_urls([*row.image_urls, *staged_urls], row.image_url),
            )
            updated += 1
    await record_audit_event(
        db,
        event_type="product_bulk_import",
        actor_id=admin.id,
        target_type="product",
        new={"created": created, "updated": updated},
        request_id=request.headers.get("x-request-id"),
    )
    return {"ok": True, "created": created, "updated": updated}

from __future__ import annotations

"""Product catalog and admin product management (spec §7.1, §13).

- Public (session-scoped) paginated catalog: GET /api/catalog, GET /api/catalog/{product_id}
- Admin CRUD with explicit method semantics: POST create, PATCH partial, PUT replace
- Bulk upsert with validate-before-execute semantics and per-row errors (§13.5)

Legacy `/api/admin/catalog` endpoints remain in routers/catalog.py for
frontend compatibility until the UI migrates.
"""
from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import settings
from app.database import get_db
from app.models.product import Product, ProductCategory, ProductImage
from app.models.user import User
from app.security.permissions import require_active_user, require_role
from app.services import audit_service
from app.services.image_enhancement import (
    ImageEnhancementError,
    delete_derived_asset,
    enqueue_product_images,
    enhancement_status,
    review_product_images,
)
from app.services.pagination import page_params
from app.services.product_catalog import (
    ensure_category,
    list_catalog_products,
    normalized_image_urls,
    sync_product_images,
)

catalog_router = APIRouter(prefix="/api/catalog", tags=["catalog"])
admin_products_router = APIRouter(prefix="/api/admin/products", tags=["admin-products"])
admin_product_bulk_router = APIRouter(prefix="/api/admin/products", tags=["admin-products"])
admin_categories_router = APIRouter(prefix="/api/admin/categories", tags=["admin-categories"])

SORTABLE_FIELDS = {"price", "name", "created_at", "featured_rank"}


class CatalogPageResponse(BaseModel):
    class CatalogProduct(BaseModel):
        id: int
        sku: str
        name: str
        category: str
        pack: str
        price: Decimal
        oldPrice: Decimal | None = None
        stock: int
        image: str | None = None
        images: list[str] = Field(default_factory=list)
        badge: str | None = None
        min: int = 1
        increment: int = 1
        maxQuantity: int | None = None

    products: list[CatalogProduct]
    items: list[CatalogProduct]
    nextCursor: str | None = None
    limit: int
    totalCount: int
    hasMore: bool
    facets: dict[str, Any]


def _product_row(product: Product) -> dict[str, Any]:
    row: dict[str, Any] = {
        "id": product.id,
        "name": product.name,
        "category": product.category,
        "pack": product.pack,
        "price": product.price,
        "oldPrice": product.old_price,
        "image": product.preferred_image_urls[0] if product.preferred_image_urls else product.image_url,
        "images": product.preferred_image_urls,
        "badge": product.badge,
        "min": product.minimum_order,
        "increment": product.order_increment,
        "maxQuantity": product.max_quantity,
    }
    # Stock figures only exist when the optional inventory module is enabled (§7)
    if settings.enable_inventory:
        row["stock"] = product.available_stock
    return row


@catalog_router.get("")
async def list_catalog(
    db: Annotated[AsyncSession, Depends(get_db)],
    _user: Annotated[User, Depends(require_active_user)],
    page: int = 1,
    limit: Annotated[int, Query(ge=1, le=10)] = 10,
    search: str | None = None,
    category: str | None = None,
    on_offer: bool | None = None,
    in_stock: bool | None = None,
    sort: str = "featured_rank",
) -> dict[str, Any]:
    offset, limit = page_params(page, limit)
    query = select(Product).options(selectinload(Product.images).selectinload(ProductImage.enhancement)).where(Product.active.is_(True))
    count_query = select(func.count()).select_from(Product).where(Product.active.is_(True))

    conditions = []
    if search:
        conditions.append(or_(Product.name.ilike(f"%{search}%"), Product.sku.ilike(f"%{search}%")))
    if category:
        conditions.append(Product.category == category)
    if on_offer is True:
        conditions.append(Product.old_price.is_not(None))
    if in_stock is True and settings.enable_inventory:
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
    items = [_product_row(product) for product in result.scalars().all()]
    has_more = page * limit < total
    return {
        "products": items,
        "items": items,
        "page": page,
        "limit": limit,
        "totalCount": total,
        "nextPage": page + 1 if has_more else None,
    }


@catalog_router.get("/v2")
async def list_catalog_v2(
    db: Annotated[AsyncSession, Depends(get_db)],
    _user: Annotated[User, Depends(require_active_user)],
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 24,
    search: str | None = None,
    category: str | None = None,
    on_offer: bool | None = None,
    in_stock: bool | None = None,
    sort: str = "featured_rank",
) -> CatalogPageResponse:
    items, next_cursor, total_count, metadata = await list_catalog_products(
        db=db,
        search=search,
        category=category,
        on_offer=on_offer,
        in_stock=in_stock,
        sort=sort,
        cursor=cursor,
        limit=limit,
    )
    return CatalogPageResponse(
        products=items,
        items=items,
        nextCursor=next_cursor,
        limit=limit,
        totalCount=total_count,
        hasMore=next_cursor is not None,
        facets=metadata,
    )


@catalog_router.get("/categories")
async def list_catalog_categories(
    db: Annotated[AsyncSession, Depends(get_db)],
    _user: Annotated[User, Depends(require_active_user)],
) -> list[dict[str, Any]]:
    categories = (
        await db.execute(
            select(ProductCategory)
            .where(ProductCategory.active.is_(True))
            .order_by(ProductCategory.sort_order, ProductCategory.name)
        )
    ).scalars().all()
    return [{"id": category.id, "name": category.name, "sortOrder": category.sort_order} for category in categories]


class CategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    sort_order: int = Field(default=100, ge=0, le=10000)


class CategoryPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    sort_order: int | None = Field(default=None, ge=0, le=10000)
    active: bool | None = None


@admin_categories_router.get("")
async def list_admin_categories(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> list[dict[str, Any]]:
    categories = (
        await db.execute(select(ProductCategory).order_by(ProductCategory.sort_order, ProductCategory.name))
    ).scalars().all()
    return [{"id": category.id, "name": category.name, "sortOrder": category.sort_order, "active": category.active} for category in categories]


@admin_categories_router.post("", status_code=status.HTTP_201_CREATED)
async def create_category(
    body: CategoryCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    name = body.name.strip()
    existing = (
        await db.execute(select(ProductCategory).where(func.lower(ProductCategory.name) == name.lower()))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="CATEGORY_ALREADY_EXISTS")
    category = ProductCategory(name=name, sort_order=body.sort_order, active=True)
    db.add(category)
    await db.flush()
    return {"ok": True, "category": {"id": category.id, "name": category.name, "sortOrder": category.sort_order, "active": True}}


@admin_categories_router.patch("/{category_id}")
async def patch_category(
    category_id: int,
    body: CategoryPatch,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    category = await db.get(ProductCategory, category_id)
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
            Product.__table__.update().where(Product.category == old_name).values(category=new_name)
        )
    if "sort_order" in updates:
        category.sort_order = updates["sort_order"]
    if "active" in updates:
        category.active = updates["active"]
    return {"ok": True}


@catalog_router.get("/{product_id}")
async def catalog_detail(
    product_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    _user: Annotated[User, Depends(require_active_user)],
) -> dict[str, Any]:
    product = (
        await db.execute(select(Product).options(selectinload(Product.images).selectinload(ProductImage.enhancement)).where(Product.id == product_id, Product.active.is_(True)))
    ).scalar_one_or_none()
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found")
    return _product_row(product)


class ProductCreate(BaseModel):
    sku: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=180)
    category: str = Field(min_length=1, max_length=100)
    pack: str = Field(default="", max_length=120)
    price: Decimal = Field(ge=0, max_digits=14, decimal_places=2)
    old_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    image_url: str | None = None
    image_urls: list[str] = Field(default_factory=list, max_length=12)
    badge: str | None = Field(default=None, max_length=40)
    minimum_order: int = Field(default=1, ge=1)
    order_increment: int = Field(default=1, ge=1)
    max_quantity: int | None = Field(default=None, ge=1)
    stock: int = Field(default=0, ge=0)
    featured_rank: int = Field(default=100, ge=0)
    active: bool = True


class ProductPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=180)
    category: str | None = Field(default=None, min_length=1, max_length=100)
    pack: str | None = Field(default=None, max_length=120)
    price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    old_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    image_url: str | None = None
    image_urls: list[str] | None = Field(default=None, max_length=12)
    badge: str | None = Field(default=None, max_length=40)
    minimum_order: int | None = Field(default=None, ge=1)
    order_increment: int | None = Field(default=None, ge=1)
    max_quantity: int | None = Field(default=None, ge=1)
    stock: int | None = Field(default=None, ge=0)
    featured_rank: int | None = Field(default=None, ge=0)
    active: bool | None = None


def _product_out(product: Product) -> dict[str, Any]:
    return {
        "id": product.id,
        "sku": product.sku,
        "name": product.name,
        "category": product.category,
        "pack": product.pack,
        "price": product.price,
        "oldPrice": product.old_price,
        "stock": product.stock,
        "reservedStock": product.reserved_stock,
        "image": product.preferred_image_urls[0] if product.preferred_image_urls else product.image_url,
        "images": product.preferred_image_urls,
        "imageAssets": [
            {
                "imageId": image.id,
                "position": image.position,
                "originalUrl": image.url,
                "optimizedUrl": image.__dict__.get("enhancement").optimized_url if image.__dict__.get("enhancement") else None,
                "candidateUrl": image.__dict__.get("enhancement").candidate_url if image.__dict__.get("enhancement") else None,
                "status": image.__dict__.get("enhancement").status if image.__dict__.get("enhancement") else "not_started",
                "model": image.__dict__.get("enhancement").model if image.__dict__.get("enhancement") else None,
                "attempts": image.__dict__.get("enhancement").attempts if image.__dict__.get("enhancement") else 0,
                "lastError": image.__dict__.get("enhancement").last_error if image.__dict__.get("enhancement") else None,
                "processedAt": image.__dict__.get("enhancement").processed_at if image.__dict__.get("enhancement") else None,
                "reviewedAt": image.__dict__.get("enhancement").reviewed_at if image.__dict__.get("enhancement") else None,
                "reviewedBy": image.__dict__.get("enhancement").reviewed_by if image.__dict__.get("enhancement") else None,
            }
            for image in product.images
        ],
        "badge": product.badge,
        "min": product.minimum_order,
        "increment": product.order_increment,
        "maxQuantity": product.max_quantity,
        "active": product.active,
    }


@admin_products_router.post("", status_code=status.HTTP_201_CREATED)
async def create_product(
    body: ProductCreate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    existing = (
        await db.execute(select(Product).where(Product.sku == body.sku))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS")
    product = Product(
        sku=body.sku,
        name=body.name,
        category=body.category,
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
        active=body.active,
    )
    db.add(product)
    await db.flush()
    image_urls = normalized_image_urls(body.image_urls, body.image_url)
    await sync_product_images(db, product, image_urls)
    await ensure_category(db, body.category)
    await audit_service.record_event(
        db,
        event_type="product_created",
        actor_id=admin.id,
        target_type="product",
        target_id=product.sku,
        new={"name": body.name, "price": str(body.price)},
        request_id=request.headers.get("x-request-id"),
    )
    return {"ok": True, "product": _product_out(product)}


async def _get_product_or_404(db: AsyncSession, product_id: int) -> Product:
    product = (await db.execute(select(Product).options(selectinload(Product.images).selectinload(ProductImage.enhancement)).where(Product.id == product_id))).scalar_one_or_none()
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found")
    return product


@admin_products_router.patch("/{product_id}")
async def patch_product(
    product_id: int,
    body: ProductPatch,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    product = await _get_product_or_404(db, product_id)
    updates = body.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=422, detail="No fields provided")
    requested_image_urls = updates.pop("image_urls", None)
    previous = {field: getattr(product, field) for field in updates}
    price_changed = "price" in updates and updates["price"] != product.price
    for field, value in updates.items():
        setattr(product, field, value)
    if requested_image_urls is not None or "image_url" in updates:
        await sync_product_images(
            db,
            product,
            normalized_image_urls(requested_image_urls or [], updates.get("image_url")),
        )
    if "category" in updates and updates["category"]:
        await ensure_category(db, updates["category"])
    await audit_service.record_event(
        db,
        event_type="price_changed" if price_changed else "product_updated",
        actor_id=admin.id,
        target_type="product",
        target_id=product.sku,
        previous={k: str(v) for k, v in previous.items()},
        new={k: str(v) for k, v in updates.items()},
        request_id=request.headers.get("x-request-id"),
    )
    return {"ok": True, "product": _product_out(product)}


@admin_products_router.put("/{product_id}")
async def replace_product(
    product_id: int,
    body: ProductCreate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    product = await _get_product_or_404(db, product_id)
    if body.sku != product.sku:
        conflict = (
            await db.execute(select(Product).where(Product.sku == body.sku))
        ).scalar_one_or_none()
        if conflict is not None and conflict.id != product.id:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS")
    previous = {"sku": product.sku, "name": product.name, "price": str(product.price)}
    product.sku = body.sku
    product.name = body.name
    product.category = body.category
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
    product.active = body.active
    await sync_product_images(db, product, normalized_image_urls(body.image_urls, body.image_url))
    await ensure_category(db, body.category)
    await audit_service.record_event(
        db,
        event_type="product_replaced",
        actor_id=admin.id,
        target_type="product",
        target_id=product.sku,
        previous=previous,
        new={"name": body.name, "price": str(body.price)},
        request_id=request.headers.get("x-request-id"),
    )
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
    admin: Annotated[User, Depends(require_role("admin"))],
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
    queued = await enqueue_product_images(db, product_id, image_ids=selected_ids, force=body.force)
    await audit_service.record_event(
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
    return {"ok": True, "queued": queued, "items": await enhancement_status(db, product_id)}


class ImageEnhancementReviewRequest(BaseModel):
    image_ids: list[int] = Field(min_length=1, max_length=12)
    decision: Literal["approve", "reject"]


@admin_products_router.post("/{product_id}/image-enhancements/review")
async def review_image_enhancements(
    product_id: int,
    body: ImageEnhancementReviewRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    await _get_product_or_404(db, product_id)
    image_ids = list(dict.fromkeys(body.image_ids))
    try:
        discarded_urls = await review_product_images(db, product_id, image_ids, body.decision, admin.id)
    except ImageEnhancementError as error:
        if str(error) == "IMAGE_ENHANCEMENT_REVIEW_CONFLICT":
            raise HTTPException(status_code=409, detail=str(error)) from error
        raise
    for discarded_url in discarded_urls:
        background_tasks.add_task(delete_derived_asset, discarded_url)
    await audit_service.record_event(
        db,
        event_type="product_image_enhancement_approved" if body.decision == "approve" else "product_image_enhancement_rejected",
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
    _admin: Annotated[User, Depends(require_role("admin"))],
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
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, Any]:
    """Validate-before-execute bulk import (§13.5): any invalid row aborts with
    per-row errors and no writes are performed."""
    errors: list[dict[str, Any]] = []
    seen_skus: dict[str, int] = {}
    for index, row in enumerate(body.products):
        if row.sku in seen_skus:
            errors.append({"row": index, "field": "sku", "error": f"Duplicate SKU '{row.sku}' within payload (first at row {seen_skus[row.sku]})"})
        else:
            seen_skus[row.sku] = index
    if errors:
        raise HTTPException(status_code=422, detail={"message": "Validation failed", "errors": errors})

    existing_result = await db.execute(
        select(Product).where(Product.sku.in_([row.sku for row in body.products]))
    )
    by_sku = {product.sku: product for product in existing_result.scalars().all()}

    created = 0
    updated = 0
    for row in body.products:
        product = by_sku.get(row.sku)
        if product is None:
            product = Product(
                sku=row.sku,
                name=row.name,
                category=row.category,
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
                active=row.active,
            )
            db.add(product)
            await db.flush()
            await sync_product_images(db, product, normalized_image_urls(row.image_urls, row.image_url))
            created += 1
        else:
            product.name = row.name
            product.category = row.category
            product.pack = row.pack
            product.price = row.price
            product.old_price = row.old_price
            product.image_url = row.image_url
            product.badge = row.badge
            product.minimum_order = row.minimum_order
            product.order_increment = row.order_increment
            product.max_quantity = row.max_quantity
            product.stock = row.stock
            product.featured_rank = row.featured_rank
            product.active = row.active
            await sync_product_images(db, product, normalized_image_urls(row.image_urls, row.image_url))
            updated += 1
        await ensure_category(db, row.category)

    await audit_service.record_event(
        db,
        event_type="product_bulk_import",
        actor_id=admin.id,
        target_type="product",
        new={"created": created, "updated": updated},
        request_id=request.headers.get("x-request-id"),
    )
    return {"ok": True, "created": created, "updated": updated}

from __future__ import annotations

from base64 import urlsafe_b64decode, urlsafe_b64encode
from datetime import datetime
from decimal import Decimal
import json
from typing import Any, Literal

from fastapi import HTTPException
from sqlalchemy import String, and_, cast, func, literal_column, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import set_committed_value

from app.modules.catalog.models import Product, ProductCategory, ProductImage


def normalized_image_urls(image_urls: list[str], legacy_image_url: str | None = None) -> list[str]:
    candidates = [legacy_image_url, *image_urls]
    normalized: list[str] = []
    for candidate in candidates:
        value = candidate.strip() if candidate else ""
        if value and value not in normalized:
            normalized.append(value)
    # Request schemas reject oversized modern payloads. Keep this defensive
    # cap for legacy rows and internal callers so older data stays compatible.
    return normalized[:12]


async def sync_product_images(db: AsyncSession, product: Product, image_urls: list[str]) -> None:
    if len(image_urls) > 12:
        raise HTTPException(status_code=422, detail="TOO_MANY_PRODUCT_IMAGES")
    existing_images = (
        await db.execute(select(ProductImage).where(ProductImage.product_id == product.id))
    ).scalars().all()
    existing_by_url = {image.url: image for image in existing_images}
    retained_urls = set(image_urls)
    for image in existing_images:
        if image.url not in retained_urls:
            await db.delete(image)

    images: list[ProductImage] = []
    for position, url in enumerate(image_urls):
        image = existing_by_url.get(url)
        if image is None:
            image = ProductImage(product_id=product.id, url=url, position=position)
            db.add(image)
        else:
            image.position = position
        images.append(image)
    await db.flush()
    db.add_all(images)
    set_committed_value(product, "images", images)
    product.image_url = image_urls[0] if image_urls else None


async def require_active_category(
    db: AsyncSession,
    name: str,
    *,
    allow_existing_name: str | None = None,
) -> ProductCategory:
    """Require category management, never product writes, to activate categories."""
    normalized_name = name.strip()
    category = (
        await db.execute(
            select(ProductCategory)
            .where(func.lower(ProductCategory.name) == normalized_name.lower())
            .with_for_update()
        )
    ).scalar_one_or_none()
    retaining_existing_category = (
        allow_existing_name is not None
        and allow_existing_name.strip().lower() == normalized_name.lower()
    )
    if category is None:
        raise HTTPException(status_code=422, detail="CATEGORY_NOT_FOUND")
    if not category.active and not retaining_existing_category:
        raise HTTPException(status_code=422, detail="CATEGORY_INACTIVE")
    return category


SortField = Literal["featured_rank", "price", "name", "created_at"]


def encode_catalog_cursor(sort_value: Any, product_id: int) -> str:
    payload = {"v": str(sort_value), "id": product_id}
    return urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")


def decode_catalog_cursor(cursor: str, sort_field: SortField) -> tuple[Any, int]:
    try:
        raw = json.loads(urlsafe_b64decode(cursor.encode("utf-8")).decode("utf-8"))
        raw_value = str(raw.get("v", ""))
        cursor_id = int(raw.get("id"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid catalog cursor") from exc

    if sort_field == "created_at":
        return datetime.fromisoformat(raw_value), cursor_id
    if sort_field == "price":
        return Decimal(raw_value), cursor_id
    if sort_field == "featured_rank":
        return int(raw_value), cursor_id
    return raw_value, cursor_id


def parse_catalog_sort(sort: str) -> tuple[SortField, bool]:
    key = sort.strip()
    descending = key.startswith("-")
    normalized = key[1:] if descending else key
    if normalized not in {"featured_rank", "price", "name", "created_at"}:
        raise HTTPException(status_code=422, detail=f"Unsupported sort field '{normalized}'")
    return normalized, descending


def _build_search_condition(search: str | None) -> Any | None:
    if not search:
        return None
    cleaned = " ".join(search.strip().split())
    if not cleaned:
        return None
    import re
    tokens = re.findall(r"[\w]+", cleaned)
    tsquery_str = " & ".join(f"{token}:*" for token in tokens) if tokens else cleaned
    pattern = f"%{cleaned}%"
    # Use raw SQL to match the GIN FTS and trigram indexes (migrations 011 & 023)
    # This allows PostgreSQL to use both ix_products_catalog_search_fts and ix_products_trgm_search.
    search_condition = text(
        """(
            to_tsvector('simple',
                coalesce(name, '') || ' ' ||
                coalesce(sku, '') || ' ' ||
                coalesce(category, '') || ' ' ||
                coalesce(badge, '') || ' ' || coalesce(localized::text, '')
            ) @@ to_tsquery('simple', :prefix_query)
            OR to_tsvector('simple',
                coalesce(name, '') || ' ' ||
                coalesce(sku, '') || ' ' ||
                coalesce(category, '') || ' ' ||
                coalesce(badge, '')
            ) @@ plainto_tsquery('simple', :search)
            OR (
                coalesce(name, '') || ' ' ||
                coalesce(sku, '') || ' ' ||
                coalesce(category, '') || ' ' ||
                coalesce(badge, '') || ' ' ||
                coalesce(pack, '') || ' ' || coalesce(localized::text, '')
            ) ILIKE :pattern
        )"""
    ).bindparams(prefix_query=tsquery_str, search=cleaned, pattern=pattern)
    return search_condition


def _build_filter_conditions(
    *,
    search: str | None = None,
    category: str | None = None,
    on_offer: bool | None = None,
    in_stock: bool | None = None,
    enable_inventory: bool = False,
) -> list[Any]:
    active_category = select(ProductCategory.id).where(
        ProductCategory.name == Product.category,
        ProductCategory.active.is_(True),
    ).exists()
    conditions: list[Any] = [Product.active.is_(True), active_category]
    search_condition = _build_search_condition(search)
    if search_condition is not None:
        category_search = select(ProductCategory.id).where(
            ProductCategory.name == Product.category,
            cast(ProductCategory.localized, String).ilike(f"%{search.strip()}%"),
        ).exists()
        conditions.append(or_(search_condition, category_search))
    if category:
        conditions.append(Product.category == category)
    if on_offer:
        conditions.append(Product.old_price.is_not(None))
    if in_stock and enable_inventory:
        conditions.append(Product.stock > Product.reserved_stock)
    return conditions


def _build_cursor_condition(sort_field: SortField, descending: bool, cursor: str | None):
    if cursor is None:
        return None
    sort_value, cursor_id = decode_catalog_cursor(cursor, sort_field)
    sort_column = getattr(Product, sort_field)
    if descending:
        return or_(sort_column < sort_value, and_(sort_column == sort_value, Product.id < cursor_id))
    return or_(sort_column > sort_value, and_(sort_column == sort_value, Product.id > cursor_id))


def _apply_sort(query, sort_field: SortField, descending: bool):
    sort_column = getattr(Product, sort_field)
    if descending:
        return query.order_by(sort_column.desc().nulls_last(), Product.id.desc())
    if sort_field == "name":
        return query.order_by(sort_column.asc().nulls_last(), Product.id.asc())
    return query.order_by(sort_column.asc(), Product.id.asc())


def catalog_product_row(
    product: Product,
    include_inventory: bool,
    category_localized: dict[str, dict[str, str]] | None = None,
) -> dict[str, Any]:
    preferred_images = product.preferred_image_urls
    show_stock = getattr(product, "show_stock_to_buyers", False)
    is_in_stock = (product.available_stock > 0) if include_inventory else (product.stock > 0 if product.stock is not None else True)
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
        "image": preferred_images[0] if preferred_images else product.image_url,
        "images": preferred_images,
        "badge": product.badge,
        "min": product.minimum_order,
        "increment": product.order_increment,
        "maxQuantity": product.max_quantity,
        "showStockToBuyers": show_stock,
        "inStock": is_in_stock,
        "availability": "in_stock" if is_in_stock else "out_of_stock",
    }
    if show_stock:
        if include_inventory:
            row["stock"] = product.available_stock
        else:
            row["stock"] = product.stock
    else:
        row["stock"] = None
    return row


async def list_catalog_products(
    *,
    db: AsyncSession,
    search: str | None = None,
    category: str | None = None,
    on_offer: bool | None = None,
    in_stock: bool | None = None,
    sort: str = "featured_rank",
    cursor: str | None = None,
    limit: int = 24,
    enable_inventory: bool = False,
) -> tuple[list[dict[str, Any]], str | None, int, dict[str, Any]]:
    sort_field, descending = parse_catalog_sort(sort)
    if limit <= 0:
        raise HTTPException(status_code=422, detail="Invalid page limit")

    list_conditions = _build_filter_conditions(
        search=search,
        category=category,
        on_offer=on_offer,
        in_stock=in_stock,
        enable_inventory=enable_inventory,
    )
    cursor_condition = _build_cursor_condition(sort_field, descending, cursor)
    if cursor_condition is not None:
        list_conditions.append(cursor_condition)

    data_query = (
        select(Product)
        .options(selectinload(Product.images).selectinload(ProductImage.enhancement))
        .where(*list_conditions)
        .limit(limit + 1)
    )
    data_query = _apply_sort(data_query, sort_field, descending)
    records = (await db.execute(data_query)).scalars().all()

    has_next = len(records) > limit
    if has_next:
        records = records[:limit]

    next_cursor = None
    if has_next and records:
        last_product = records[-1]
        next_cursor = encode_catalog_cursor(getattr(last_product, sort_field), last_product.id)

    total_count_query = select(func.count()).select_from(Product).where(
        *_build_filter_conditions(search=search, category=category, on_offer=on_offer, in_stock=in_stock, enable_inventory=enable_inventory),
    )
    total = int((await db.execute(total_count_query)).scalar_one())

    facet_base_conditions = _build_filter_conditions(
        search=search,
        category=None,
        on_offer=on_offer,
        in_stock=in_stock,
        enable_inventory=enable_inventory,
    )
    category_rows = (
        await db.execute(
            select(Product.category.label("category"), func.count(Product.id).label("count"))
            .where(*facet_base_conditions)
            .group_by(Product.category)
            .order_by(Product.category.asc())
        )
    ).all()

    stock_conditions = facet_base_conditions
    if enable_inventory:
        stock_conditions = stock_conditions + [Product.stock > Product.reserved_stock]
    in_stock_query = await db.execute(select(func.count()).select_from(Product).where(*stock_conditions))
    offer_conditions = [*facet_base_conditions, Product.old_price.is_not(None)]
    offer_query = await db.execute(select(func.count()).select_from(Product).where(*offer_conditions))
    price_bucket_expression = func.floor(Product.price / literal_column("5000"))
    bucket_query = (
        await db.execute(
            select(
                price_bucket_expression.label("bucket"),
                func.count(Product.id).label("count"),
            )
            .where(*facet_base_conditions)
            .group_by(price_bucket_expression)
            .order_by("bucket")
        )
    )

    price_buckets = []
    for bucket, count in bucket_query:
        start = int(bucket) * 5000
        end = float(start + 4999.99)
        price_buckets.append({"min": float(start), "max": end, "count": int(count)})

    metadata = {
        "totalCount": total,
        "inStockCount": int(in_stock_query.scalar_one()),
        "offerCount": int(offer_query.scalar_one()),
        "categoryCounts": {row.category: int(row.count) for row in category_rows},
        "priceBuckets": price_buckets,
    }

    include_inventory = enable_inventory
    category_records = (await db.execute(
        select(ProductCategory.name, ProductCategory.localized).where(ProductCategory.active.is_(True))
    )).all()
    category_localized = {name: localized for name, localized in category_records if localized}
    items = [
        catalog_product_row(product, include_inventory=include_inventory, category_localized=category_localized)
        for product in records
    ]
    return items, next_cursor, total, metadata

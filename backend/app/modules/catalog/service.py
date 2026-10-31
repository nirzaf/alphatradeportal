from __future__ import annotations

import hashlib
import json
from base64 import urlsafe_b64decode, urlsafe_b64encode
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Literal, cast

from fastapi import HTTPException
from sqlalchemy import (
    String,
    and_,
    func,
    literal,
    literal_column,
    or_,
    select,
    text,
    union_all,
)
from sqlalchemy import (
    cast as sql_cast,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload
from sqlalchemy.orm.attributes import set_committed_value

from app.modules.catalog.customer_pricing import (
    ContextPriceSnapshot,
    PricingContext,
    context_price_expression,
    load_catalog_prices,
)
from app.modules.catalog.models import (
    Product,
    ProductAdditionalCategory,
    ProductCategory,
    ProductImage,
    ProductImageEnhancement,
)
from app.modules.catalog.pricing import (
    effective_price_expression,
    legacy_or_active_offer_expression,
    resolve_product_price,
)
from app.platform.cache import AsyncTTLCache
from app.platform.database.database import Base
from app.platform.database.search import LIKE_ESCAPE, contains_pattern
from app.platform.queueing import record_job_terminal
from app.platform.settings.config import settings
from app.platform.storage.image_processing import (
    enqueue_derived_asset_cleanup,
    enqueue_storage_object_cleanup,
    storage_object_key_from_url,
)
from app.platform.storage.models import DerivedAssetCleanupJob

from .hierarchy import (
    effective_category_condition,
    fence_categories,
    project_categories,
    subtree_names,
)

_best_seller_cache = AsyncTTLCache[int, set[int]](ttl_seconds=60.0, max_entries=8)
_category_localization_cache = AsyncTTLCache[int, dict[str, dict[str, str]]](
    ttl_seconds=60.0, max_entries=8
)


def _cache_scope(db: AsyncSession) -> int | None:
    try:
        return id(db.get_bind())
    except (AttributeError, RuntimeError):
        return None


def invalidate_catalog_caches() -> None:
    _best_seller_cache.clear()
    _category_localization_cache.clear()


def normalized_image_urls(image_urls: list[str], legacy_image_url: str | None = None) -> list[str]:
    candidates = [legacy_image_url, *image_urls]
    normalized: list[str] = []
    for candidate in candidates:
        value = candidate.strip() if candidate else ""
        if value and value not in normalized:
            normalized.append(value)
    # Reject oversized projections; callers must never silently lose images.
    if len(normalized) > 12:
        raise HTTPException(status_code=422, detail="TOO_MANY_PRODUCT_IMAGES")
    return normalized


async def lock_gallery_objects(
    db: AsyncSession, image_urls: list[str], *, row_by_url: dict[str, int] | None = None
) -> None:
    """Fence originals in global key order using bounded, non-committing reads."""
    from app.modules.catalog.validation import CATALOG_LOCK_BATCH_SIZE, field_error

    dialect = getattr(getattr(getattr(db, "bind", None), "dialect", None), "name", "")
    # Match Python's batch ordering across database locale/collation settings.
    key_order = DerivedAssetCleanupJob.object_key.collate(
        "C" if dialect == "postgresql" else "BINARY"
    )
    keys = sorted(
        {
            key
            for url in image_urls
            if (key := storage_object_key_from_url(url, object_kind="original")) is not None
        }
    )
    for offset in range(0, len(keys), CATALOG_LOCK_BATCH_SIZE):
        lifecycle_rows = (
            (
                await db.execute(
                    select(DerivedAssetCleanupJob)
                    .where(
                        DerivedAssetCleanupJob.object_key.in_(
                            keys[offset : offset + CATALOG_LOCK_BATCH_SIZE]
                        )
                    )
                    .order_by(key_order)
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        )
        blocked = {
            record.object_key
            for record in lifecycle_rows
            if record.status in {"processing", "deleting", "deleted"}
        }
        if blocked:
            first_url = next(
                url
                for url in image_urls
                if storage_object_key_from_url(url, object_kind="original") in blocked
            )
            raise field_error(
                "image_urls",
                "INVALID_PRODUCT_UPLOAD",
                "An image is no longer available",
                row=(row_by_url or {}).get(first_url),
            )


async def sync_product_images(
    db: AsyncSession, product: Product, image_urls: list[str], *, lifecycle_locked: bool = False
) -> None:
    if len(image_urls) > 12:
        raise HTTPException(status_code=422, detail="TOO_MANY_PRODUCT_IMAGES")
    if not lifecycle_locked:
        await lock_gallery_objects(db, image_urls)
    existing_images = (
        (
            await db.execute(
                select(ProductImage)
                .options(
                    selectinload(ProductImage.enhancement).selectinload(
                        ProductImageEnhancement.jobs
                    )
                )
                .where(ProductImage.product_id == product.id, ProductImage.deleted_at.is_(None))
            )
        )
        .scalars()
        .all()
    )
    existing_by_url = {image.url: image for image in existing_images}
    retained_urls = set(image_urls)
    for image in existing_images:
        if image.url not in retained_urls:
            enhancement = image.enhancement
            historical_jobs = list(enhancement.jobs if enhancement else [])
            active_jobs = [
                job
                for job in historical_jobs
                if job.status in {"queued", "processing", "provider_pending"}
            ]
            # Retain any source that has queue history as a tombstone. A hard
            # delete would cascade the failed/superseded attempts and erase
            # the audit trail needed to explain a late provider response.
            if active_jobs or historical_jobs:
                deleted_at = datetime.now(timezone.utc)
                image.deleted_at = deleted_at
                for job in active_jobs:
                    job.status = "superseded"
                    job.claim_token = None
                    job.claimed_by = None
                    job.claimed_at = None
                    job.heartbeat_at = None
                    job.locked_until = None
                    record_job_terminal(job, deleted_at)
                if enhancement:
                    for generated_url in (
                        enhancement.optimized_url,
                        enhancement.candidate_url,
                    ):
                        if generated_url:
                            await enqueue_derived_asset_cleanup(db, generated_url)
                for source in image.responsive_sources or []:
                    if isinstance(source, dict):
                        object_key = source.get("objectKey")
                        if isinstance(object_key, str):
                            await enqueue_derived_asset_cleanup(
                                db,
                                f"{settings.rustfs_public_url.rstrip('/')}/{object_key}",
                            )
                # Product originals may be external URLs. The helper accepts
                # only same-origin keys in the narrow original allowlist, so
                # external sources are a safe no-op and are never deleted.
                await enqueue_storage_object_cleanup(
                    db,
                    image.url,
                    object_kind="original",
                )
            else:
                await db.delete(image)
                await enqueue_storage_object_cleanup(db, image.url, object_kind="original")

    images: list[ProductImage] = []
    for position, url in enumerate(image_urls):
        image = existing_by_url.get(url)
        if image is None:
            image = ProductImage(product_id=product.id, url=url, position=position)
            db.add(image)
        else:
            image.position = position
            image.deleted_at = None
        images.append(image)
    await db.flush()
    db.add_all(images)
    set_committed_value(product, "images", images)
    product.image_url = image_urls[0] if image_urls else None


async def lock_product_categories(db: AsyncSession, names: list[str]) -> dict[str, ProductCategory]:
    """Fence topology before product locks; read ancestry in one bounded query."""
    await fence_categories(db)
    records = (
        (
            await db.execute(
                select(ProductCategory)
                .order_by(ProductCategory.id)
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )
    return {category.name.lower(): category for category in records}


def category_for_write(
    categories: dict[str, ProductCategory],
    name: str,
    *,
    allow_inactive: bool = False,
    row: int | None = None,
) -> ProductCategory:
    from app.modules.catalog.validation import field_error

    category = categories.get(name.strip().lower())
    if category is None:
        raise field_error("category", "CATEGORY_NOT_FOUND", "Category does not exist", row=row)
    effective_active = category.active
    current = category
    seen = {current.id}
    for _ in range(3):
        if current.parent_id is None:
            break
        parent = next((item for item in categories.values() if item.id == current.parent_id), None)
        if parent is None or parent.id in seen:
            effective_active = False
            break
        seen.add(parent.id)
        effective_active = effective_active and parent.active
        current = parent
    else:
        effective_active = False
    if not effective_active and not allow_inactive:
        raise field_error("category", "CATEGORY_INACTIVE", "Category is inactive", row=row)
    return category


def validate_additional_categories(
    categories: dict[str, ProductCategory],
    ids: list[int],
    primary_name: str,
    *,
    existing_ids: set[int] | None = None,
    allow_existing_inactive: bool = False,
    row: int | None = None,
) -> list[ProductCategory]:
    """Resolve optional category IDs under the caller's category-table fence."""
    from app.modules.catalog.validation import field_error

    by_id = {category.id: category for category in categories.values()}
    existing = existing_ids or set()
    if len(ids) != len(set(ids)):
        raise field_error(
            "additional_category_ids",
            "DUPLICATE_ADDITIONAL_CATEGORY",
            "Additional categories must not contain duplicates",
            row=row,
        )
    selected: list[ProductCategory] = []
    for category_id in ids:
        category = by_id.get(category_id)
        if category is None:
            raise field_error(
                "additional_category_ids",
                "CATEGORY_NOT_FOUND",
                "An additional category does not exist",
                row=row,
            )
        if category.name.casefold() == primary_name.strip().casefold():
            raise field_error(
                "additional_category_ids",
                "PRIMARY_CATEGORY_DUPLICATED",
                "The primary category cannot also be an additional category",
                row=row,
            )
        retaining_inactive = allow_existing_inactive and category_id in existing
        try:
            category_for_write(
                categories,
                category.name,
                allow_inactive=retaining_inactive,
                row=row,
            )
        except HTTPException as error:
            raise field_error(
                "additional_category_ids",
                "CATEGORY_INACTIVE",
                "New additional categories must be active with active ancestors",
                row=row,
            ) from error
        selected.append(category)
    return selected


def sync_additional_categories(
    product: Product, categories: list[ProductCategory]
) -> tuple[list[int], list[int]]:
    """Reconcile assignment links without replacing the product row."""
    existing_links = {link.category_id: link for link in product.additional_category_links}
    previous_ids = sorted(existing_links)
    selected_ids = sorted(category.id for category in categories)
    product.additional_category_links = [
        existing_links.get(category.id) or ProductAdditionalCategory(category=category)
        for category in sorted(categories, key=lambda item: item.id)
    ]
    return previous_ids, selected_ids


async def require_active_category(
    db: AsyncSession,
    name: str,
    *,
    allow_existing_name: str | None = None,
) -> ProductCategory:
    """Require category management, never product writes, to activate categories."""
    await fence_categories(db)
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
    if category.parent_id is not None:
        ancestors = (await db.execute(select(ProductCategory))).scalars().all()
        return category_for_write(
            {item.name.lower(): item for item in ancestors},
            name,
            allow_inactive=retaining_existing_category,
        )
    if not category.active and not retaining_existing_category:
        raise HTTPException(status_code=422, detail="CATEGORY_INACTIVE")
    return category


SortField = Literal["featured_rank", "price", "name", "created_at"]


def encode_catalog_cursor(
    sort_value: Any,
    product_id: int,
    expires_at: datetime | None = None,
    *,
    context_key: str | None = None,
) -> str:
    payload = {"v": str(sort_value), "id": product_id}
    if context_key is not None:
        payload["context"] = context_key
    if expires_at is not None:
        payload["expiresAt"] = expires_at.isoformat()
    return urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")


def decode_catalog_cursor(
    cursor: str,
    sort_field: SortField,
    as_of: datetime | None = None,
    *,
    context_key: str | None = None,
) -> tuple[Any, int]:
    try:
        raw = json.loads(urlsafe_b64decode(cursor.encode("utf-8")).decode("utf-8"))
        expiry = datetime.fromisoformat(raw["expiresAt"]) if raw.get("expiresAt") else None
        if expiry is not None and expiry.utcoffset() is None:
            raise ValueError("Cursor expiry requires timezone")
        raw_value = str(raw.get("v", ""))
        cursor_id = int(raw.get("id"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid catalog cursor") from exc

    if context_key is not None and raw.get("context") != context_key:
        raise HTTPException(409, detail="CATALOG_PRICE_CONTEXT_CHANGED")
    if expiry is not None and expiry <= (as_of or datetime.now(timezone.utc)):
        raise HTTPException(status_code=409, detail="CATALOG_CURSOR_EXPIRED")
    try:
        if type(raw["id"]) is not int or not 1 <= cursor_id <= 9223372036854775807:
            raise ValueError("Invalid product identity")
        if sort_field == "created_at":
            value = datetime.fromisoformat(raw_value)
            if value.utcoffset() is None:
                raise ValueError("Cursor timestamp requires timezone")
            return value, cursor_id
        if sort_field == "price":
            value = Decimal(raw_value)
            if not value.is_finite() or not 0 <= value <= Decimal("999999999999.99"):
                raise ValueError("Invalid cursor price")
            return value, cursor_id
        if sort_field == "featured_rank":
            return int(raw_value), cursor_id
        return raw_value, cursor_id
    except (ValueError, ArithmeticError, TypeError) as error:
        raise HTTPException(400, detail="Invalid catalog cursor") from error


def parse_catalog_sort(sort: str) -> tuple[SortField, bool]:
    key = sort.strip()
    descending = key.startswith("-")
    normalized = key[1:] if descending else key
    if normalized not in {"featured_rank", "price", "name", "created_at"}:
        raise HTTPException(status_code=422, detail=f"Unsupported sort field '{normalized}'")
    return cast(SortField, normalized), descending


def _build_search_condition(search: str | None) -> Any | None:
    if not search:
        return None
    cleaned = " ".join(search.strip().split())
    if not cleaned:
        return None
    import re

    tokens = re.findall(r"[\w]+", cleaned)
    tsquery_str = " & ".join(f"{token}:*" for token in tokens) if tokens else cleaned
    # PostgreSQL's default LIKE escape is the helper's backslash, so the indexed
    # expression below needs no ESCAPE clause to match search text literally.
    pattern = contains_pattern(cleaned)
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


def product_category_condition(category_name: str, *, include_inactive: bool = False):
    """Match a subtree through primary or additional assignments without row multiplication."""
    subtree = subtree_names(category_name)
    additional = (
        select(ProductAdditionalCategory.product_id)
        .join(ProductCategory, ProductCategory.id == ProductAdditionalCategory.category_id)
        .where(
            ProductAdditionalCategory.product_id == Product.id,
            ProductCategory.name.in_(subtree),
        )
    )
    if not include_inactive:
        additional = additional.where(effective_category_condition())
    return or_(Product.category.in_(subtree), additional.exists())


def _build_filter_conditions(
    *,
    search: str | None = None,
    category: str | None = None,
    on_offer: bool | None = None,
    in_stock: bool | None = None,
    enable_inventory: bool = False,
    as_of: datetime | None = None,
) -> list[Any]:
    primary_category = aliased(ProductCategory)
    active_category = (
        select(primary_category.id)
        .where(
            primary_category.name == Product.category,
            effective_category_condition(primary_category),
        )
        .exists()
    )
    conditions: list[Any] = [Product.active.is_(True), active_category]
    search_condition = _build_search_condition(search)
    if search_condition is not None:
        primary_search_category = aliased(ProductCategory)
        category_search = (
            select(primary_search_category.id)
            .where(
                primary_search_category.name == Product.category,
                (
                    sql_cast(primary_search_category.name, String)
                    + literal(" ")
                    + sql_cast(primary_search_category.localized, String)
                ).ilike(contains_pattern((search or "").strip()), escape=LIKE_ESCAPE),
            )
            .exists()
        )
        additional_search_category = aliased(ProductCategory)
        additional_category_search = (
            select(ProductAdditionalCategory.category_id)
            .join(
                additional_search_category,
                additional_search_category.id == ProductAdditionalCategory.category_id,
            )
            .where(
                ProductAdditionalCategory.product_id == Product.id,
                effective_category_condition(additional_search_category),
                (
                    sql_cast(additional_search_category.name, String)
                    + literal(" ")
                    + sql_cast(additional_search_category.localized, String)
                ).ilike(contains_pattern((search or "").strip()), escape=LIKE_ESCAPE),
            )
            .exists()
        )
        conditions.append(or_(search_condition, category_search, additional_category_search))
    if category:
        conditions.append(product_category_condition(category))
    if on_offer:
        conditions.append(
            legacy_or_active_offer_expression(Product, as_of or datetime.now(timezone.utc))
        )
    if in_stock and enable_inventory:
        conditions.append(Product.stock - Product.reserved_stock - Product.non_sellable_stock > 0)
    return conditions


def _build_cursor_condition(
    sort_field: SortField,
    descending: bool,
    cursor: str | None,
    as_of: datetime | None = None,
    *,
    price_expression: Any = None,
    context_key: str | None = None,
):
    if cursor is None:
        return None
    sort_value, cursor_id = decode_catalog_cursor(
        cursor, sort_field, as_of, context_key=context_key
    )
    sort_column = (
        (
            price_expression
            if price_expression is not None
            else effective_price_expression(Product, as_of or datetime.now(timezone.utc))
        )
        if sort_field == "price"
        else getattr(Product, sort_field)
    )
    if descending:
        return or_(
            sort_column < sort_value, and_(sort_column == sort_value, Product.id < cursor_id)
        )
    return or_(sort_column > sort_value, and_(sort_column == sort_value, Product.id > cursor_id))


def _apply_sort(
    query,
    sort_field: SortField,
    descending: bool,
    as_of: datetime | None = None,
    *,
    price_expression: Any = None,
):
    sort_column = (
        (
            price_expression
            if price_expression is not None
            else effective_price_expression(Product, as_of or datetime.now(timezone.utc))
        )
        if sort_field == "price"
        else getattr(Product, sort_field)
    )
    if descending:
        return query.order_by(sort_column.desc().nulls_last(), Product.id.desc())
    if sort_field == "name":
        return query.order_by(sort_column.asc().nulls_last(), Product.id.asc())
    return query.order_by(sort_column.asc(), Product.id.asc())


def catalog_product_row(
    product: Product,
    include_inventory: bool,
    category_localized: dict[str, dict[str, str]] | None = None,
    *,
    merchandising_badge: str | None = None,
    as_of: datetime | None = None,
    pricing_snapshot: ContextPriceSnapshot | None = None,
    quantity_pricing_available: bool = False,
) -> dict[str, Any]:
    as_of = as_of or datetime.now(timezone.utc)
    pricing = (
        pricing_snapshot if pricing_snapshot is not None else resolve_product_price(product, as_of)
    )
    preferred_images = product.preferred_image_urls
    primary_image = product.images[0] if product.images else None
    primary_source = preferred_images[0] if preferred_images else product.image_url
    responsive_sources = (
        primary_image.responsive_sources
        if primary_image is not None and primary_image.responsive_source_url == primary_source
        else None
    )
    show_stock = getattr(product, "show_stock_to_buyers", False)
    is_in_stock = (product.available_stock > 0) if include_inventory else True
    card_localized = None
    if product.localized:
        card_localized = {
            language: {key: value for key in ("name", "pack") if (value := fields.get(key))}
            for language, fields in product.localized.items()
            if isinstance(fields, dict)
        }
        card_localized = {
            language: fields for language, fields in card_localized.items() if fields
        } or None
    row: dict[str, Any] = {
        "id": product.id,
        "sku": product.sku,
        "name": product.name,
        # Keep the compatibility fields while avoiding detail-only payload on
        # every card. The detail route hydrates description and full galleries.
        "description": "",
        "localized": card_localized,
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
        "image": preferred_images[0] if preferred_images else product.image_url,
        # Retain the compatibility gallery for one release. Buyer cards consume
        # only the primary image and hydrate detail on intent/open, while older
        # API clients may still depend on the ordered gallery field.
        "images": preferred_images,
        "imageSources": responsive_sources or [],
        "badge": product.badge,
        "merchandisingBadge": merchandising_badge,
        "discountPercent": discount_percent(pricing.comparison_price, pricing.effective_price),
        "min": product.minimum_order,
        "increment": product.order_increment,
        "maxQuantity": product.max_quantity,
        "showStockToBuyers": show_stock,
        "inventoryEnabled": include_inventory,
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


def discount_percent(old_price: Decimal | None, price: Decimal | None) -> int | None:
    """Return a buyer-safe discount percentage only for a real price reduction."""
    if old_price is None or price is None or old_price <= price or old_price <= 0:
        return None
    return max(1, round(float((old_price - price) / old_price * 100)))


def is_new_product(created_at: datetime | None, *, now: datetime | None = None) -> bool:
    if created_at is None:
        return False
    effective_now = now or datetime.now(timezone.utc)
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    return created_at >= effective_now - timedelta(days=30)


async def best_seller_ids(db: AsyncSession, *, now: datetime | None = None) -> set[int]:
    """Return the deterministic top three delivered products for the last 90 days."""
    effective_now = now or datetime.now(timezone.utc)
    cutoff = effective_now - timedelta(days=90)
    orders = Base.metadata.tables["orders"]
    order_items = Base.metadata.tables["order_items"]
    rows = (
        await db.execute(
            select(
                order_items.c.product_id,
                func.sum(order_items.c.quantity).label("case_quantity"),
                func.count(func.distinct(orders.c.id)).label("order_count"),
            )
            .select_from(order_items.join(orders, orders.c.id == order_items.c.order_id))
            .where(orders.c.status == "delivered", orders.c.created_at >= cutoff)
            .group_by(order_items.c.product_id)
            .having(func.count(func.distinct(orders.c.id)) >= 3)
            .having(func.sum(order_items.c.quantity) >= 10)
            .order_by(
                func.sum(order_items.c.quantity).desc(),
                func.count(func.distinct(orders.c.id)).desc(),
                order_items.c.product_id.asc(),
            )
            .limit(3)
        )
    ).all()
    return {int(row.product_id) for row in rows}


async def cached_best_seller_ids(db: AsyncSession) -> set[int]:
    scope = _cache_scope(db)
    if scope is None:
        return await best_seller_ids(db)
    return await _best_seller_cache.get_or_load(scope, lambda: best_seller_ids(db))


async def cached_category_localizations(db: AsyncSession) -> dict[str, dict[str, str]]:
    scope = _cache_scope(db)

    async def load() -> dict[str, dict[str, str]]:
        records = (
            await db.execute(
                select(ProductCategory.name, ProductCategory.localized).where(
                    effective_category_condition()
                )
            )
        ).all()
        return {name: localized for name, localized in records if localized}

    if scope is None:
        return await load()
    return await _category_localization_cache.get_or_load(scope, load)


async def next_catalog_offer_boundary(db: AsyncSession, as_of: datetime) -> datetime | None:
    conditions = [*_build_filter_conditions(as_of=as_of), Product.offer_price.is_not(None)]
    # Separate indexed minima avoid scanning/loading a Python product list.
    start_query = (
        select(func.min(Product.offer_starts_at))
        .where(*conditions, Product.offer_starts_at > as_of)
        .scalar_subquery()
    )
    end_query = (
        select(func.min(Product.offer_ends_at))
        .where(*conditions, Product.offer_ends_at > as_of)
        .scalar_subquery()
    )
    start, end = (await db.execute(select(start_query, end_query))).one()
    return min((value for value in (start, end) if value is not None), default=None)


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
    include_facets: bool = True,
    as_of: datetime | None = None,
    next_boundary: datetime | None = None,
    pricing_context: PricingContext | None = None,
) -> tuple[list[dict[str, Any]], str | None, int | None, dict[str, Any] | None]:
    as_of = as_of or datetime.now(timezone.utc)
    sort_field, descending = parse_catalog_sort(sort)
    if limit <= 0:
        raise HTTPException(status_code=422, detail="Invalid page limit")

    list_conditions = _build_filter_conditions(
        search=search,
        category=category,
        on_offer=on_offer,
        in_stock=in_stock,
        enable_inventory=enable_inventory,
        as_of=as_of,
    )
    context_key = (
        hashlib.sha256(
            json.dumps(
                [
                    pricing_context.principal_id,
                    pricing_context.buyer_id,
                    pricing_context.category_id,
                    pricing_context.assignment_version,
                    pricing_context.pricing_revision,
                    sort,
                    search,
                    category,
                    on_offer,
                    in_stock,
                    enable_inventory,
                ],
                separators=(",", ":"),
            ).encode()
        ).hexdigest()
        if pricing_context is not None
        else None
    )
    price_sql = (
        context_price_expression(
            Product, context=pricing_context, as_of=as_of, quantity=Product.minimum_order
        )
        if pricing_context is not None
        else None
    )
    cursor_condition = _build_cursor_condition(
        sort_field, descending, cursor, as_of, price_expression=price_sql, context_key=context_key
    )
    if cursor_condition is not None:
        list_conditions.append(cursor_condition)

    data_query = (
        select(Product)
        .options(
            selectinload(Product.images).selectinload(ProductImage.enhancement),
            selectinload(Product.additional_category_links),
        )
        .where(*list_conditions)
        .limit(limit + 1)
    )
    data_query = _apply_sort(data_query, sort_field, descending, as_of, price_expression=price_sql)
    records = (await db.execute(data_query)).scalars().all()

    best_sellers = await cached_best_seller_ids(db) if records else set()

    has_next = len(records) > limit
    if has_next:
        records = records[:limit]

    prices = (
        await load_catalog_prices(db, pricing_context, records, as_of=as_of)
        if pricing_context is not None
        else {}
    )
    next_cursor = None
    if has_next and records:
        last_product = records[-1]
        next_cursor = encode_catalog_cursor(
            (
                prices[last_product.id][0].effective_price
                if pricing_context is not None
                else resolve_product_price(last_product, as_of).effective_price
            )
            if sort_field == "price"
            else getattr(last_product, sort_field),
            last_product.id,
            next_boundary,
            context_key=context_key,
        )

    total: int | None = None
    metadata: dict[str, Any] | None = None
    if include_facets:
        facet_base_conditions = _build_filter_conditions(
            search=search,
            category=None,
            on_offer=on_offer,
            in_stock=in_stock,
            enable_inventory=enable_inventory,
            as_of=as_of,
        )
        hierarchy = project_categories((await db.execute(select(ProductCategory))).scalars().all())
        active_nodes = [row for row in hierarchy if row["effectiveActive"]]
        category_localized = {
            row["name"]: row["localized"] for row in active_nodes if row["localized"]
        }
        # Keep the product-only filter inside its own CTE. Search predicates
        # include legacy SQL with unqualified product columns; applying them
        # beside a category join would make fields such as `name` ambiguous.
        filtered_products = (
            select(Product.id.label("product_id"))
            .where(*facet_base_conditions)
            .cte("catalog_filtered_products")
        )
        primary_assignments = (
            select(filtered_products.c.product_id, ProductCategory.id.label("category_id"))
            .select_from(filtered_products)
            .join(Product, Product.id == filtered_products.c.product_id)
            .join(ProductCategory, ProductCategory.name == Product.category)
        )
        additional_assignments = (
            select(
                filtered_products.c.product_id,
                ProductAdditionalCategory.category_id.label("category_id"),
            )
            .select_from(filtered_products)
            .join(
                ProductAdditionalCategory,
                ProductAdditionalCategory.product_id == filtered_products.c.product_id,
            )
            .join(ProductCategory, ProductCategory.id == ProductAdditionalCategory.category_id)
            .where(effective_category_condition())
        )
        assignments = union_all(primary_assignments, additional_assignments).cte(
            "catalog_category_assignments"
        )
        unique_assignments = (
            select(assignments.c.product_id, assignments.c.category_id)
            .distinct()
            .cte("catalog_unique_category_assignments")
        )
        target_pairs = [
            (ancestor_id, row["id"])
            for row in active_nodes
            for ancestor_id in [*row["ancestorIds"], row["id"]]
        ]
        if target_pairs:
            category_targets = union_all(
                *[
                    select(
                        literal(target_id).label("target_category_id"),
                        literal(assigned_id).label("assigned_category_id"),
                    )
                    for target_id, assigned_id in target_pairs
                ]
            ).cte("catalog_category_targets")
            category_count_rows = (
                await db.execute(
                    select(
                        category_targets.c.target_category_id,
                        func.count(func.distinct(unique_assignments.c.product_id)).label("count"),
                    )
                    .join(
                        unique_assignments,
                        unique_assignments.c.category_id == category_targets.c.assigned_category_id,
                    )
                    .group_by(category_targets.c.target_category_id)
                )
            ).all()
        else:
            category_count_rows = []

        stock_conditions = facet_base_conditions
        if enable_inventory:
            stock_conditions = stock_conditions + [
                Product.stock - Product.reserved_stock - Product.non_sellable_stock > 0
            ]
        price_bucket_expression = func.floor(
            (price_sql if price_sql is not None else effective_price_expression(Product, as_of))
            / literal_column("5000")
        )
        aggregate_and_bucket_rows = (
            await db.execute(
                union_all(
                    select(
                        literal("aggregate").label("row_type"),
                        func.count()
                        .filter(
                            *_build_filter_conditions(
                                search=search,
                                category=category,
                                on_offer=on_offer,
                                in_stock=in_stock,
                                enable_inventory=enable_inventory,
                                as_of=as_of,
                            )
                        )
                        .label("total_count"),
                        func.count().filter(*stock_conditions).label("in_stock_count"),
                        func.count()
                        .filter(
                            legacy_or_active_offer_expression(Product, as_of),
                            *facet_base_conditions,
                        )
                        .label("offer_count"),
                        literal(None).label("bucket"),
                        literal(None).label("bucket_count"),
                    ).select_from(Product),
                    select(
                        literal("bucket").label("row_type"),
                        literal(None).label("total_count"),
                        literal(None).label("in_stock_count"),
                        literal(None).label("offer_count"),
                        price_bucket_expression.label("bucket"),
                        func.count(Product.id).label("bucket_count"),
                    )
                    .where(*facet_base_conditions)
                    .group_by(price_bucket_expression),
                )
            )
        ).all()
        aggregate_counts = next(
            row for row in aggregate_and_bucket_rows if row.row_type == "aggregate"
        )
        total = int(aggregate_counts.total_count or 0)
        price_buckets = []
        for row in aggregate_and_bucket_rows:
            if row.row_type != "bucket":
                continue
            if row.bucket is None:
                raise HTTPException(409, detail="CATALOG_PRICE_CONTEXT_CHANGED")
            start = int(row.bucket) * 5000
            price_buckets.append(
                {
                    "min": float(start),
                    "max": float(start + 4999.99),
                    "count": int(row.bucket_count),
                }
            )
        price_buckets.sort(key=lambda item: item["min"])

        counts_by_id = {
            int(row._mapping["target_category_id"]): int(row._mapping["count"])
            for row in category_count_rows
        }
        subtree_counts = {row["name"]: counts_by_id.get(row["id"], 0) for row in active_nodes}
        metadata = {
            "totalCount": total,
            "inStockCount": int(aggregate_counts.in_stock_count or 0),
            "offerCount": int(aggregate_counts.offer_count or 0),
            "categoryCounts": subtree_counts,
            "priceBuckets": price_buckets,
        }

    if include_facets:
        scope = _cache_scope(db)
        if scope is not None:
            _category_localization_cache.set(scope, category_localized)
    else:
        category_localized = await cached_category_localizations(db)
    include_inventory = enable_inventory
    items = [
        catalog_product_row(
            product,
            include_inventory=include_inventory,
            as_of=as_of,
            pricing_snapshot=prices[product.id][0] if pricing_context is not None else None,
            quantity_pricing_available=prices[product.id][1]
            if pricing_context is not None
            else False,
            category_localized=category_localized,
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
    return items, next_cursor, total, metadata

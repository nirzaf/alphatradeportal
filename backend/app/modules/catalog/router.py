from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.access import authorize_product_changes
from app.modules.catalog.customer_pricing import bump_pricing_revision
from app.modules.catalog.image_enhancement import enhancement_status
from app.modules.catalog.models import Product
from app.modules.catalog.pricing import OFFER_FIELDS
from app.modules.catalog.products_router import (
    BulkProductsRequest,
    BulkProductUpsert,
    _explicit_sku,
    _insert_new_product,
    _resolve_product_sku,
    execute_bulk_upsert,
)
from app.modules.catalog.schemas import (
    BulkMutationResponse,
    MutationResponse,
    ProductBulkImport,
    ProductCreate,
)
from app.modules.catalog.service import (
    lock_gallery_objects,
    lock_product_categories,
    normalized_image_urls,
    require_active_category,
    sync_additional_categories,
    sync_product_images,
    validate_additional_categories,
)
from app.modules.catalog.transactions import get_catalog_db
from app.modules.catalog.validation import (
    LEGACY_PIECES_PER_UNIT,
    validate_new_selling_unit,
    validate_projected_product,
)
from app.platform.auth.access import require_catalog_manager
from app.platform.auth.identity import AuthenticatedUser
from app.platform.inventory_hooks import prepare_inventory_products
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.observability.observability import get_request_id, log_event

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


@router.post("/catalog")
async def upsert_product(
    body: ProductCreate,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> MutationResponse:
    await authorize_product_changes(db, admin, body.model_dump(), None)
    # The request middleware binds the correlated request id to the log context.
    request_id = get_request_id()
    validate_new_selling_unit(body, require_count=True, validate=True)
    validate_projected_product(body.model_dump(exclude_unset=True))
    supplied_sku = _explicit_sku(body.sku)
    sku_generated = supplied_sku is None
    if supplied_sku is not None:
        sku = supplied_sku
        existing = (
            await db.execute(select(Product.id).where(Product.sku == sku))
        ).scalar_one_or_none()
        if existing is not None:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS")
    product_ids = await prepare_inventory_products(db, 1, actor_id=admin.id, request_id=request_id)
    category = await require_active_category(db, body.category.strip())
    categories = await lock_product_categories(db, [category.name])
    additional_categories = validate_additional_categories(
        categories, body.additional_category_ids, category.name
    )
    # Captured once, before any insert attempt: generation uses the resolved
    # name, and retries never read ORM attributes after a savepoint rollback.
    category_name = category.name
    if supplied_sku is None:
        sku = await _resolve_product_sku(db, None, category_name)
    else:
        sku = supplied_sku
    image_urls = normalized_image_urls(body.image_urls, body.image_url)
    # Gallery locks belong to the outer transaction and survive insert retries.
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
        offer_price=body.offer_price,
        offer_starts_at=body.offer_starts_at,
        offer_ends_at=body.offer_ends_at,
        stock=body.stock,
        localized=body.localized,
        show_stock_to_buyers=body.show_stock_to_buyers,
        image_url=image_urls[0] if image_urls else None,
        active=True,
    )
    sync_additional_categories(product, additional_categories)
    # Same bounded generated-SKU retry and explicit-SKU 409 as the canonical route.
    sku = await _insert_new_product(
        db,
        product,
        sku_generated=sku_generated,
        request_id=request_id,
        actor_user_id=admin.id,
    )
    if sku_generated:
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
    await sync_product_images(db, product, image_urls, lifecycle_locked=True)
    await record_audit_event(
        db,
        event_type="product_created",
        actor_id=admin.id,
        target_type="product",
        target_id=product.id,
        new={
            "sku": sku,
            "price": str(body.price),
            "price_unit": body.price_unit,
            "pieces_per_unit": body.pieces_per_unit,
            "custom_unit_label": body.custom_unit_label,
        },
        request_id=request_id,
    )
    if OFFER_FIELDS.intersection(body.model_fields_set):
        await record_audit_event(
            db,
            event_type="product_offer_updated",
            actor_id=admin.id,
            target_type="product",
            target_id=product.id,
            new={
                key: str(getattr(product, key, None))
                for key in (*OFFER_FIELDS, "price", "old_price")
            },
            request_id=request_id,
        )
    await bump_pricing_revision(db)
    return MutationResponse(
        ok=True, product={"id": product.id, "imageAssets": await enhancement_status(db, product.id)}
    )


@router.put("/catalog")
async def bulk_upsert_products(
    body: ProductBulkImport,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> BulkMutationResponse:
    canonical_rows = []
    for product in body.products:
        row = {
            # Forward only a supplied, non-blank SKU. An omitted or blank legacy
            # SKU validates to None, and passing None explicitly would hit the
            # canonical explicit-null rejection instead of generating.
            **_supplied_sku_field(product),
            "name": product.name,
            "description": product.description,
            "category": product.category,
            "pack": product.pack,
            "price": product.price,
            "show_stock_to_buyers": product.show_stock_to_buyers,
            "localized": product.localized,
            "image_url": product.image_url,
            "image_urls": product.image_urls,
        }
        if "stock" in product.model_fields_set:
            row["stock"] = product.stock
        if "expected_updated_at" in product.model_fields_set:
            row["expected_updated_at"] = product.expected_updated_at
        if "price_unit" in product.model_fields_set:
            row["price_unit"] = product.price_unit
            if (
                "pieces_per_unit" not in product.model_fields_set
                and product.pieces_per_unit is not None
                and product.price_unit in (*LEGACY_PIECES_PER_UNIT, "each")
            ):
                row["pieces_per_unit"] = product.pieces_per_unit
        if "pieces_per_unit" in product.model_fields_set:
            row["pieces_per_unit"] = product.pieces_per_unit
        if "custom_unit_label" in product.model_fields_set:
            row["custom_unit_label"] = product.custom_unit_label
        if "additional_category_ids" in product.model_fields_set:
            row["additional_category_ids"] = product.additional_category_ids
        row.update({key: getattr(product, key) for key in OFFER_FIELDS & product.model_fields_set})
        canonical_rows.append(BulkProductUpsert(**row))
    canonical_body = BulkProductsRequest(products=canonical_rows)
    result = await execute_bulk_upsert(
        canonical_body,
        request,
        db,
        admin,
        legacy_fields=[
            product.model_fields_set
            | (
                {"pieces_per_unit"}
                if "price_unit" in product.model_fields_set
                and "pieces_per_unit" not in product.model_fields_set
                and product.price_unit in (*LEGACY_PIECES_PER_UNIT, "each")
                else set()
            )
            for product in body.products
        ],
    )
    return BulkMutationResponse(
        ok=True,
        count=int(result["created"]) + int(result["updated"]),
    )


def _supplied_sku_field(product: ProductCreate) -> dict[str, Any]:
    if "sku" in product.model_fields_set and product.sku is not None:
        return {"sku": product.sku}
    return {}

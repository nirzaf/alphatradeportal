from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.image_enhancement import enhancement_status
from app.modules.catalog.models import Product
from app.modules.catalog.products_router import BulkProductsRequest, bulk_upsert
from app.modules.catalog.products_router import ProductCreate as CanonicalProductCreate
from app.modules.catalog.schemas import (
    BulkMutationResponse,
    MutationResponse,
    ProductBulkImport,
    ProductCreate,
)
from app.modules.catalog.service import (
    normalized_image_urls,
    require_active_category,
    sync_product_images,
)
from app.platform.auth.access import require_catalog_manager
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_db

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


@router.post("/catalog")
async def upsert_product(
    body: ProductCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> MutationResponse:
    existing = (
        await db.execute(select(Product.id).where(Product.sku == body.sku))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS")
    category = await require_active_category(db, body.category)
    image_urls = normalized_image_urls(body.image_urls, body.image_url)
    product = Product(
        sku=body.sku,
        name=body.name,
        category=category.name,
        pack=body.pack,
        price=body.price,
        stock=body.stock,
        localized=body.localized,
        show_stock_to_buyers=body.show_stock_to_buyers,
        image_url=image_urls[0] if image_urls else None,
        active=True,
    )
    db.add(product)
    try:
        await db.flush()
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS"
        ) from error
    await sync_product_images(db, product, image_urls)
    return MutationResponse(
        ok=True, product={"id": product.id, "imageAssets": await enhancement_status(db, product.id)}
    )


@router.put("/catalog")
async def bulk_upsert_products(
    body: ProductBulkImport,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> BulkMutationResponse:
    canonical_body = BulkProductsRequest(
        products=[
            CanonicalProductCreate(
                sku=product.sku,
                name=product.name,
                description=product.description,
                category=product.category,
                pack=product.pack,
                price=product.price,
                stock=product.stock,
                show_stock_to_buyers=product.show_stock_to_buyers,
                localized=product.localized,
                image_url=product.image_url,
                image_urls=product.image_urls,
            )
            for product in body.products
        ]
    )
    result = await bulk_upsert(canonical_body, request, db, admin)
    return BulkMutationResponse(
        ok=True,
        count=int(result["created"]) + int(result["updated"]),
    )

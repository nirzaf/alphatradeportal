from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.database import get_db
from app.security.permissions import require_role
from app.models.product import Product
from app.models.user import User
from app.routers.products import BulkProductsRequest, ProductCreate as CanonicalProductCreate, bulk_upsert
from app.schemas.product import BulkMutationResponse, MutationResponse, ProductBulkImport, ProductCreate
from app.services.product_catalog import normalized_image_urls, require_active_category, sync_product_images
from app.services.image_enhancement import enhancement_status

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.post("/catalog")
async def upsert_product(
    body: ProductCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> MutationResponse:
    existing = (await db.execute(select(Product.id).where(Product.sku == body.sku))).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS")
    category = await require_active_category(db, body.category)
    image_urls = normalized_image_urls(body.image_urls, body.image_url)
    product = Product(
        sku=body.sku, name=body.name, category=category.name, pack=body.pack,
        price=body.price, stock=body.stock, image_url=image_urls[0] if image_urls else None,
        active=True,
    )
    db.add(product)
    try:
        await db.flush()
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="SKU_ALREADY_EXISTS") from error
    await sync_product_images(db, product, image_urls)
    return MutationResponse(ok=True, product={"id": product.id, "imageAssets": await enhancement_status(db, product.id)})


@router.put("/catalog")
async def bulk_upsert_products(
    body: ProductBulkImport,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> BulkMutationResponse:
    canonical_body = BulkProductsRequest(products=[
        CanonicalProductCreate(
            sku=product.sku,
            name=product.name,
            category=product.category,
            pack=product.pack,
            price=product.price,
            stock=product.stock,
            image_url=product.image_url,
            image_urls=product.image_urls,
        )
        for product in body.products
    ])
    result = await bulk_upsert(canonical_body, request, db, admin)
    return BulkMutationResponse(
        ok=True,
        count=int(result["created"]) + int(result["updated"]),
    )

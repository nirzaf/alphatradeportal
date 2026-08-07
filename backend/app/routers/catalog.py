from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.security.permissions import require_role
from app.models.product import Product
from app.models.user import User
from app.schemas.product import BulkMutationResponse, MutationResponse, ProductBulkImport, ProductCreate
from app.services.product_catalog import ensure_category, normalized_image_urls, sync_product_images
from app.services.image_enhancement import enqueue_product_images

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.post("/catalog")
async def upsert_product(
    body: ProductCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> MutationResponse:

    sql = text("""
        INSERT INTO products (sku, name, category, pack, price, stock, image_url, active)
        VALUES (:sku, :name, :category, :pack, :price, :stock, :image_url, true)
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name, category = EXCLUDED.category,
            pack = EXCLUDED.pack, price = EXCLUDED.price,
            stock = EXCLUDED.stock, image_url = EXCLUDED.image_url, active = true
        RETURNING id
    """)
    image_urls = normalized_image_urls(body.image_urls, body.image_url)
    result = await db.execute(sql, {
        "sku": body.sku, "name": body.name, "category": body.category,
        "pack": body.pack, "price": body.price, "stock": body.stock,
        "image_url": image_urls[0] if image_urls else None,
    })
    product_id = result.scalar_one()
    product = await db.get(Product, product_id)
    await sync_product_images(db, product, image_urls)
    await ensure_category(db, body.category)
    await enqueue_product_images(db, product_id)
    return MutationResponse(ok=True)


@router.put("/catalog")
async def bulk_upsert_products(
    body: ProductBulkImport,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> BulkMutationResponse:

    sql = text("""
        INSERT INTO products (sku, name, category, pack, price, stock, image_url, active)
        VALUES (:sku, :name, :category, :pack, :price, :stock, :image_url, true)
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name, category = EXCLUDED.category,
            pack = EXCLUDED.pack, price = EXCLUDED.price,
            stock = EXCLUDED.stock, image_url = EXCLUDED.image_url, active = true
        RETURNING id
    """)
    count = 0
    for p in body.products:
        if not p.sku or not p.name:
            continue
        image_urls = normalized_image_urls(p.image_urls, p.image_url)
        result = await db.execute(sql, {
            "sku": p.sku, "name": p.name, "category": p.category,
            "pack": p.pack, "price": p.price, "stock": p.stock,
            "image_url": image_urls[0] if image_urls else None,
        })
        product = await db.get(Product, result.scalar_one())
        await sync_product_images(db, product, image_urls)
        await ensure_category(db, p.category)
        await enqueue_product_images(db, product.id)
        count += 1
    return BulkMutationResponse(ok=True, count=count)

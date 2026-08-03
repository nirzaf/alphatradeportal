from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import require_role
from app.models.product import Product
from app.models.user import User
from app.schemas.product import ProductBulkImport, ProductCreate

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.post("/catalog")
async def upsert_product(
    body: ProductCreate,
    db: AsyncSession = Depends(get_db),
    _admin: User = Depends(require_role("admin")),
):
    if not body.sku or not body.name or not body.category:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="sku, name and category are required")

    sql = text("""
        INSERT INTO products (sku, name, category, pack, price, stock, active)
        VALUES (:sku, :name, :category, :pack, :price, :stock, true)
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name, category = EXCLUDED.category,
            pack = EXCLUDED.pack, price = EXCLUDED.price,
            stock = EXCLUDED.stock, active = true
    """)
    await db.execute(sql, {
        "sku": body.sku, "name": body.name, "category": body.category,
        "pack": body.pack, "price": body.price, "stock": body.stock,
    })
    return {"ok": True}


@router.put("/catalog")
async def bulk_upsert_products(
    body: ProductBulkImport,
    db: AsyncSession = Depends(get_db),
    _admin: User = Depends(require_role("admin")),
):
    if not body.products:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="products array is required")

    sql = text("""
        INSERT INTO products (sku, name, category, pack, price, stock, active)
        VALUES (:sku, :name, :category, :pack, :price, :stock, true)
        ON CONFLICT (sku) DO UPDATE SET
            name = EXCLUDED.name, category = EXCLUDED.category,
            pack = EXCLUDED.pack, price = EXCLUDED.price,
            stock = EXCLUDED.stock, active = true
    """)
    count = 0
    for p in body.products:
        if not p.sku or not p.name:
            continue
        await db.execute(sql, {
            "sku": p.sku, "name": p.name, "category": p.category,
            "pack": p.pack, "price": p.price, "stock": p.stock,
        })
        count += 1
    return {"ok": True, "count": count}

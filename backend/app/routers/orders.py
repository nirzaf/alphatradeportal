import random
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_role
from app.models.order import Order, OrderItem
from app.models.product import Product
from app.models.user import User
from app.schemas.order import OrderCreate, OrderOut

router = APIRouter(prefix="/api", tags=["orders"])


@router.post("/orders")
async def create_order(
    body: OrderCreate,
    db: AsyncSession = Depends(get_db),
    buyer: User = Depends(require_role("buyer")),
):
    if not body.items:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No items in order")

    # Calculate total and validate products
    total = Decimal("0")
    total_items = 0
    order_items_data = []
    for item in body.items:
        result = await db.execute(select(Product).where(Product.id == item.product_id, Product.active == True))
        product = result.scalar_one_or_none()
        if not product:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Product {item.product_id} not found")
        line_total = product.price * item.quantity
        total += line_total
        total_items += item.quantity
        order_items_data.append({
            "product_id": product.id,
            "quantity": item.quantity,
            "unit_price": product.price,
        })

    # Create order
    order_number = f"AT-{random.randint(10000, 99999)}"
    order_sql = text("""
        INSERT INTO orders (order_number, buyer_id, total_amount, status)
        VALUES (:order_number, :buyer_id, :total_amount, 'processing')
        RETURNING id
    """)
    result = await db.execute(order_sql, {
        "order_number": order_number,
        "buyer_id": buyer.id,
        "total_amount": total,
    })
    order_id = result.scalar_one()

    # Create order items
    for oi in order_items_data:
        item_sql = text("""
            INSERT INTO order_items (order_id, product_id, quantity, unit_price)
            VALUES (:order_id, :product_id, :quantity, :unit_price)
        """)
        await db.execute(item_sql, {"order_id": order_id, **oi})

    return {
        "ok": True,
        "order_number": order_number,
        "total": float(total),
        "items": total_items,
    }


@router.get("/orders")
async def list_orders(
    db: AsyncSession = Depends(get_db),
    buyer: User = Depends(require_role("buyer")),
):
    sql = text("""
        SELECT o.order_number AS id,
               TO_CHAR(o.created_at, 'DD Mon YYYY') AS date,
               o.total_amount AS amount,
               o.status,
               COALESCE(SUM(oi.quantity), 0) AS items
        FROM orders o
        LEFT JOIN order_items oi ON oi.order_id = o.id
        WHERE o.buyer_id = :buyer_id
        GROUP BY o.id
        ORDER BY o.created_at DESC
    """)
    result = await db.execute(sql, {"buyer_id": buyer.id})
    orders = [
        {
            "id": r.id,
            "date": r.date,
            "amount": float(r.amount),
            "status": r.status,
            "items": r.items,
            "buyer": buyer.contact_name,
        }
        for r in result.all()
    ]
    return {"orders": orders}

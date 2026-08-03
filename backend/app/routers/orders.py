import secrets
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.security.permissions import require_role
from app.models.product import Product
from app.models.user import User
from app.schemas.order import OrderCreate, OrderCreateResponse, OrderListResponse, OrderOut

router = APIRouter(prefix="/api", tags=["orders"])


@router.post("/orders")
async def create_order(
    body: OrderCreate,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[User, Depends(require_role("buyer"))],
) -> OrderCreateResponse:
    total = Decimal("0")
    total_items = 0
    order_items_data = []
    for item in body.items:
        result = await db.execute(
            select(Product)
            .where(Product.id == item.product_id, Product.active.is_(True))
            .with_for_update()
        )
        product = result.scalar_one_or_none()
        if not product:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Product {item.product_id} not found or inactive")
        if item.quantity < product.minimum_order:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product {product.name} requires a minimum order of {product.minimum_order}",
            )
        if item.quantity > product.stock:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Insufficient stock for {product.name}")
        line_total = product.price * item.quantity
        total += line_total
        total_items += item.quantity
        product.stock -= item.quantity
        order_items_data.append({
            "product_id": product.id,
            "quantity": item.quantity,
            "unit_price": product.price,
        })

    # Create order
    order_number = f"AT-{secrets.token_hex(5).upper()}"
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

    return OrderCreateResponse(ok=True, order_number=order_number, total=total, items=total_items)


@router.get("/orders")
async def list_orders(
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[User, Depends(require_role("buyer"))],
) -> OrderListResponse:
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
    return OrderListResponse(orders=[OrderOut(**order) for order in orders])

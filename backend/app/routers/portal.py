from fastapi import APIRouter, Depends
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user
from app.models.order import Order, OrderItem
from app.models.product import Product
from app.models.retention import RetentionSnapshot
from app.models.user import User

router = APIRouter(prefix="/api", tags=["portal"])


@router.get("/portal")
async def get_portal_data(
    db: AsyncSession = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    # Products
    products_result = await db.execute(
        select(
            Product.id,
            Product.name,
            Product.category,
            Product.pack,
            Product.price,
            Product.old_price.label("oldPrice"),
            Product.stock,
            Product.image_url.label("image"),
            Product.badge,
            Product.minimum_order.label("min"),
        )
        .where(Product.active == True)
        .order_by(Product.featured_rank, Product.id)
        .limit(100)
    )
    products = [dict(p._mapping) for p in products_result.all()]

    # Retention snapshots
    retention_result = await db.execute(
        select(
            RetentionSnapshot.period_days.label("periodDays"),
            RetentionSnapshot.rate,
            RetentionSnapshot.snapshot_date.label("snapshotDate"),
        )
        .order_by(RetentionSnapshot.snapshot_date, RetentionSnapshot.period_days)
    )
    retention = [
        {
            "periodDays": r.periodDays,
            "rate": float(r.rate),
            "snapshotDate": r.snapshotDate.isoformat() if r.snapshotDate else "",
        }
        for r in retention_result.all()
    ]

    # User retention
    user_retention_sql = text("""
        SELECT u.id, u.business_name AS business, u.contact_name AS contact, u.status,
               TO_CHAR(COALESCE(MAX(o.created_at), u.last_active_at), 'DD Mon YYYY') AS "lastActive",
               COUNT(DISTINCT o.id) AS orders,
               LEAST(100, COUNT(DISTINCT CASE WHEN o.created_at >= NOW() - INTERVAL '7 days'
                     THEN DATE(o.created_at) END) * 20) AS "retention7",
               LEAST(100, COUNT(DISTINCT CASE WHEN o.created_at >= NOW() - INTERVAL '30 days'
                     THEN DATE(o.created_at) END) * 20) AS "retention30",
               LEAST(100, COUNT(DISTINCT CASE WHEN o.created_at >= NOW() - INTERVAL '90 days'
                     THEN DATE(o.created_at) END) * 12) AS "retention90"
        FROM users u
        LEFT JOIN orders o ON o.buyer_id = u.id
        WHERE u.role = 'buyer'
        GROUP BY u.id
        ORDER BY "retention30" DESC, "lastActive" DESC
    """)
    ur_result = await db.execute(user_retention_sql)
    user_retention = [
        {
            "id": r.id,
            "business": r.business,
            "contact": r.contact,
            "status": r.status,
            "lastActive": r.lastActive or "",
            "orders": r.orders,
            "retention7": r.retention7,
            "retention30": r.retention30,
            "retention90": r.retention90,
        }
        for r in ur_result.all()
    ]

    # Recent orders
    orders_sql = text("""
        SELECT o.order_number AS id,
               TO_CHAR(o.created_at, 'DD Mon YYYY') AS date,
               o.total_amount AS amount,
               o.status,
               COALESCE(SUM(oi.quantity), 0) AS items
        FROM orders o
        LEFT JOIN order_items oi ON oi.order_id = o.id
        GROUP BY o.id
        ORDER BY o.created_at DESC
        LIMIT 8
    """)
    orders_result = await db.execute(orders_sql)
    orders = [
        {
            "id": r.id,
            "date": r.date,
            "amount": float(r.amount),
            "status": r.status,
            "items": r.items,
            "buyer": None,
        }
        for r in orders_result.all()
    ]

    # Stats
    stats_sql = text("""
        SELECT
            (SELECT COUNT(*) FROM users WHERE role='buyer' AND status='active') AS "activeBuyers",
            (SELECT COUNT(*) FROM users WHERE role='buyer' AND status='pending') AS "pendingBuyers",
            (SELECT COUNT(*) FROM orders) AS "totalOrders",
            (SELECT COALESCE(SUM(total_amount), 0) FROM orders) AS "grossOrderValue",
            (SELECT COUNT(*) FROM products WHERE active=true) AS "totalProducts",
            (SELECT COUNT(*) FROM products WHERE stock > 0 AND active=true) AS "inStockProducts"
    """)
    stats_result = await db.execute(stats_sql)
    stats_row = stats_result.first()
    stats = {
        "activeBuyers": stats_row.activeBuyers,
        "pendingBuyers": stats_row.pendingBuyers,
        "totalOrders": stats_row.totalOrders,
        "grossOrderValue": float(stats_row.grossOrderValue),
        "totalProducts": stats_row.totalProducts,
        "inStockProducts": stats_row.inStockProducts,
    } if stats_row else None

    return {
        "products": products,
        "retention": retention,
        "userRetention": user_retention,
        "orders": orders,
        "stats": stats,
    }

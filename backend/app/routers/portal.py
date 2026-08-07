from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.security.permissions import ActiveUser
from app.models.notification import Notification
from app.models.product import Product, ProductCategory, ProductImage
from app.models.retention import RetentionSnapshot
from app.schemas.portal import (
    OrderRow,
    PortalResponse,
    PortalStats,
    ProductRow,
    RetentionRow,
    UserRetentionRow,
)

router = APIRouter(prefix="/api", tags=["portal"])


@router.get("/portal", response_model=PortalResponse)
async def get_portal_data(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: ActiveUser,
) -> PortalResponse:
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
        .where(Product.active.is_(True))
        .order_by(Product.featured_rank, Product.id)
        .limit(1000)
    )
    product_rows = products_result.all()
    product_ids = [row.id for row in product_rows]
    image_rows = (
        await db.execute(
            select(ProductImage.product_id, ProductImage.url)
            .where(ProductImage.product_id.in_(product_ids))
            .order_by(ProductImage.product_id, ProductImage.position)
        )
    ).all() if product_ids else []
    images_by_product: dict[int, list[str]] = {}
    for image_row in image_rows:
        images_by_product.setdefault(image_row.product_id, []).append(image_row.url)
    products = []
    for row in product_rows:
        values = dict(row._mapping)
        images = images_by_product.get(row.id, [])
        legacy_image = values.get("image")
        if legacy_image and legacy_image not in images:
            images.insert(0, legacy_image)
        values["images"] = images
        products.append(ProductRow(**values))

    categories = list((await db.execute(
        select(ProductCategory.name)
        .where(ProductCategory.active.is_(True))
        .order_by(ProductCategory.sort_order, ProductCategory.name)
    )).scalars().all())

    unread_result = await db.execute(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == current_user.id, Notification.read_at.is_(None))
    )
    unread_notifications = int(unread_result.scalar_one())

    is_admin = current_user.role == "admin"
    retention: list[RetentionRow] = []
    user_retention: list[UserRetentionRow] = []

    if is_admin:
        retention_result = await db.execute(
            select(
                RetentionSnapshot.period_days.label("periodDays"),
                RetentionSnapshot.rate,
                RetentionSnapshot.snapshot_date.label("snapshotDate"),
            ).order_by(RetentionSnapshot.snapshot_date, RetentionSnapshot.period_days)
        )
        retention = [
            RetentionRow(
                periodDays=row.periodDays,
                rate=row.rate,
                snapshotDate=row.snapshotDate.isoformat(),
            )
            for row in retention_result.all()
        ]

        user_retention_result = await db.execute(text("""
            SELECT u.id, u.business_name AS business, u.contact_name AS contact, u.status,
                   TO_CHAR(COALESCE(MAX(o.created_at), u.last_active_at), 'DD Mon YYYY') AS "lastActive",
                   COUNT(DISTINCT o.id) AS orders,
                   LEAST(100, COUNT(DISTINCT CASE WHEN o.created_at >= NOW() - INTERVAL '7 days'
                         THEN DATE(o.created_at) END) * 20) AS "retention7",
                   LEAST(100, COUNT(DISTINCT CASE WHEN o.created_at >= NOW() - INTERVAL '30 days'
                         THEN DATE(o.created_at) END) * 20) AS "retention30",
                   LEAST(100, COUNT(DISTINCT CASE WHEN o.created_at >= NOW() - INTERVAL '90 days'
                         THEN DATE(o.created_at) END) * 12) AS "retention90"
            FROM portal_users u
            LEFT JOIN orders o ON o.buyer_id = u.id
            WHERE u.role = 'buyer'
            GROUP BY u.id
            ORDER BY "retention30" DESC, "lastActive" DESC NULLS LAST
        """))
        user_retention = [UserRetentionRow(**dict(row._mapping)) for row in user_retention_result.all()]

    if is_admin:
        order_query = """
            SELECT o.order_number AS id,
                   TO_CHAR(o.created_at, 'DD Mon YYYY') AS date,
                   o.total_amount AS amount,
                   o.status,
                   COALESCE(SUM(oi.quantity), 0) AS items,
                   u.contact_name AS buyer
            FROM orders o
            JOIN portal_users u ON u.id = o.buyer_id
            LEFT JOIN order_items oi ON oi.order_id = o.id
            GROUP BY o.id, u.contact_name
            ORDER BY o.created_at DESC
            LIMIT 100
        """
        order_result = await db.execute(text(order_query))
    else:
        order_query = """
            SELECT o.order_number AS id,
                   TO_CHAR(o.created_at, 'DD Mon YYYY') AS date,
                   o.total_amount AS amount,
                   o.status,
                   COALESCE(SUM(oi.quantity), 0) AS items,
                   u.contact_name AS buyer
            FROM orders o
            JOIN portal_users u ON u.id = o.buyer_id
            LEFT JOIN order_items oi ON oi.order_id = o.id
            WHERE o.buyer_id = :buyer_id
            GROUP BY o.id, u.contact_name
            ORDER BY o.created_at DESC
            LIMIT 100
        """
        order_result = await db.execute(
            text(order_query),
            {"buyer_id": current_user.id},
        )
    orders = [OrderRow(**dict(row._mapping)) for row in order_result.all()]

    stats = None
    if is_admin:
        stats_result = await db.execute(text("""
            SELECT
                (SELECT COUNT(*) FROM portal_users WHERE role='buyer' AND status='active') AS "activeBuyers",
                (SELECT COUNT(*) FROM portal_users WHERE role='buyer' AND status IN ('pending', 'pending_approval')) AS "pendingBuyers",
                (SELECT COUNT(*) FROM orders) AS "totalOrders",
                (SELECT COALESCE(SUM(total_amount), 0) FROM orders) AS "grossOrderValue",
                (SELECT COUNT(*) FROM products WHERE active=true) AS "totalProducts",
                (SELECT COUNT(*) FROM products WHERE stock > 0 AND active=true) AS "inStockProducts"
        """))
        row = stats_result.first()
        if row:
            stats = PortalStats(
                activeBuyers=row.activeBuyers,
                pendingBuyers=row.pendingBuyers,
                totalOrders=row.totalOrders,
                grossOrderValue=row.grossOrderValue,
                totalProducts=row.totalProducts,
                inStockProducts=row.inStockProducts,
            )

    return PortalResponse(
        products=products,
        categories=categories,
        retention=retention,
        userRetention=user_retention,
        orders=orders,
        stats=stats,
        unreadNotifications=unread_notifications,
    )

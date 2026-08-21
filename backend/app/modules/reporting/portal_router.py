from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.platform.database.database import get_db
from app.platform.auth.access import ActiveUser
from app.platform.settings.runtime_values import get_runtime_values
from app.modules.notifications.public import Notification
from app.modules.catalog.public import Product, ProductCategory, ProductImage
from app.modules.reporting.models import RetentionSnapshot
from app.platform.observability.observability import log_event
from app.modules.reporting.schemas import (
    OrderRow,
    PortalResponse,
    PortalStats,
    ProductRow,
    RetentionRow,
    UserRetentionRow,
)

router = APIRouter(prefix="/api/v1", tags=["portal"])


@router.get("/portal", response_model=PortalResponse)
async def get_portal_data(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: ActiveUser,
) -> PortalResponse:
    is_admin = current_user.role == "admin"
    runtime_values = await get_runtime_values(db)
    enable_inventory = bool(runtime_values.get("enable_inventory", False))
    # Staff catalog management is server-paginated. Avoid transferring the old
    # 1,000-row bootstrap payload to the Admin SPA on every portal refresh.
    product_records = [] if is_admin else (
        await db.execute(
            select(Product)
            .options(selectinload(Product.images).selectinload(ProductImage.enhancement))
            .where(
                Product.active.is_(True),
                select(ProductCategory.id).where(
                    ProductCategory.name == Product.category,
                    ProductCategory.active.is_(True),
                ).exists(),
            )
            .order_by(Product.featured_rank, Product.id)
            .limit(1000)
        )
    ).scalars().all()
    category_records = list((await db.execute(
        select(ProductCategory).where(ProductCategory.active.is_(True))
    )).scalars().all())
    category_localized = {
        category.name: category.localized
        for category in category_records
        if hasattr(category, "name") and getattr(category, "localized", None)
    }
    products = []
    for product in product_records:
        images = product.preferred_image_urls
        show_stock = bool(getattr(product, "show_stock_to_buyers", False))
        is_in_stock = (product.available_stock > 0) if enable_inventory else (product.stock > 0 if product.stock is not None else True)
        values = {
            "id": product.id,
            "sku": product.sku,
            "name": product.name,
            "description": product.description or "",
            "localized": product.localized,
            "category": product.category,
            "categoryLocalized": category_localized.get(product.category),
            "pack": product.pack,
            "price": product.price,
            "oldPrice": product.old_price,
            "stock": (product.available_stock if enable_inventory else product.stock) if show_stock else None,
            "inStock": is_in_stock,
            "availability": "in_stock" if is_in_stock else "out_of_stock",
            "showStockToBuyers": show_stock,
            "image": images[0] if images else product.image_url,
            "badge": product.badge,
            "min": product.minimum_order or 1,
        }
        legacy_image = values.get("image")
        if legacy_image and legacy_image not in images:
            images.insert(0, legacy_image)
        values["images"] = images
        products.append(ProductRow(**values))

    categories = [category.name if hasattr(category, "name") else category for category in category_records]

    unread_result = await db.execute(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == current_user.id, Notification.read_at.is_(None))
    )
    unread_notifications = int(unread_result.scalar_one())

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
                   TO_CHAR(COALESCE(u.last_active_at, MAX(o.created_at), u.created_at), 'DD Mon YYYY') AS "lastActive",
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
        log_event(
            action="portal.buyer_activity_matrix.viewed",
            message=f"Buyer activity matrix computed for {len(user_retention)} buyers",
            outcome="success",
            buyers_count=len(user_retention),
            retention_snapshots_count=len(retention),
        )

    if is_admin:
        order_query = """
            SELECT o.order_number AS id,
                   TO_CHAR(o.created_at, 'DD Mon YYYY') AS date,
                   o.total_amount AS amount,
                   o.status,
                   COALESCE(SUM(oi.quantity), 0) AS items,
                   u.contact_name AS buyer,
                   (o.status IN ('approved','processing','dispatched','delivered') AND o.invoice_generated_at IS NOT NULL AND o.invoice_asset_id IS NOT NULL AND o.invoice_revoked_at IS NULL AND o.invoice_version > 0) AS invoice_available,
                   o.invoice_generated_at::text AS invoice_generated_at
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
                   u.contact_name AS buyer,
                   (o.status IN ('approved','processing','dispatched','delivered') AND o.invoice_generated_at IS NOT NULL AND o.invoice_asset_id IS NOT NULL AND o.invoice_revoked_at IS NULL AND o.invoice_version > 0) AS invoice_available,
                   o.invoice_generated_at::text AS invoice_generated_at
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
                (SELECT COUNT(*) FROM portal_users WHERE role='buyer' AND status IN ('email_unverified', 'pending', 'pending_approval')) AS "pendingBuyers",
                (SELECT COUNT(*) FROM orders) AS "totalOrders",
                (SELECT COALESCE(SUM(total_amount), 0) FROM orders) AS "grossOrderValue",
                (SELECT COUNT(*) FROM products WHERE active=true) AS "totalProducts",
                (SELECT COUNT(*) FROM products
                  WHERE active=true
                    AND CASE WHEN :enable_inventory
                             THEN stock - reserved_stock > 0
                             ELSE stock > 0
                        END) AS "inStockProducts"
        """), {"enable_inventory": enable_inventory})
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
        categoryLocalized=category_localized,
        retention=retention,
        userRetention=user_retention,
        orders=orders,
        stats=stats,
        unreadNotifications=unread_notifications,
    )

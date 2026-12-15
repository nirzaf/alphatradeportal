from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.modules.catalog.public import (
    Product,
    ProductCategory,
    ProductImage,
    effective_category_condition,
    load_catalog_prices,
    load_pricing_context,
    project_categories,
)
from app.modules.notifications.public import Notification, notification_predicate
from app.modules.reporting.buyer_spending import get_buyer_spending_summary
from app.modules.reporting.models import RetentionSnapshot
from app.modules.reporting.schemas import (
    AdminRetentionResponse,
    BuyerDashboardResponse,
    BuyerOrderingActivitySummary,
    OrderRow,
    PortalResponse,
    PortalStats,
    ProductRow,
    RetentionRow,
    UserRetentionRow,
)
from app.platform.auth.access import ActiveUser, require_buyer_portal_access, require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import current_policy
from app.platform.database.database import get_db
from app.platform.observability.observability import log_event
from app.platform.settings.runtime_values import get_runtime_values

router = APIRouter(prefix="/api/v1", tags=["portal"])


async def _build_portal_data(
    db: AsyncSession,
    current_user: AuthenticatedUser,
    *,
    include_products: bool,
    staff_view: bool | None = None,
    permissions: frozenset[str] | None = None,
) -> PortalResponse:
    is_staff = current_user.role in {"admin", "super_admin"} if staff_view is None else staff_view
    runtime_values = await get_runtime_values(db)
    enable_inventory = bool(runtime_values.get("enable_inventory", False))
    pricing_context = (
        await load_pricing_context(db, current_user) if not is_staff and include_products else None
    )
    # Staff catalog management is server-paginated. Avoid transferring the old
    # 1,000-row bootstrap payload to the Admin SPA on every portal refresh.
    product_records = (
        []
        if is_staff or not include_products
        else (
            await db.execute(
                select(Product)
                .options(selectinload(Product.images).selectinload(ProductImage.enhancement))
                .where(
                    Product.active.is_(True),
                    select(ProductCategory.id)
                    .where(
                        ProductCategory.name == Product.category,
                        effective_category_condition(),
                    )
                    .exists(),
                )
                .order_by(Product.featured_rank, Product.id)
                .limit(1000)
            )
        )
        .scalars()
        .all()
    )
    catalog_allowed = not is_staff or permissions is None or "catalog.read" in permissions
    category_records = (
        list((await db.execute(select(ProductCategory))).scalars().all()) if catalog_allowed else []
    )
    category_hierarchy = [
        row
        for row in project_categories(
            [item for item in category_records if isinstance(item, ProductCategory)]
        )
        if row["effectiveActive"]
    ]
    allowed_category_ids = {row["id"] for row in category_hierarchy}
    category_records = [
        item
        for item in category_records
        if not isinstance(item, ProductCategory) or item.id in allowed_category_ids
    ]
    category_localized: dict[str, dict[str, str]] = {}
    for category in category_records:
        if isinstance(category, ProductCategory):
            if category.localized:
                category_localized[category.name] = category.localized
    products = []
    as_of = datetime.now(timezone.utc)
    prices = (
        await load_catalog_prices(db, pricing_context, product_records, as_of=as_of)
        if pricing_context is not None
        else {}
    )
    for product in product_records:
        pricing, quantity_available = prices[product.id]
        images = product.preferred_image_urls
        show_stock = bool(getattr(product, "show_stock_to_buyers", False))
        is_in_stock = (product.available_stock > 0) if enable_inventory else True
        values = {
            "id": product.id,
            "sku": product.sku,
            "name": product.name,
            "description": product.description or "",
            "localized": product.localized,
            "category": product.category,
            "categoryLocalized": category_localized.get(product.category),
            "pack": product.pack,
            "priceUnit": getattr(product, "price_unit", None) or "each",
            "piecesPerUnit": getattr(product, "pieces_per_unit", 1) or 1,
            "customUnitLabel": getattr(product, "custom_unit_label", None),
            "price": pricing.effective_price,
            "pricedForQuantity": pricing.priced_for_quantity,
            "quantityPricingAvailable": quantity_available,
            "oldPrice": pricing.comparison_price,
            "stock": (product.available_stock if enable_inventory else product.stock)
            if show_stock
            else None,
            "inStock": is_in_stock,
            "availability": "in_stock" if is_in_stock else "out_of_stock",
            "showStockToBuyers": show_stock,
            "inventoryEnabled": enable_inventory,
            "image": images[0] if images else product.image_url,
            "badge": product.badge,
            "min": product.minimum_order or 1,
        }
        legacy_image = values.get("image")
        if legacy_image and legacy_image not in images:
            images.insert(0, legacy_image)
        values["images"] = images
        products.append(ProductRow(**values))

    categories = [
        category.name if isinstance(category, ProductCategory) else str(category)
        for category in category_records
    ]

    visible_notifications = await notification_predicate(db, current_user)
    unread_result = await db.execute(
        select(func.count())
        .select_from(Notification)
        .where(
            Notification.user_id == current_user.id,
            Notification.read_at.is_(None),
            visible_notifications,
        )
    )
    unread_notifications = int(unread_result.scalar_one())

    # Retention is intentionally excluded from the generic bootstrap. Admins
    # load it from the bounded reporting endpoint below; buyers never pay for
    # an account-wide order-history aggregation.
    retention: list[RetentionRow] = []
    user_retention: list[UserRetentionRow] = []

    orders_allowed = not is_staff or permissions is None or "orders.read" in permissions
    order_result = None
    if is_staff and orders_allowed:
        order_query = """
            SELECT o.order_number AS id,
                   TO_CHAR(o.created_at, 'DD Mon YYYY') AS date,
                   o.total_amount AS amount,
                   o.status,
                   COALESCE(SUM(oi.quantity), 0) AS items,
                   COALESCE(NULLIF(o.contact_name,''),NULLIF(u.contact_name,''),'#' || o.buyer_id::text) AS buyer,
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
    elif not is_staff:
        order_query = """
            SELECT o.order_number AS id,
                   TO_CHAR(o.created_at, 'DD Mon YYYY') AS date,
                   o.total_amount AS amount,
                   o.status,
                   COALESCE(SUM(oi.quantity), 0) AS items,
                   COALESCE(NULLIF(o.contact_name,''),NULLIF(u.contact_name,''),'#' || o.buyer_id::text) AS buyer,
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
    orders = (
        [OrderRow(**dict(row._mapping)) for row in order_result.all()]
        if order_result is not None
        else []
    )

    stats = None
    reports_allowed = is_staff and (permissions is None or "reports.read" in permissions)
    if reports_allowed:
        stats_result = await db.execute(
            text("""
            SELECT
                (SELECT COUNT(*) FROM portal_users WHERE role='buyer' AND status='active') AS "activeBuyers",
                (SELECT COUNT(*) FROM portal_users WHERE role='buyer' AND status IN ('email_unverified', 'pending', 'pending_approval')) AS "pendingBuyers",
                (SELECT COUNT(*) FROM orders) AS "totalOrders",
                (SELECT COALESCE(SUM(total_amount), 0) FROM orders
                  WHERE status IN ('submitted', 'approved', 'processing', 'dispatched', 'delivered')) AS "grossOrderValue",
                (SELECT COUNT(*) FROM products WHERE active=true) AS "totalProducts",
                (SELECT COUNT(*) FROM orders WHERE status='submitted') AS "submittedOrders",
                (SELECT COUNT(*) FROM products
                  WHERE active=true
                    AND CASE WHEN :enable_inventory
                             THEN stock - reserved_stock - non_sellable_stock > 0
                             ELSE stock > 0
                        END) AS "inStockProducts"
        """),
            {"enable_inventory": enable_inventory},
        )
        row = stats_result.first()
        if row:
            stats = PortalStats(
                activeBuyers=row.activeBuyers,
                pendingBuyers=row.pendingBuyers,
                totalOrders=row.totalOrders,
                grossOrderValue=row.grossOrderValue,
                totalProducts=row.totalProducts,
                inStockProducts=row.inStockProducts,
                submittedOrders=row.submittedOrders,
                inventoryEnabled=enable_inventory,
            )

    return PortalResponse(
        products=products,
        categories=categories,
        categoryHierarchy=category_hierarchy,
        categoryLocalized=category_localized,
        retention=retention,
        userRetention=user_retention,
        orders=orders,
        stats=stats,
        unreadNotifications=unread_notifications,
        availability={
            "catalog": "available" if catalog_allowed else "not_authorized",
            "orders": "available" if orders_allowed else "not_authorized",
            "reports": "available" if reports_allowed else "not_authorized",
        }
        if is_staff
        else {},
    )


@router.get("/portal", response_model=PortalResponse)
async def get_portal_data(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: ActiveUser,
) -> PortalResponse:
    """Compatibility bootstrap retained for one release."""
    if current_user.role == "catalog_staff":
        return PortalResponse(
            products=[], categories=[], retention=[], userRetention=[], orders=[], stats=None
        )
    permissions = (
        (await current_policy(current_user, db))["result"].permissions
        if current_user.role == "admin"
        else None
    )
    return await _build_portal_data(
        db, current_user, include_products=True, permissions=permissions
    )


@router.get("/buyer/dashboard", response_model=BuyerDashboardResponse)
async def get_buyer_dashboard(
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_portal_access)],
) -> BuyerDashboardResponse:
    """Lean buyer bootstrap; catalog products are owned by /catalog/v2."""
    if buyer.role == "super_admin":
        log_event(
            action="portal.buyer_support.viewed",
            message="Elevated Super Admin viewed the Buyer dashboard support path",
            outcome="success",
            role=buyer.role,
        )
    portal = await _build_portal_data(db, buyer, include_products=False, staff_view=False)
    return BuyerDashboardResponse(
        **portal.model_dump(exclude={"products"}),
        spendingSummary=await get_buyer_spending_summary(db, buyer.id),
    )


@router.get("/admin/reporting/retention", response_model=AdminRetentionResponse)
async def get_admin_retention(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100),
) -> AdminRetentionResponse:
    """Return legacy retention snapshots and bounded, observed buyer-order activity."""

    as_of_utc = datetime.now(timezone.utc)
    start_7_days = as_of_utc - timedelta(days=7)
    start_30_days = as_of_utc - timedelta(days=30)
    start_90_days = as_of_utc - timedelta(days=90)

    activity_summary_row = (
        await db.execute(
            text(
                """
                SELECT
                    COUNT(DISTINCT o.buyer_id) FILTER (WHERE o.created_at >= :start_7_days) AS "buyersOrdered7",
                    COUNT(DISTINCT o.buyer_id) FILTER (WHERE o.created_at >= :start_30_days) AS "buyersOrdered30",
                    COUNT(DISTINCT o.buyer_id) FILTER (WHERE o.created_at >= :start_90_days) AS "buyersOrdered90"
                FROM orders o
                JOIN portal_users buyer ON buyer.id = o.buyer_id AND buyer.role = 'buyer'
                WHERE o.created_at >= :start_90_days AND o.created_at < :as_of_utc
                """
            ),
            {
                "start_7_days": start_7_days,
                "start_30_days": start_30_days,
                "start_90_days": start_90_days,
                "as_of_utc": as_of_utc,
            },
        )
    ).first()

    total = int(
        (
            await db.execute(text("SELECT COUNT(*) FROM portal_users WHERE role = 'buyer'"))
        ).scalar_one()
    )
    rows = (
        await db.execute(
            text(
                """
                WITH buyer_page AS (
                    SELECT id, business_name, contact_name, status,
                           last_active_at, created_at
                    FROM portal_users
                    WHERE role = 'buyer'
                    ORDER BY created_at DESC, id DESC
                    OFFSET :offset LIMIT :limit
                ), order_aggregate AS (
                    SELECT o.buyer_id,
                           COUNT(*) AS orders,
                           MAX(o.created_at) AS latest_order_at,
                           COUNT(DISTINCT DATE(o.created_at))
                               FILTER (WHERE o.created_at >= :start_7_days
                                         AND o.created_at < :as_of_utc) AS active_days_7,
                           COUNT(DISTINCT DATE(o.created_at))
                               FILTER (WHERE o.created_at >= :start_30_days
                                         AND o.created_at < :as_of_utc) AS active_days_30,
                           COUNT(DISTINCT DATE(o.created_at))
                               FILTER (WHERE o.created_at >= :start_90_days
                                         AND o.created_at < :as_of_utc) AS active_days_90,
                           COUNT(*) FILTER (WHERE o.created_at >= :start_7_days
                                               AND o.created_at < :as_of_utc) AS orders_7,
                           COUNT(*) FILTER (WHERE o.created_at >= :start_30_days
                                               AND o.created_at < :as_of_utc) AS orders_30,
                           COUNT(*) FILTER (WHERE o.created_at >= :start_90_days
                                               AND o.created_at < :as_of_utc) AS orders_90
                    FROM orders o
                    JOIN buyer_page p ON p.id = o.buyer_id
                    WHERE o.created_at < :as_of_utc
                    GROUP BY o.buyer_id
                )
                SELECT p.id, COALESCE(NULLIF(p.business_name,''),NULLIF(p.contact_name,''),'#' || p.id::text) AS business, COALESCE(NULLIF(p.contact_name,''),'—') AS contact, p.status,
                       TO_CHAR(p.last_active_at, 'DD Mon YYYY') AS "lastActive",
                       p.last_active_at AS "lastActiveAt",
                       a.latest_order_at AS "lastOrderAt",
                       COALESCE(a.orders, 0) AS orders,
                       LEAST(100, COALESCE(a.active_days_7, 0) * 20) AS "retention7",
                       LEAST(100, COALESCE(a.active_days_30, 0) * 20) AS "retention30",
                       LEAST(100, COALESCE(a.active_days_90, 0) * 12) AS "retention90",
                       COALESCE(a.orders_7, 0) AS "orders7",
                       COALESCE(a.orders_30, 0) AS "orders30",
                       COALESCE(a.orders_90, 0) AS "orders90"
                FROM buyer_page p
                LEFT JOIN order_aggregate a ON a.buyer_id = p.id
                ORDER BY p.created_at DESC, p.id DESC
                """
            ),
            {
                "offset": (page - 1) * limit,
                "limit": limit,
                "start_7_days": start_7_days,
                "start_30_days": start_30_days,
                "start_90_days": start_90_days,
                "as_of_utc": as_of_utc,
            },
        )
    ).all()
    snapshot_rows = (
        await db.execute(
            select(
                RetentionSnapshot.period_days.label("periodDays"),
                RetentionSnapshot.rate,
                RetentionSnapshot.snapshot_date.label("snapshotDate"),
            )
            .order_by(RetentionSnapshot.snapshot_date.desc(), RetentionSnapshot.period_days)
            .limit(180)
        )
    ).all()
    users = [UserRetentionRow(**dict(row._mapping)) for row in rows]
    retention = [
        RetentionRow(
            periodDays=row.periodDays,
            rate=row.rate,
            snapshotDate=row.snapshotDate.isoformat(),
        )
        for row in reversed(snapshot_rows)
    ]
    log_event(
        action="portal.buyer_activity_matrix.viewed",
        message=f"Admin viewed a bounded buyer activity page ({len(users)} rows)",
        outcome="success",
        page=page,
        limit=limit,
        total=total,
    )
    return AdminRetentionResponse(
        retention=retention,
        users=users,
        activitySummary=BuyerOrderingActivitySummary(
            asOfUtc=as_of_utc,
            buyersOrdered7=activity_summary_row.buyersOrdered7 if activity_summary_row else 0,
            buyersOrdered30=activity_summary_row.buyersOrdered30 if activity_summary_row else 0,
            buyersOrdered90=activity_summary_row.buyersOrdered90 if activity_summary_row else 0,
        ),
        page=page,
        limit=limit,
        totalCount=total,
    )

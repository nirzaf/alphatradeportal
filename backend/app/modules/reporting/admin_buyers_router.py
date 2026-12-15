from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import BuyerListResponse, BuyerOut
from app.platform.auth.access import require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_db
from app.platform.database.search import SEARCH_MAX_LENGTH, contains_pattern
from app.platform.observability.observability import log_event

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


@router.get("/buyers", response_model=BuyerListResponse)
async def list_buyers(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
    page: int = Query(1, ge=1),
    limit: int = Query(10, ge=10, le=10),
    search: str | None = Query(None, max_length=SEARCH_MAX_LENGTH),
    status_filter: str | None = Query(None, alias="status"),
    buyer_id: int | None = Query(None, alias="buyerId", gt=0),
) -> BuyerListResponse:
    """Read-model report for admin buyer management with aggregate spend and order statistics."""
    filters = ["u.role = 'buyer'"]
    params: dict[str, object] = {"offset": (page - 1) * limit, "limit": limit}
    if search:
        filters.append(
            "(u.business_name ILIKE :search ESCAPE '\\' OR u.contact_name ILIKE :search ESCAPE '\\'"
            " OR u.email ILIKE :search ESCAPE '\\')"
        )
        params["search"] = contains_pattern(search)
    if buyer_id is not None:
        filters.append("u.id = :buyer_id")
        params["buyer_id"] = buyer_id
    if status_filter:
        filters.append("u.status = :status")
        params["status"] = status_filter
    where_clause = " AND ".join(filters)
    count_result = await db.execute(
        text(f"SELECT COUNT(*) FROM portal_users u WHERE {where_clause}"), params
    )
    total = int(count_result.scalar_one())
    sql = text(f"""
        WITH buyer_page AS (
            SELECT u.id, u.business_name, u.contact_name, u.email, u.district,
                   u.business_type, u.status, u.last_active_at, u.created_at
            FROM portal_users u
            WHERE {where_clause}
            ORDER BY u.created_at DESC, u.id DESC
            OFFSET :offset LIMIT :limit
        ), order_aggregate AS (
            SELECT o.buyer_id,
                   COALESCE(SUM(o.total_amount), 0) AS spend,
                   COUNT(*) AS orders,
                   MAX(o.created_at) AS latest_order_at
            FROM orders o
            JOIN buyer_page p ON p.id = o.buyer_id
            GROUP BY o.buyer_id
        )
        SELECT p.id, p.business_name AS business, p.contact_name AS contact,
               p.email, p.district, p.business_type AS type, p.status,
               COALESCE(a.spend, 0) AS spend,
               COALESCE(a.orders, 0) AS orders,
               TO_CHAR(COALESCE(p.last_active_at, a.latest_order_at, p.created_at), 'DD Mon YYYY') AS "lastActive"
        FROM buyer_page p
        LEFT JOIN order_aggregate a ON a.buyer_id = p.id
        ORDER BY p.created_at DESC, p.id DESC
    """)
    result = await db.execute(sql, params)
    buyers = [
        {
            "id": r.id,
            "business": r.business or r.contact or f"#{r.id}",
            "contact": r.contact or "—",
            "district": r.district,
            "type": r.type,
            "status": r.status,
            "spend": float(r.spend),
            "orders": r.orders,
            "lastActive": r.lastActive or "",
        }
        for r in result.all()
    ]
    log_event(
        action="admin.buyers.list_viewed",
        message=f"Admin viewed buyers list (page {page}, total {total})",
        outcome="success",
        page=page,
        total=total,
        status_filter=status_filter,
    )
    return BuyerListResponse(
        buyers=[BuyerOut(**buyer) for buyer in buyers],
        page=page,
        limit=limit,
        totalCount=total,
        nextPage=page + 1 if page * limit < total else None,
    )

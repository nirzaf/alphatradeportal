from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import get_db
from app.platform.auth.access import require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.observability.observability import log_event
from app.modules.buyers.public import BuyerListResponse, BuyerOut

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


@router.get("/buyers", response_model=BuyerListResponse)
async def list_buyers(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
    page: int = Query(1, ge=1),
    limit: int = Query(10, ge=10, le=10),
    search: str | None = None,
    status_filter: str | None = Query(None, alias="status"),
) -> BuyerListResponse:
    """Read-model report for admin buyer management with aggregate spend and order statistics."""
    filters = ["u.role = 'buyer'"]
    params: dict[str, object] = {"offset": (page - 1) * limit, "limit": limit}
    if search:
        filters.append("(u.business_name ILIKE :search OR u.contact_name ILIKE :search OR u.email ILIKE :search)")
        params["search"] = f"%{search}%"
    if status_filter:
        filters.append("u.status = :status")
        params["status"] = status_filter
    where_clause = " AND ".join(filters)
    count_result = await db.execute(text(f"SELECT COUNT(*) FROM portal_users u WHERE {where_clause}"), params)
    total = int(count_result.scalar_one())
    sql = text(f"""
        SELECT u.id, u.business_name AS business, u.contact_name AS contact, u.email,
               u.district, u.business_type AS type, u.status,
               (SELECT COALESCE(SUM(total_amount), 0) FROM orders WHERE buyer_id = u.id) AS spend,
               (SELECT COUNT(*) FROM orders WHERE buyer_id = u.id) AS orders,
               TO_CHAR(COALESCE(u.last_active_at, MAX(o.created_at), u.created_at), 'DD Mon YYYY') AS "lastActive"
        FROM portal_users u
        LEFT JOIN orders o ON o.buyer_id = u.id
        WHERE {where_clause}
        GROUP BY u.id
        ORDER BY u.created_at DESC
        OFFSET :offset LIMIT :limit
    """)
    result = await db.execute(sql, params)
    buyers = [
        {
            "id": r.id,
            "business": r.business,
            "contact": r.contact,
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

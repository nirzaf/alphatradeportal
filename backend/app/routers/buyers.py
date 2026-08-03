from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import require_role
from app.models.user import User
from app.schemas.buyer import BuyerListResponse, BuyerStatusUpdate, BuyerOut

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/buyers", response_model=BuyerListResponse)
async def list_buyers(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> BuyerListResponse:
    sql = text("""
        SELECT u.id, u.business_name AS business, u.contact_name AS contact,
               u.district, u.business_type AS type, u.status,
               (SELECT COALESCE(SUM(total_amount), 0) FROM orders WHERE buyer_id = u.id) AS spend,
               (SELECT COUNT(*) FROM orders WHERE buyer_id = u.id) AS orders,
               TO_CHAR(COALESCE(MAX(o.created_at), u.last_active_at), 'DD Mon YYYY') AS "lastActive"
        FROM users u
        LEFT JOIN orders o ON o.buyer_id = u.id
        WHERE u.role = 'buyer'
        GROUP BY u.id
        ORDER BY u.created_at DESC
    """)
    result = await db.execute(sql)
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
    return BuyerListResponse(buyers=[BuyerOut(**buyer) for buyer in buyers])


@router.patch("/buyers")
async def update_buyer_status(
    body: BuyerStatusUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, bool]:
    sql = text("UPDATE users SET status = :status WHERE id = :id AND role = 'buyer'")
    result = await db.execute(sql, {"status": body.status, "id": body.id})
    if result.rowcount != 1:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buyer not found")
    return {"ok": True}

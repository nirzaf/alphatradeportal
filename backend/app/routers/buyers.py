from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import require_role
from app.models.user import User
from app.schemas.buyer import BuyerOut, BuyerStatusUpdate

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/buyers")
async def list_buyers(
    db: AsyncSession = Depends(get_db),
    _admin: User = Depends(require_role("admin")),
):
    sql = text("""
        SELECT u.id, u.business_name AS business, u.contact_name AS contact,
               u.district, u.business_type AS type, u.status,
               (SELECT COALESCE(SUM(total_amount), 0) FROM orders WHERE buyer_id = u.id) AS spend
        FROM users u
        WHERE u.role = 'buyer'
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
        }
        for r in result.all()
    ]
    return {"buyers": buyers}


@router.patch("/buyers")
async def update_buyer_status(
    body: BuyerStatusUpdate,
    db: AsyncSession = Depends(get_db),
    _admin: User = Depends(require_role("admin")),
):
    if body.status not in ("active", "pending", "suspended"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid status")
    sql = text("UPDATE users SET status = :status WHERE id = :id AND role = 'buyer'")
    await db.execute(sql, {"status": body.status, "id": body.id})
    return {"ok": True}

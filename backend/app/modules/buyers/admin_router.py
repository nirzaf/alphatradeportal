from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import get_db
from app.modules.buyers.models import User
from app.modules.buyers.schemas import BuyerListResponse, BuyerStatusUpdate, BuyerOut
from app.platform.observability.observability import log_event
from app.modules.administration.permissions import require_role
from app.modules.administration import audit as audit_service, auth_service as auth_admin_service
from app.platform.email.service import send_business_mail

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])

VALID_BUYER_STATUSES = {"active", "suspended", "disabled", "rejected"}
REASON_REQUIRED_STATUSES = {"rejected", "suspended"}


@router.get("/buyers", response_model=BuyerListResponse)
async def list_buyers(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[User, Depends(require_role("admin"))],
    page: int = Query(1, ge=1),
    limit: int = Query(10, ge=10, le=10),
    search: str | None = None,
    status_filter: str | None = Query(None, alias="status"),
) -> BuyerListResponse:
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
    return BuyerListResponse(buyers=[BuyerOut(**buyer) for buyer in buyers], page=page, limit=limit, totalCount=total, nextPage=page + 1 if page * limit < total else None)


@router.patch("/buyers/{buyer_id}/status")
async def update_buyer_status(
    body: BuyerStatusUpdate,
    buyer_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, bool]:
    if body.id != buyer_id or body.status not in VALID_BUYER_STATUSES:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Invalid buyer status update")
    if body.status in REASON_REQUIRED_STATUSES and not (body.reason and body.reason.strip()):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"A reason is required when setting status '{body.status}'",
        )
    result = await db.execute(select(User).where(User.id == buyer_id, User.role == "buyer"))
    buyer = result.scalar_one_or_none()
    if buyer is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buyer not found")
    previous_status = buyer.status
    is_initial_approval = body.status == "active" and previous_status in {"pending", "pending_approval", "email_unverified"}
    if is_initial_approval and buyer.auth_user_id:
        await auth_admin_service.invoke(buyer.auth_user_id, "verify-email")
    buyer.status = body.status
    from app.modules.administration.auth_audit_log import AuthAuditLog
    db.add(AuthAuditLog(
        auth_user_id=buyer.auth_user_id,
        portal_user_id=buyer.id,
        actor_user_id=admin.id,
        event_type=f"buyer_{body.status}",
        outcome="success",
        metadata_json={"previous_status": previous_status, "reason": body.reason},
    ))
    await audit_service.record_event(
        db,
        event_type=f"buyer_{body.status}",
        actor_id=admin.id,
        target_type="portal_user",
        target_id=buyer.id,
        previous={"status": previous_status},
        new={"status": body.status},
        reason=body.reason,
    )
    await db.commit()
    log_event(
        action="admin.buyer_status.updated",
        message=f"Admin updated buyer {buyer.id} ({buyer.business_name}) status from '{previous_status}' to '{body.status}'",
        outcome="success",
        buyer_id=buyer.id,
        previous_status=previous_status,
        new_status=body.status,
        reason=body.reason,
    )
    try:
        account_was_reactivated = body.status == "active" and previous_status in {"suspended", "disabled"}
        template = {
            "active": "account-reactivated" if account_was_reactivated else "application-approved",
            "suspended": "account-suspended",
            "disabled": "account-suspended",
            "rejected": "application-rejected",
        }[body.status]
        if buyer.email:
            await send_business_mail(
                template,
                buyer.email,
                {
                    "name": buyer.contact_name,
                    "businessName": buyer.business_name,
                    "reason": body.reason,
                },
            )
    except Exception:
        pass
    return {"ok": True}

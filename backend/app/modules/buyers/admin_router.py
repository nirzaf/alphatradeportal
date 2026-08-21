from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import get_db
from app.platform.auth.access import require_role
from app.platform.auth.admin_client import AuthAuditLog, invoke as auth_invoke
from app.platform.auth.identity import AuthenticatedUser
from app.platform.email.service import send_business_mail
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.observability.observability import log_event
from app.platform.notification_hooks import publish_notification
from app.modules.buyers.models import User
from app.modules.buyers.schemas import BuyerStatusUpdate

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])

VALID_BUYER_STATUSES = {"active", "suspended", "disabled", "rejected"}
REASON_REQUIRED_STATUSES = {"rejected", "suspended"}


@router.patch("/buyers/{buyer_id}/status")
async def update_buyer_status(
    body: BuyerStatusUpdate,
    buyer_id: int,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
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
        await auth_invoke(buyer.auth_user_id, "verify-email")
    buyer.status = body.status
    db.add(AuthAuditLog(
        auth_user_id=buyer.auth_user_id,
        portal_user_id=buyer.id,
        actor_user_id=admin.id,
        event_type=f"buyer_{body.status}",
        outcome="success",
        metadata_json={"previous_status": previous_status, "reason": body.reason},
    ))
    await record_audit_event(
        db,
        event_type=f"buyer_{body.status}",
        actor_id=admin.id,
        target_type="portal_user",
        target_id=buyer.id,
        previous={"status": previous_status},
        new={"status": body.status},
        reason=body.reason,
    )
    status_notification = {
        "active": (
            "Buyer approved",
            "The buyer application was approved.",
            "notificationBuyerApprovedTitle",
            "notificationBuyerApprovedBody",
        ) if is_initial_approval else (
            "Buyer account reactivated",
            "The buyer account is active again.",
            "notificationBuyerReactivatedTitle",
            "notificationBuyerReactivatedBody",
        ),
        "rejected": ("Buyer application rejected", "The buyer application was rejected.", "notificationBuyerRejectedTitle", "notificationBuyerRejectedBody"),
        "suspended": ("Buyer account suspended", "The buyer account has been suspended.", "notificationBuyerSuspendedTitle", "notificationBuyerSuspendedBody"),
        "disabled": ("Buyer account suspended", "The buyer account is unavailable.", "notificationBuyerSuspendedTitle", "notificationBuyerSuspendedBody"),
    }[body.status]
    admin_result = await db.execute(select(User).where(User.role.in_(["admin", "super_admin"]), User.status == "active"))
    for recipient in admin_result.scalars().all():
        await publish_notification(
            db,
            user_id=recipient.id,
            notification_type="buyer_status",
            title=status_notification[0],
            body=status_notification[1],
            title_key=status_notification[2],
            body_key=status_notification[3],
            variables={"businessName": buyer.business_name or "Buyer", "reason": body.reason or ""},
            entity_type="buyer",
            entity_id=str(buyer.id),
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
            mail_data = {
                "name": buyer.contact_name or "",
                "businessName": buyer.business_name or "",
                "reason": body.reason or "",
            }
            if buyer.language_preference in {"en", "si", "ta"}:
                mail_data["language"] = buyer.language_preference
            delivery_key = f"buyer-status:{buyer.id}:{body.status}:{request.headers.get('x-request-id') or previous_status}"
            try:
                await send_business_mail(template, buyer.email, mail_data, delivery_key=delivery_key)
            except TypeError as error:
                if "delivery_key" not in str(error):
                    raise
                await send_business_mail(template, buyer.email, mail_data)
    except Exception:
        pass
    return {"ok": True}

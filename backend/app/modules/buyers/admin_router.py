from typing import Annotated, TypedDict

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.lifecycle import (
    BuyerLifecycleError,
    revoke_buyer_sessions_after_commit,
    transition_buyer_account,
)
from app.modules.buyers.schemas import BuyerStatusUpdate
from app.platform.auth.access import require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.policy import lock_security_users
from app.platform.auth.security import authorize_security_actor
from app.platform.database.database import get_commit_before_response_db

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


class BuyerStatusResult(TypedDict):
    ok: bool
    cleanup_status: str
    notification_queued: bool


def _lifecycle_http_error(error: BuyerLifecycleError) -> HTTPException:
    validation_codes = {
        "BUYER_STATUS_REASON_REQUIRED",
        "BUYER_STATUS_REASON_TOO_LONG",
        "INVALID_BUYER_STATUS",
    }
    return HTTPException(
        status_code=(
            status.HTTP_422_UNPROCESSABLE_CONTENT
            if error.code in validation_codes
            else status.HTTP_409_CONFLICT
        ),
        detail=error.code,
    )


@router.patch("/buyers/{buyer_id}/status")
async def update_buyer_status(
    body: BuyerStatusUpdate,
    buyer_id: int,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
    identity: CurrentIdentity,
) -> BuyerStatusResult:
    if body.id != buyer_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="BUYER_ID_MISMATCH",
        )
    users = await lock_security_users(db, admin.id, buyer_id)
    await authorize_security_actor(users.get(admin.id), identity, db, "buyers.manage")
    buyer = users.get(buyer_id)
    if buyer is None or buyer.role != "buyer":
        raise HTTPException(status_code=404, detail="BUYER_NOT_FOUND")
    if body.expected_status is not None and buyer.status != body.expected_status:
        raise HTTPException(status_code=409, detail="BUYER_STATUS_CHANGED")

    request_id = request.headers.get("x-request-id")
    try:
        transition = await transition_buyer_account(
            db,
            buyer=buyer,
            to_status=body.status,
            actor_id=admin.id,
            actor_role="admin",
            reason=body.reason,
            request_id=request_id,
            ip_address=request.client.host if request.client else None,
        )
    except BuyerLifecycleError as error:
        raise _lifecycle_http_error(error) from error

    # Portal status, audits, notification, and outboxes become authoritative
    # before the best-effort remote session cleanup.
    await db.commit()
    cleanup = await revoke_buyer_sessions_after_commit(
        transition,
        buyer_id=buyer.id,
        request_id=request_id,
    )
    return {
        "ok": True,
        "cleanup_status": cleanup,
        "notification_queued": transition.notification_queued,
    }

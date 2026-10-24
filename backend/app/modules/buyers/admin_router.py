from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.lifecycle import (
    BuyerLifecycleError,
    revoke_buyer_sessions_after_commit,
    transition_buyer_account,
)
from app.modules.buyers.models import User
from app.modules.buyers.schemas import BuyerStatusUpdate
from app.platform.auth.access import require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_commit_before_response_db

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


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
) -> dict[str, bool]:
    if body.id != buyer_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="BUYER_ID_MISMATCH",
        )
    buyer = (
        await db.execute(
            select(User).where(User.id == buyer_id, User.role == "buyer").with_for_update()
        )
    ).scalar_one_or_none()
    if buyer is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="BUYER_NOT_FOUND")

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
    await revoke_buyer_sessions_after_commit(
        transition,
        buyer_id=buyer.id,
        request_id=request_id,
    )
    return {"ok": True}

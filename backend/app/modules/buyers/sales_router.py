"""Purpose-specific staff assignment endpoints; buyer self DTOs stay unchanged."""

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.sales_assignment import (
    SalesOwnerOut,
    SalesOwnerUpdate,
    change_buyer_sales_owner,
    read_buyer_sales_owner,
)
from app.platform.auth.access import require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_commit_before_response_db, get_db

PositivePathId = Annotated[int, Path(ge=1, le=9223372036854775807)]

router = APIRouter(prefix="/api/v1/admin/buyers", tags=["buyer-sales"])


@router.get("/{buyer_id}/sales-owner", response_model=SalesOwnerOut)
async def get_buyer_sales_owner(
    buyer_id: PositivePathId,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
):
    buyer = await read_buyer_sales_owner(db, buyer_id)
    return SalesOwnerOut(
        sales_owner_id=buyer.sales_owner_id, sales_assignment_version=buyer.sales_assignment_version
    )


@router.put("/{buyer_id}/sales-owner", response_model=SalesOwnerOut)
async def set_buyer_sales_owner(
    buyer_id: PositivePathId,
    body: SalesOwnerUpdate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
):
    buyer = await change_buyer_sales_owner(
        db, buyer_id, body, admin, request_id=request.headers.get("x-request-id")
    )
    return SalesOwnerOut(
        sales_owner_id=buyer.sales_owner_id, sales_assignment_version=buyer.sales_assignment_version
    )

"""Staff-only attribution and immutable sales-adjustment commands."""

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.sales_adjustments import (
    adjustment_history,
    adjustment_projection,
    post_sales_adjustment,
    reverse_adjustment,
)
from app.modules.orders.sales_attribution import (
    attribution_projection,
    change_order_sales_attribution,
    get_sales_order,
)
from app.modules.orders.sales_schemas import (
    SalesAdjustmentCreate,
    SalesAdjustmentHistory,
    SalesAdjustmentOut,
    SalesAdjustmentReversal,
    SalesAttributionOut,
    SalesAttributionUpdate,
)
from app.platform.auth.access import require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_commit_before_response_db, get_db

PositivePathId = Annotated[int, Path(ge=1, le=9223372036854775807)]

router = APIRouter(prefix="/api/v1/admin/orders", tags=["order-sales"])


@router.get("/{order_id}/sales-attribution", response_model=SalesAttributionOut)
async def get_order_sales_attribution(
    order_id: PositivePathId,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
):
    return attribution_projection(await get_sales_order(db, order_id))


@router.put("/{order_id}/sales-attribution", response_model=SalesAttributionOut)
async def set_order_sales_attribution(
    order_id: PositivePathId,
    body: SalesAttributionUpdate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
):
    return attribution_projection(
        await change_order_sales_attribution(
            db, order_id, body, admin, request_id=request.headers.get("x-request-id")
        )
    )


@router.get("/{order_id}/sales-adjustments", response_model=SalesAdjustmentHistory)
async def list_sales_adjustments(
    order_id: PositivePathId,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
    page: int = Query(1, ge=1),
    limit: int = Query(50, ge=1, le=100),
):
    return await adjustment_history(db, order_id, page, limit)


@router.post("/{order_id}/sales-adjustments", response_model=SalesAdjustmentOut)
async def create_sales_adjustment(
    order_id: PositivePathId,
    body: SalesAdjustmentCreate,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
):
    return adjustment_projection(
        await post_sales_adjustment(
            db, order_id, body, admin, request_id=request.headers.get("x-request-id")
        )
    )


@router.post(
    "/{order_id}/sales-adjustments/{adjustment_id}/reversal", response_model=SalesAdjustmentOut
)
async def reverse_sales_adjustment(
    order_id: PositivePathId,
    adjustment_id: PositivePathId,
    body: SalesAdjustmentReversal,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
):
    return adjustment_projection(
        await reverse_adjustment(
            db, order_id, adjustment_id, body, admin, request_id=request.headers.get("x-request-id")
        )
    )

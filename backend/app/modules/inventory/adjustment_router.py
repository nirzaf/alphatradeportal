"""Scoped adjustment review; successful mutations commit before response bytes."""

from typing import Annotated

from app.modules.inventory.adjustment_schemas import (
    AdjustmentCancel,
    AdjustmentCreate,
    AdjustmentDecision,
    AdjustmentOut,
    AdjustmentPage,
)
from app.modules.inventory.adjustment_service import (
    cancel_adjustment,
    decide_adjustment,
    propose_adjustment,
    read_adjustment,
    read_adjustments,
)
from app.modules.inventory.location_router import LocationRoute, positive_id
from app.platform.auth.access import CatalogManager
from app.platform.database.database import get_commit_before_response_db, get_db
from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

router = APIRouter(
    prefix="/api/v1/admin/inventory/adjustments",
    tags=["inventory-adjustments"],
    route_class=LocationRoute,
)


@router.get("", response_model=AdjustmentPage)
async def get_adjustments(
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    status: Annotated[str, Query(max_length=12)] = "submitted",
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> AdjustmentPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await read_adjustments(db, actor, status=status, page=page, limit=limit)


@router.get("/{adjustment_id}", response_model=AdjustmentOut)
async def get_adjustment(
    adjustment_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AdjustmentOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await read_adjustment(db, actor, positive_id(adjustment_id))


@router.post("", response_model=AdjustmentOut)
async def post_adjustment(
    body: AdjustmentCreate,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> AdjustmentOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await propose_adjustment(db, actor, body, request_id=request.headers.get("x-request-id"))


@router.post("/{adjustment_id}/decision", response_model=AdjustmentOut)
async def post_decision(
    adjustment_id: str,
    body: AdjustmentDecision,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> AdjustmentOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await decide_adjustment(
        db, actor, positive_id(adjustment_id), body, request_id=request.headers.get("x-request-id")
    )


@router.post("/{adjustment_id}/cancel", response_model=AdjustmentOut)
async def post_cancellation(
    adjustment_id: str,
    body: AdjustmentCancel,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> AdjustmentOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await cancel_adjustment(
        db, actor, positive_id(adjustment_id), body, request_id=request.headers.get("x-request-id")
    )

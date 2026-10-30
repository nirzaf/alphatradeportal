"""Scoped count creation and version-only observations; commit before success bytes."""

from typing import Annotated

from app.modules.inventory.count_schemas import (
    CountCancel,
    CountCreate,
    CountDecision,
    CountOut,
    CountPage,
    CountRecord,
    CountSubmit,
)
from app.modules.inventory.count_service import (
    apply_count,
    cancel_count,
    create_count,
    read_count,
    read_counts,
    record_count,
    submit_count,
)
from app.modules.inventory.location_router import LocationRoute, positive_id
from app.platform.auth.access import CatalogManager
from app.platform.database.database import get_commit_before_response_db, get_db
from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

router = APIRouter(
    prefix="/api/v1/admin/inventory/counts", tags=["inventory-counts"], route_class=LocationRoute
)


@router.get("", response_model=CountPage)
async def get_counts(
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    status: Annotated[str, Query(max_length=12)] = "open",
    location_id: str | None = None,
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> CountPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await read_counts(
        db,
        actor,
        status=status,
        location_id=positive_id(location_id) if location_id is not None else None,
        page=page,
        limit=limit,
    )


@router.get("/{count_id}", response_model=CountOut)
async def get_count(
    count_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> CountOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await read_count(db, actor, positive_id(count_id))


@router.post("", response_model=CountOut)
async def post_count(
    body: CountCreate,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> CountOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await create_count(db, actor, body, request_id=request.headers.get("x-request-id"))


@router.put("/{count_id}/lines", response_model=CountOut)
async def put_lines(
    count_id: str,
    body: CountRecord,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> CountOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await record_count(
        db, actor, positive_id(count_id), body, request_id=request.headers.get("x-request-id")
    )


@router.post("/{count_id}/submit", response_model=CountOut)
async def post_submit(
    count_id: str,
    body: CountSubmit,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> CountOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await submit_count(
        db, actor, positive_id(count_id), body, request_id=request.headers.get("x-request-id")
    )


@router.post("/{count_id}/decision", response_model=CountOut)
async def post_decision(
    count_id: str,
    body: CountDecision,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> CountOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await apply_count(
        db, actor, positive_id(count_id), body, request_id=request.headers.get("x-request-id")
    )


@router.post("/{count_id}/cancel", response_model=CountOut)
async def post_cancel(
    count_id: str,
    body: CountCancel,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> CountOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await cancel_count(
        db, actor, positive_id(count_id), body, request_id=request.headers.get("x-request-id")
    )

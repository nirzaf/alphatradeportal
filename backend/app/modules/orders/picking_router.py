"""Support-forbidden order picking, classified by both required capabilities."""

from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.inventory.public import InventoryResult, PickCreate
from app.modules.orders.activity_router import ActivityRoute, _order_id
from app.modules.orders.picking_service import move_order_pick
from app.platform.auth.access import CatalogManager
from app.platform.database.database import get_commit_before_response_db

router = APIRouter(prefix="/api/v1/admin/orders", tags=["order-picking"], route_class=ActivityRoute)


@router.post("/{order_id}/picks", response_model=InventoryResult)
async def post_pick(
    order_id: str,
    body: PickCreate,
    actor: CatalogManager,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> InventoryResult:
    response.headers["Cache-Control"] = "private, no-store"
    return await move_order_pick(
        db, _order_id(order_id), actor, body, request_id=request.headers.get("x-request-id")
    )

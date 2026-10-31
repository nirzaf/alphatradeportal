"""Inventory read scope is independent from physical command permissions."""

from datetime import date
from typing import Annotated

from app.modules.inventory.location_router import LocationRoute, positive_id
from app.modules.inventory.read_schemas import InventoryBalancePage, MovementPage
from app.modules.inventory.read_service import read_balances, read_movements
from app.platform.auth.access import CatalogManager
from app.platform.database.database import get_db
from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

router = APIRouter(
    prefix="/api/v1/admin/inventory", tags=["inventory-reads"], route_class=LocationRoute
)
Page = Annotated[int, Query(ge=1, le=2147483647)]
Limit = Annotated[int, Query(ge=1, le=100)]


@router.get("/balances", response_model=InventoryBalancePage)
async def get_balances(
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    product_id: str | None = None,
    location_id: str | None = None,
    include_descendants: bool = False,
    initialized: bool | None = None,
    page: Page = 1,
    limit: Limit = 100,
) -> InventoryBalancePage:
    response.headers["Cache-Control"] = "private, no-store"
    return await read_balances(
        db,
        actor,
        product_id=positive_id(product_id) if product_id is not None else None,
        location_id=positive_id(location_id) if location_id is not None else None,
        include_descendants=include_descendants,
        initialized=initialized,
        page=page,
        limit=limit,
    )


@router.get("/movements", response_model=MovementPage)
async def get_movements(
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    product_id: str | None = None,
    location_id: str | None = None,
    order_id: str | None = None,
    command_id: str | None = None,
    kind: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    page: Page = 1,
    limit: Limit = 100,
) -> MovementPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await read_movements(
        db,
        actor,
        product_id=positive_id(product_id) if product_id is not None else None,
        location_id=positive_id(location_id) if location_id is not None else None,
        order_id=positive_id(order_id) if order_id is not None else None,
        command_id=positive_id(command_id) if command_id is not None else None,
        kind=kind,
        date_from=date_from,
        date_to=date_to,
        page=page,
        limit=limit,
    )

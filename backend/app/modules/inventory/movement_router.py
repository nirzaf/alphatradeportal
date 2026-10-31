"""Commit-before-response documented receipt and free-stock transfer APIs."""

from typing import Annotated

from app.modules.inventory.ledger_schemas import InventoryResult
from app.modules.inventory.location_router import LocationRoute
from app.modules.inventory.movement_schemas import ReceiptCreate, TransferCreate
from app.modules.inventory.movement_service import receive_stock, transfer_stock
from app.platform.auth.access import CatalogManager
from app.platform.database.database import get_commit_before_response_db
from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

router = APIRouter(
    prefix="/api/v1/admin/inventory", tags=["inventory-movements"], route_class=LocationRoute
)


@router.post("/receipts", response_model=InventoryResult)
async def post_receipt(
    body: ReceiptCreate,
    actor: CatalogManager,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> InventoryResult:
    response.headers["Cache-Control"] = "private, no-store"
    return await receive_stock(db, actor, body, request_id=request.headers.get("x-request-id"))


@router.post("/transfers", response_model=InventoryResult)
async def post_transfer(
    body: TransferCreate,
    actor: CatalogManager,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> InventoryResult:
    response.headers["Cache-Control"] = "private, no-store"
    return await transfer_stock(db, actor, body, request_id=request.headers.get("x-request-id"))

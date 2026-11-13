"""Private physical-return authorization/read routes; writes commit before response."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.activity_router import _order_id
from app.modules.orders.return_schemas import (
    PhysicalReturnOut,
    PhysicalReturnPage,
    ReturnAuthorizationPage,
    ReturnAuthorize,
    ReturnCancel,
    ReturnClose,
    ReturnInspect,
    ReturnInspectionOut,
    ReturnReceiptOut,
    ReturnReceive,
    ReturnReceivedPage,
    ReturnTerminalOut,
)
from app.modules.orders.return_service import (
    authorize_return,
    cancel_return,
    close_return,
    inspect_return,
    read_return,
    read_return_options,
    read_return_receipts,
    read_returns,
    receive_return,
)
from app.platform.auth.access import CatalogManager
from app.platform.database.database import get_commit_before_response_db, get_db


class PhysicalReturnRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()
        has_command_lines = self.endpoint.__name__ in {"post_return", "post_return_receipt_route"}

        async def validate_request(request: Request):
            try:
                return await handler(request)
            except RequestValidationError as exc:
                duplicate = has_command_lines and any(
                    error.get("type") == "duplicate_line" and error.get("loc") == ("body",)
                    for error in exc.errors()
                )
                code = "DUPLICATE_LINE" if duplicate else "INPUT_INVALID"
                fields = []
                if request.method == "POST":
                    for error in exc.errors():
                        path = tuple(error["loc"])
                        if (
                            len(path) == 2
                            and path[0] == "body"
                            and path[1]
                            in {
                                "reason",
                                "reference",
                                "claim_id",
                                "lines",
                                "receipt_line_id",
                                "restock_quantity",
                                "write_off_quantity",
                                "expected_version",
                                "expected_balance_version",
                                "waive_unreceived",
                            }
                        ):
                            fields.append({"field": path[1]})
                        elif (
                            len(path) == 4
                            and path[:2] == ("body", "lines")
                            and isinstance(path[2], int)
                            and 0 <= path[2] < 100
                            and path[3]
                            in {
                                "claim_item_id",
                                "return_line_id",
                                "quantity",
                                "location_id",
                                "expected_balance_version",
                            }
                        ):
                            fields.append({"field": path[3], "row": path[2] + 1})
                raise HTTPException(
                    422, detail={"code": code, **({"errors": fields} if fields else {})}
                ) from exc

        return validate_request


router = APIRouter(
    prefix="/api/v1/admin", tags=["physical-returns"], route_class=PhysicalReturnRoute
)


@router.get("/orders/{order_id}/returns", response_model=PhysicalReturnPage)
async def get_order_returns(
    order_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> PhysicalReturnPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await read_returns(db, _order_id(order_id), actor, page=page, limit=limit)


@router.get("/returns/{return_id}", response_model=PhysicalReturnOut)
async def get_return(
    return_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PhysicalReturnOut:
    response.headers["Cache-Control"] = "private, no-store"
    try:
        identity = _order_id(return_id)
    except HTTPException as exc:
        raise HTTPException(422, detail={"code": "INPUT_INVALID", "field": "return_id"}) from exc
    return await read_return(db, identity, actor)


@router.post("/orders/{order_id}/returns", response_model=PhysicalReturnOut)
async def post_return(
    order_id: str,
    body: ReturnAuthorize,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> PhysicalReturnOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await authorize_return(
        db, _order_id(order_id), actor, body, request_id=request.headers.get("x-request-id")
    )


@router.post("/returns/{return_id}/receipts", response_model=ReturnReceiptOut)
async def post_return_receipt_route(
    return_id: str,
    body: ReturnReceive,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> ReturnReceiptOut:
    response.headers["Cache-Control"] = "private, no-store"
    try:
        identity = _order_id(return_id)
    except HTTPException as exc:
        raise HTTPException(422, detail={"code": "INPUT_INVALID", "field": "return_id"}) from exc
    return await receive_return(
        db, identity, actor, body, request_id=request.headers.get("x-request-id")
    )


@router.post("/returns/{return_id}/inspections", response_model=ReturnInspectionOut)
async def post_return_inspections(
    return_id: str,
    body: ReturnInspect,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> ReturnInspectionOut:
    response.headers["Cache-Control"] = "private, no-store"
    try:
        identity = _order_id(return_id)
    except HTTPException as exc:
        raise HTTPException(422, detail={"code": "INPUT_INVALID", "field": "return_id"}) from exc
    return await inspect_return(
        db, identity, actor, body, request_id=request.headers.get("x-request-id")
    )


@router.post("/returns/{return_id}/close", response_model=ReturnTerminalOut)
async def post_return_close(
    return_id: str,
    body: ReturnClose,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> ReturnTerminalOut:
    response.headers["Cache-Control"] = "private, no-store"
    try:
        identity = _order_id(return_id)
    except HTTPException as exc:
        raise HTTPException(422, detail={"code": "INPUT_INVALID", "field": "return_id"}) from exc
    return await close_return(
        db, identity, actor, body, request_id=request.headers.get("x-request-id")
    )


@router.post("/returns/{return_id}/cancel", response_model=ReturnTerminalOut)
async def post_return_cancel(
    return_id: str,
    body: ReturnCancel,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> ReturnTerminalOut:
    response.headers["Cache-Control"] = "private, no-store"
    try:
        identity = _order_id(return_id)
    except HTTPException as exc:
        raise HTTPException(422, detail={"code": "INPUT_INVALID", "field": "return_id"}) from exc
    return await cancel_return(
        db, identity, actor, body, request_id=request.headers.get("x-request-id")
    )


@router.get("/orders/{order_id}/returns/options", response_model=ReturnAuthorizationPage)
async def get_return_options(
    order_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> ReturnAuthorizationPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await read_return_options(db, _order_id(order_id), actor, page=page, limit=limit)


@router.get("/returns/{return_id}/receipts", response_model=ReturnReceivedPage)
async def get_return_receipts(
    return_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> ReturnReceivedPage:
    response.headers["Cache-Control"] = "private, no-store"
    try:
        identity = _order_id(return_id)
    except HTTPException as exc:
        raise HTTPException(422, detail={"code": "INPUT_INVALID", "field": "return_id"}) from exc
    return await read_return_receipts(db, identity, actor, page=page, limit=limit)

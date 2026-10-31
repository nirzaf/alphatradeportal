"""Permission-classified private order activity; no mutation or Buyer projection."""

import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.activity_schemas import ActivityPage, NoteCreate, NoteOut
from app.modules.orders.activity_service import append_order_note, read_order_activity
from app.platform.auth.access import require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_commit_before_response_db, get_db


class ActivityRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def validate_request(request: Request):
            try:
                return await handler(request)
            except RequestValidationError as exc:
                # Invalid private notes must not be echoed in validation responses.
                raise HTTPException(422, detail={"code": "INPUT_INVALID"}) from exc

        return validate_request


router = APIRouter(
    prefix="/api/v1/admin/orders", tags=["admin-order-activity"], route_class=ActivityRoute
)


def _order_id(value: str) -> int:
    if not re.fullmatch(r"[1-9][0-9]{0,18}", value) or int(value) > 9223372036854775807:
        raise HTTPException(422, detail={"code": "INPUT_INVALID", "field": "order_id"})
    return int(value)


@router.get("/{order_id}/activity", response_model=ActivityPage)
async def get_order_activity(
    order_id: str,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    actor: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> ActivityPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await read_order_activity(db, _order_id(order_id), actor, page=page, limit=limit)


@router.post("/{order_id}/notes", response_model=NoteOut)
async def post_order_note(
    order_id: str,
    body: NoteCreate,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    actor: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
) -> NoteOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await append_order_note(
        db,
        _order_id(order_id),
        actor,
        body,
        request_id=request.headers.get("x-request-id"),
    )

"""Staff-scoped location master APIs; no physical stock commands."""

from typing import Annotated

from app.modules.inventory.location_schemas import (
    LocationCreate,
    LocationCreated,
    LocationPage,
    LocationPatch,
    LocationUpdated,
    location_id,
)
from app.modules.inventory.location_service import create_location, list_locations, patch_location
from app.platform.auth.access import CatalogManager
from app.platform.database.database import get_commit_before_response_db, get_db
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from sqlalchemy.ext.asyncio import AsyncSession


class LocationRoute(APIRoute):
    @staticmethod
    def validation_detail(_exc: RequestValidationError) -> dict[str, object]:
        return {"code": "INPUT_INVALID"}

    def get_route_handler(self):
        handler = super().get_route_handler()

        async def validate(request: Request):
            try:
                return await handler(request)
            except RequestValidationError as exc:
                raise HTTPException(422, detail=self.validation_detail(exc)) from exc

        return validate


class LocationMasterRoute(LocationRoute):
    @staticmethod
    def validation_detail(exc: RequestValidationError) -> dict[str, object]:
        allowed = {
            ("body", "name"): "name",
            ("body", "code"): "code",
            ("body", "localized", "ta"): "ta",
            ("body", "localized", "si"): "si",
            ("body", "kind"): "hierarchy",
            ("body", "parent_id"): "hierarchy",
        }
        fields: dict[str, None] = {}
        for error in exc.errors():
            path = tuple(error["loc"])
            if path in allowed and error["type"] != "extra_forbidden":
                fields[allowed[path]] = None
            elif path == ("body",) and error["type"] == "location_parent_invalid":
                fields["hierarchy"] = None
        return {
            "code": "INPUT_INVALID",
            **({"errors": [{"field": field} for field in fields]} if fields else {}),
        }


router = APIRouter(
    prefix="/api/v1/admin/inventory/locations",
    tags=["inventory-locations"],
    route_class=LocationMasterRoute,
)


def positive_id(value: str) -> int:
    try:
        result = location_id(value)
    except ValueError as exc:
        raise HTTPException(422, detail={"code": "INPUT_INVALID"}) from exc
    if result is None:
        raise HTTPException(422, detail={"code": "INPUT_INVALID"})
    return int(result)


@router.get("", response_model=LocationPage)
async def get_locations(
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    parent_id: str | None = None,
    search: Annotated[str, Query(max_length=120)] = "",
    include_inactive: bool = False,
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 100,
) -> LocationPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await list_locations(
        db,
        actor,
        parent_id=positive_id(parent_id) if parent_id is not None else None,
        search=search,
        include_inactive=include_inactive,
        page=page,
        limit=limit,
    )


@router.post("", response_model=LocationCreated)
async def post_location(
    body: LocationCreate,
    actor: CatalogManager,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> LocationCreated:
    response.headers["Cache-Control"] = "private, no-store"
    return await create_location(db, actor, body, request_id=request.headers.get("x-request-id"))


@router.patch("/{location_id}", response_model=LocationUpdated)
async def update_location(
    location_id: str,
    body: LocationPatch,
    actor: CatalogManager,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> LocationUpdated:
    response.headers["Cache-Control"] = "private, no-store"
    return await patch_location(
        db, actor, positive_id(location_id), body, request_id=request.headers.get("x-request-id")
    )

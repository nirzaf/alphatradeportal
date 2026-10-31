"""Private capability-classified commercial category routes, committing before success."""

import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.customer_category_schemas import (
    BuyerCategoryOut,
    BuyerCategoryPut,
    BuyerCategoryResult,
    CustomerCategoryCreate,
    CustomerCategoryCreated,
    CustomerCategoryOut,
    CustomerCategoryPage,
    CustomerCategoryPatch,
    CustomerCategoryUpdated,
    PricingBuyerPage,
)
from app.modules.administration.customer_category_service import (
    create_customer_category,
    get_buyer_price_category,
    get_customer_category,
    list_customer_categories,
    list_pricing_buyers,
    patch_customer_category,
    put_buyer_price_category,
)
from app.platform.auth.access import CatalogManager
from app.platform.database.database import get_commit_before_response_db, get_db


class CategoryRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def sanitized(request: Request):
            try:
                return await handler(request)
            except RequestValidationError as exc:
                raise HTTPException(422, detail={"code": "INPUT_INVALID"}) from exc

        return sanitized


router = APIRouter(
    prefix="/api/v1/admin/customer-categories",
    tags=["customer-categories"],
    route_class=CategoryRoute,
)


@router.get("", response_model=CustomerCategoryPage)
async def get_categories(
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    search: Annotated[str, Query(max_length=120)] = "",
    include_inactive: bool = False,
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> CustomerCategoryPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await list_customer_categories(
        db, actor, search=search, include_inactive=include_inactive, page=page, limit=limit
    )


@router.post("", response_model=CustomerCategoryCreated)
async def post_category(
    body: CustomerCategoryCreate,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> CustomerCategoryCreated:
    response.headers["Cache-Control"] = "private, no-store"
    return await create_customer_category(
        db, actor, body, request_id=request.headers.get("x-request-id")
    )


@router.patch("/{category_id}", response_model=CustomerCategoryUpdated)
async def patch_category(
    category_id: str,
    body: CustomerCategoryPatch,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> CustomerCategoryUpdated:
    response.headers["Cache-Control"] = "private, no-store"
    if not re.fullmatch(r"[1-9][0-9]{0,18}", category_id) or int(category_id) > 9223372036854775807:
        raise HTTPException(422, detail={"code": "INPUT_INVALID", "field": "category_id"})
    return await patch_customer_category(
        db, int(category_id), actor, body, request_id=request.headers.get("x-request-id")
    )


buyer_router = APIRouter(
    prefix="/api/v1/admin/buyers", tags=["buyer-price-category"], route_class=CategoryRoute
)


def parse_buyer_id(value: str, field: str = "buyer_id") -> int:
    if not re.fullmatch(r"[1-9][0-9]{0,18}", value) or int(value) > 9223372036854775807:
        raise HTTPException(422, detail={"code": "INPUT_INVALID", "field": field})
    return int(value)


@buyer_router.get("/{buyer_id}/price-category", response_model=BuyerCategoryOut)
async def get_buyer_category_route(
    buyer_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> BuyerCategoryOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await get_buyer_price_category(db, parse_buyer_id(buyer_id), actor)


@buyer_router.put("/{buyer_id}/price-category", response_model=BuyerCategoryResult)
async def put_buyer_category_route(
    buyer_id: str,
    body: BuyerCategoryPut,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> BuyerCategoryResult:
    response.headers["Cache-Control"] = "private, no-store"
    return await put_buyer_price_category(
        db, parse_buyer_id(buyer_id), actor, body, request_id=request.headers.get("x-request-id")
    )


@router.get("/buyers", response_model=PricingBuyerPage)
async def get_pricing_buyers(
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    search: Annotated[str, Query(max_length=120)] = "",
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> PricingBuyerPage:
    response.headers["Cache-Control"] = "private, no-store"
    return await list_pricing_buyers(db, actor, search=search, page=page, limit=limit)


@router.get("/{category_id}", response_model=CustomerCategoryOut)
async def get_category_route(
    category_id: str,
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> CustomerCategoryOut:
    response.headers["Cache-Control"] = "private, no-store"
    return await get_customer_category(db, actor, parse_buyer_id(category_id, "category_id"))

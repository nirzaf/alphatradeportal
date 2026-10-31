"""Private management only: no Buyer pricing-rule directory or mutation endpoint."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.customer_category_router import CategoryRoute
from app.modules.administration.pricing_service import (
    create_price_rule,
    list_price_rules,
    patch_price_rule,
)
from app.modules.catalog.public import (
    PriceRuleCreate,
    PriceRuleCreated,
    PriceRulePage,
    PriceRulePatch,
    PriceRuleUpdated,
    pricing_id,
)
from app.platform.auth.access import CatalogManager
from app.platform.database.database import get_commit_before_response_db, get_db

router = APIRouter(
    prefix="/api/v1/admin/pricing-rules", tags=["pricing-rules"], route_class=CategoryRoute
)


def identity(value: str | None) -> int | None:
    if value is None:
        return None
    try:
        return int(pricing_id(value))
    except ValueError as error:
        raise HTTPException(422, detail={"code": "INPUT_INVALID"}) from error


@router.get("", response_model=PriceRulePage)
async def get_rules(
    response: Response,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_db)],
    product_id: str | None = None,
    buyer_id: str | None = None,
    customer_category_id: str | None = None,
    active: bool | None = None,
    page: Annotated[int, Query(ge=1, le=2147483647)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> PriceRulePage:
    response.headers["Cache-Control"] = "private, no-store"
    return await list_price_rules(
        db,
        actor,
        product_id=identity(product_id),
        buyer_id=identity(buyer_id),
        category_id=identity(customer_category_id),
        active=active,
        page=page,
        limit=limit,
    )


@router.post("", response_model=PriceRuleCreated)
async def post_rule(
    body: PriceRuleCreate,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> PriceRuleCreated:
    response.headers["Cache-Control"] = "private, no-store"
    return await create_price_rule(db, actor, body, request_id=request.headers.get("x-request-id"))


@router.patch("/{rule_id}", response_model=PriceRuleUpdated)
async def patch_rule(
    rule_id: str,
    body: PriceRulePatch,
    response: Response,
    request: Request,
    actor: CatalogManager,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> PriceRuleUpdated:
    response.headers["Cache-Control"] = "private, no-store"
    parsed = identity(rule_id)
    if parsed is None:
        raise HTTPException(422, detail={"code": "INPUT_INVALID"})
    return await patch_price_rule(
        db, parsed, actor, body, request_id=request.headers.get("x-request-id")
    )

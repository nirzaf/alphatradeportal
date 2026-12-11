"""Authenticated Buyer quantity-price read. No stock reservation or mutation replay."""

from datetime import datetime, timezone
from decimal import Decimal
from typing import Annotated, Literal, cast

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.customer_pricing import (
    aggregate_pricing_quantities,
    load_pricing_context,
    load_quantity_prices,
)
from app.modules.catalog.customer_pricing_schemas import PriceQuoteIn, PriceQuoteLine, PriceQuoteOut
from app.modules.catalog.hierarchy import effective_category_condition
from app.modules.catalog.models import Product, ProductCategory
from app.platform.auth.access import require_buyer_owner
from app.platform.auth.buyer_commerce_authority import BuyerCommerceAuthority
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_db

router = APIRouter(prefix="/api/v1/buyer/pricing", tags=["buyer-pricing"])


@router.post("/quote", response_model=PriceQuoteOut)
async def quote_buyer_prices(
    body: PriceQuoteIn,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> PriceQuoteOut:
    result = await build_buyer_quote(body, db, buyer)
    response.headers["Cache-Control"] = "private, no-store"
    return result


async def build_buyer_quote(
    body: PriceQuoteIn,
    db: AsyncSession,
    buyer: AuthenticatedUser,
    *,
    authority: BuyerCommerceAuthority | None = None,
) -> PriceQuoteOut:
    # Checkout limits each submitted line, not the combined product quantity.
    if any(item.quantity > 100000 for item in body.items):
        raise HTTPException(422, detail={"code": "INPUT_INVALID"})
    context = (
        await load_pricing_context(db, buyer)
        if authority is None
        else await load_pricing_context(db, buyer, authority=authority)
    )
    as_of = datetime.now(timezone.utc)
    try:
        quantities = aggregate_pricing_quantities(
            (int(item.product_id), item.quantity) for item in body.items
        )
    except ValueError as error:
        raise HTTPException(422, detail={"code": "INPUT_INVALID"}) from error
    products = (
        await db.scalars(
            select(Product)
            .where(
                Product.id.in_(quantities),
                Product.active.is_(True),
                select(ProductCategory.id)
                .where(ProductCategory.name == Product.category, effective_category_condition())
                .exists(),
            )
            .order_by(Product.id)
        )
    ).all()
    if len(products) != len(quantities):
        raise HTTPException(404, detail={"code": "PRODUCT_NOT_FOUND"})
    # Checkout preserves submitted lines and validates each line's MOQ and increment.
    # Pricing bands and the per-product maximum instead use the combined quantity.
    products_by_id = {product.id: product for product in products}
    for item in body.items:
        product = products_by_id[int(item.product_id)]
        if (
            item.quantity < product.minimum_order
            or (item.quantity - product.minimum_order) % product.order_increment
        ):
            raise HTTPException(422, detail={"code": "QUANTITY_INVALID"})
    for product in products:
        quantity = quantities[product.id]
        if product.max_quantity is not None and quantity > product.max_quantity:
            raise HTTPException(422, detail={"code": "QUANTITY_INVALID"})
    prices = await load_quantity_prices(db, context, products, quantities, as_of=as_of)
    rows = []
    total = Decimal("0.00")
    boundaries = []
    for product in products:
        quantity = quantities[product.id]
        price, available = prices[product.id]
        line_total = price.effective_price * quantity
        total += line_total
        if total > Decimal("999999999999.99"):
            raise HTTPException(422, detail={"code": "PRICE_TOTAL_OVERFLOW"})
        if price.next_offer_boundary_at is not None:
            boundaries.append(price.next_offer_boundary_at)
        rows.append(
            PriceQuoteLine(
                product_id=str(product.id),
                quantity=quantity,
                regular_price=price.regular_price,
                effective_price=price.effective_price,
                comparison_price=price.comparison_price,
                line_total=line_total,
                price_source=cast(
                    Literal["base", "offer", "category_rule", "buyer_rule"], price.price_source
                ),
                price_rule_id=str(price.price_rule_id) if price.price_rule_id is not None else None,
                price_rule_version=price.price_rule_version,
                price_unit=price.price_unit,
                pieces_per_unit=price.pieces_per_unit,
                custom_unit_label=price.custom_unit_label,
                inventory_unit_version=price.inventory_unit_version,
                quantity_pricing_available=available,
            )
        )
    return PriceQuoteOut(
        items=rows,
        total=total,
        pricing_revision=context.pricing_revision,
        as_of_utc=as_of,
        next_offer_boundary_at=min(boundaries, default=None),
    )

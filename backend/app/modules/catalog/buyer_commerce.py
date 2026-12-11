"""Buyer catalog and quote operations shared with authorized channel callers."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.buyer_commerce_authority import BuyerCommerceAuthority

from .customer_pricing_schemas import PriceQuoteIn
from .products_router import read_catalog_detail, read_catalog_page
from .quote_router import build_buyer_quote


async def read_buyer_catalog(
    db: AsyncSession,
    authority: BuyerCommerceAuthority,
    *,
    search: str | None = None,
    category: str | None = None,
    cursor: str | None = None,
):
    return await read_catalog_page(
        db,
        authority.buyer,
        authority=authority,
        limit=8,
        search=search,
        category=category,
        cursor=cursor,
        include_facets=False,
    )


async def read_buyer_catalog_product(
    db: AsyncSession, authority: BuyerCommerceAuthority, product_id: int
):
    return await read_catalog_detail(product_id, db, authority.buyer, authority=authority)


async def quote_buyer_commerce(
    db: AsyncSession, authority: BuyerCommerceAuthority, quote: PriceQuoteIn
):
    return await build_buyer_quote(quote, db, authority.buyer, authority=authority)

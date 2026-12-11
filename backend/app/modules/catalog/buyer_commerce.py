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


async def read_buyer_categories(db, authority, *, parent_id=None, after=0, limit=7):
    """Buyer-safe keyset projection. Use the same effective ancestor predicate as product detail."""
    from fastapi import HTTPException
    from sqlalchemy import select

    from .hierarchy import effective_category_condition
    from .models import ProductCategory as Category

    await authority.require_current(db)
    columns = select(Category.id, Category.parent_id, Category.name, Category.localized).where(
        effective_category_condition()
    )
    parent = None
    if parent_id is not None:
        parent = (
            (await db.execute(columns.where(Category.id == parent_id))).mappings().one_or_none()
        )
        if parent is None:
            raise HTTPException(404, "PRODUCT_NOT_FOUND")
    rows = (
        (
            await db.execute(
                columns.where(Category.parent_id == parent_id, Category.id > after)
                .order_by(Category.id)
                .limit(limit + 1)
            )
        )
        .mappings()
        .all()
    )
    return parent, rows[:limit], len(rows) > limit


async def buyer_product_names(db, authority, ids, locale):
    from sqlalchemy import select

    from .hierarchy import effective_category_condition
    from .models import Product, ProductCategory

    await authority.require_current(db)
    if len(ids) > 100:
        raise ValueError("too many product IDs")
    rows = await db.execute(
        select(Product.id, Product.name, Product.localized)
        .join(ProductCategory, ProductCategory.name == Product.category)
        .where(Product.id.in_(ids), Product.active.is_(True), effective_category_condition())
    )
    return {r.id: (r.localized or {}).get(locale, {}).get("name") or r.name for r in rows}

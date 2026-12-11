"""Versioned Buyer draft cart shared by portal and channel operations."""

from fastapi import HTTPException
from sqlalchemy import BigInteger, Boolean, Integer, column, select, table
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.public import normalize_quantity
from app.platform.auth.buyer_commerce_authority import BuyerCommerceAuthority
from app.platform.settings.runtime_values import get_runtime_values

from .features_schemas import (
    DraftCartIn,
    DraftCartItem,
    DraftCartMutation,
    DraftCartNotice,
    DraftCartOut,
)
from .models import DraftCart, User

_products = table(
    "products",
    column("id", BigInteger),
    column("active", Boolean),
    column("minimum_order", Integer),
    column("order_increment", Integer),
    column("max_quantity", Integer),
    column("stock", Integer),
    column("reserved_stock", Integer),
    column("non_sellable_stock", Integer),
)


async def _normalize_draft_items(db: AsyncSession, body: DraftCartIn) -> list[dict[str, int]]:
    requested = {item.product_id: item.quantity for item in body.items}
    if not requested:
        return []
    inventory_enabled = bool((await get_runtime_values(db)).get("enable_inventory", False))
    rows = (
        await db.execute(
            select(
                _products.c.id,
                _products.c.minimum_order,
                _products.c.order_increment,
                _products.c.max_quantity,
                _products.c.stock,
                _products.c.reserved_stock,
                _products.c.non_sellable_stock,
            ).where(_products.c.id.in_(requested), _products.c.active.is_(True))
        )
    ).all()
    normalized: list[dict[str, int]] = []
    for row in rows:
        quantity = requested[row.id]
        minimum = max(int(row.minimum_order or 1), 1)
        increment = max(int(row.order_increment or 1), 1)
        maximum = row.max_quantity
        if inventory_enabled:
            available = (
                int(row.stock or 0)
                - int(row.reserved_stock or 0)
                - int(row.non_sellable_stock or 0)
            )
            maximum = min(maximum, available) if maximum is not None else available
        quantity = normalize_quantity(quantity, minimum, increment, maximum)
        if quantity is not None:
            normalized.append({"product_id": int(row.id), "quantity": quantity})
    return sorted(normalized, key=lambda item: item["product_id"])


def _draft_items_out(items: list[dict[str, int]]) -> list[DraftCartItem]:
    return [DraftCartItem.model_validate(item) for item in items]


def _draft_notices(
    original: list[dict[str, int]], normalized: list[dict[str, int]]
) -> list[DraftCartNotice]:
    quantities = {item["product_id"]: item["quantity"] for item in normalized}
    return [
        DraftCartNotice(
            productId=item["product_id"],
            requestedQuantity=item["quantity"],
            quantity=quantities.get(item["product_id"]),
            code="QUANTITY_ADJUSTED" if item["product_id"] in quantities else "PRODUCT_UNAVAILABLE",
        )
        for item in original
        if quantities.get(item["product_id"]) != item["quantity"]
    ]


async def _locked_draft(db: AsyncSession, buyer_id: int) -> DraftCart:
    # The parent row exists even before a buyer has a draft; lock it for first-write safety.
    await db.execute(select(User.id).where(User.id == buyer_id).with_for_update())
    draft = await db.get(DraftCart, buyer_id, populate_existing=True)
    if draft is None:
        draft = DraftCart(buyer_id=buyer_id, items_json=[], version=0)
        db.add(draft)
    return draft


async def read_draft_cart(db: AsyncSession, buyer_id: int) -> DraftCartOut:
    draft = await db.get(DraftCart, buyer_id, populate_existing=True)
    if draft is None:
        return DraftCartOut(items=[], version=0)
    normalized = await _normalize_draft_items(
        db, DraftCartIn(items=[DraftCartItem.model_validate(item) for item in draft.items_json])
    )
    return DraftCartOut(
        items=_draft_items_out(normalized),
        version=draft.version,
        updatedAt=draft.updated_at.isoformat() if draft.updated_at else None,
        notices=_draft_notices(draft.items_json, normalized),
    )


async def preview_draft_quantity(
    db: AsyncSession, authority: BuyerCommerceAuthority, *, product_id: int, quantity: int
) -> int | None:
    """Canonical normalization only, no write. Caller first verifies catalog visibility."""
    await authority.require_current(db)
    normalized = await _normalize_draft_items(
        db, DraftCartIn(items=[DraftCartItem(productId=product_id, quantity=quantity)])
    )
    return normalized[0]["quantity"] if normalized else None


async def write_draft_cart(
    db: AsyncSession,
    buyer_id: int,
    body: DraftCartMutation,
    *,
    authority: BuyerCommerceAuthority | None = None,
) -> DraftCartOut:
    if authority is not None:
        buyer_id = (await authority.require_current(db)).id
    draft = await _locked_draft(db, buyer_id)
    normalized = await _normalize_draft_items(db, body)
    if authority is not None:
        await authority.require_current(db)
        if _draft_notices([item.model_dump() for item in body.items], normalized):
            raise HTTPException(422, detail="QUANTITY_INVALID")
    if draft.version != body.expected_version:
        raise HTTPException(
            status_code=409, detail={"code": "DRAFT_VERSION_CONFLICT", "version": draft.version}
        )
    draft.items_json = normalized
    draft.version += 1
    await db.flush()
    await db.refresh(draft, attribute_names=["updated_at"])
    return DraftCartOut(
        items=_draft_items_out(normalized),
        version=draft.version,
        updatedAt=draft.updated_at.isoformat() if draft.updated_at else None,
        notices=_draft_notices([item.model_dump() for item in body.items], normalized),
    )


async def clear_buyer_draft_cart(db: AsyncSession, buyer_id: int) -> None:
    """Clear the draft inside the successful order transaction."""
    draft = await _locked_draft(db, buyer_id)
    draft.items_json = []
    draft.version += 1

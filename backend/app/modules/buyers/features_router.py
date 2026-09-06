from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import BigInteger, Boolean, Integer, column, select, table
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.features_schemas import (
    BuyerNotificationPreferences,
    BuyerNotificationPreferencesPatch,
    DraftCartIn,
    DraftCartItem,
    DraftCartOut,
    LegacyFavoritesImportIn,
    SavedProductIdsOut,
)
from app.modules.buyers.models import BuyerNotificationPreference, DraftCart, SavedProduct
from app.platform.auth.access import require_buyer_owner
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_db

router = APIRouter(prefix="/api/v1/buyer", tags=["buyer-features"])

_products = table(
    "products",
    column("id", BigInteger),
    column("active", Boolean),
    column("minimum_order", Integer),
    column("order_increment", Integer),
    column("max_quantity", Integer),
)


def _dedupe_positive(values: list[int]) -> list[int]:
    return list(dict.fromkeys(value for value in values if value > 0))


async def _active_product_ids(db: AsyncSession, product_ids: list[int]) -> set[int]:
    if not product_ids:
        return set()
    return set(
        (
            await db.execute(
                select(_products.c.id).where(
                    _products.c.id.in_(product_ids), _products.c.active.is_(True)
                )
            )
        )
        .scalars()
        .all()
    )


async def _normalize_draft_items(db: AsyncSession, body: DraftCartIn) -> list[dict[str, int]]:
    requested = {item.product_id: item.quantity for item in body.items}
    if not requested:
        return []
    rows = (
        await db.execute(
            select(
                _products.c.id,
                _products.c.minimum_order,
                _products.c.order_increment,
                _products.c.max_quantity,
            ).where(_products.c.id.in_(requested), _products.c.active.is_(True))
        )
    ).all()
    normalized: list[dict[str, int]] = []
    for row in rows:
        quantity = requested[row.id]
        minimum = max(int(row.minimum_order or 1), 1)
        increment = max(int(row.order_increment or 1), 1)
        quantity = max(quantity, minimum)
        quantity = minimum + ((quantity - minimum) // increment) * increment
        if row.max_quantity is not None:
            quantity = min(quantity, int(row.max_quantity))
        if quantity > 0:
            normalized.append({"product_id": int(row.id), "quantity": quantity})
    return sorted(normalized, key=lambda item: item["product_id"])


def _draft_items_out(items: list[dict[str, int]]) -> list[DraftCartItem]:
    return [DraftCartItem.model_validate(item) for item in items]


def _preferences_out(preferences: BuyerNotificationPreference) -> BuyerNotificationPreferences:
    return BuyerNotificationPreferences.model_validate(
        {
            "promotionalInApp": preferences.promotional_in_app,
            "promotionalEmail": preferences.promotional_email,
            "promotionalSms": preferences.promotional_sms,
            "stockAlertInApp": preferences.stock_alert_in_app,
            "stockAlertEmail": preferences.stock_alert_email,
            "stockAlertSms": preferences.stock_alert_sms,
        }
    )


async def _get_preferences(db: AsyncSession, buyer_id: int) -> BuyerNotificationPreference:
    preferences = await db.get(BuyerNotificationPreference, buyer_id)
    if preferences is None:
        preferences = BuyerNotificationPreference(buyer_id=buyer_id)
        db.add(preferences)
        await db.flush()
    return preferences


@router.get("/saved-products", response_model=SavedProductIdsOut)
async def get_saved_products(
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> SavedProductIdsOut:
    rows = (
        (
            await db.execute(
                select(SavedProduct.product_id)
                .where(SavedProduct.buyer_id == buyer.id)
                .order_by(SavedProduct.created_at, SavedProduct.product_id)
            )
        )
        .scalars()
        .all()
    )
    return SavedProductIdsOut(productIds=[int(value) for value in rows])


@router.post("/saved-products/{product_id}", response_model=SavedProductIdsOut)
async def save_product(
    product_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> SavedProductIdsOut:
    if not await _active_product_ids(db, [product_id]):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PRODUCT_NOT_FOUND")
    await db.execute(
        pg_insert(SavedProduct)
        .values(buyer_id=buyer.id, product_id=product_id)
        .on_conflict_do_nothing(index_elements=[SavedProduct.buyer_id, SavedProduct.product_id])
    )
    return await get_saved_products(db, buyer)


@router.delete("/saved-products/{product_id}", response_model=SavedProductIdsOut)
async def unsave_product(
    product_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> SavedProductIdsOut:
    saved = await db.get(SavedProduct, (buyer.id, product_id))
    if saved is not None:
        await db.delete(saved)
    return await get_saved_products(db, buyer)


@router.post("/saved-products/import", response_model=SavedProductIdsOut)
async def import_legacy_favorites(
    body: LegacyFavoritesImportIn,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> SavedProductIdsOut:
    if not body.confirmed:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="IMPORT_CONFIRMATION_REQUIRED"
        )
    ids = _dedupe_positive(body.product_ids)
    valid_ids = await _active_product_ids(db, ids)
    if valid_ids:
        await db.execute(
            pg_insert(SavedProduct)
            .values([{"buyer_id": buyer.id, "product_id": product_id} for product_id in valid_ids])
            .on_conflict_do_nothing(index_elements=[SavedProduct.buyer_id, SavedProduct.product_id])
        )
    return await get_saved_products(db, buyer)


@router.get("/draft-cart", response_model=DraftCartOut)
async def get_draft_cart(
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> DraftCartOut:
    draft = await db.get(DraftCart, buyer.id)
    if draft is None:
        return DraftCartOut(items=[], version=0)
    normalized = await _normalize_draft_items(
        db, DraftCartIn(items=[DraftCartItem.model_validate(item) for item in draft.items_json])
    )
    return DraftCartOut(
        items=_draft_items_out(normalized),
        version=draft.version,
        updatedAt=draft.updated_at.isoformat() if draft.updated_at else None,
    )


@router.put("/draft-cart", response_model=DraftCartOut)
async def save_draft_cart(
    body: DraftCartIn,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> DraftCartOut:
    normalized = await _normalize_draft_items(db, body)
    draft = await db.get(DraftCart, buyer.id, with_for_update=True)
    if draft is None:
        draft = DraftCart(buyer_id=buyer.id, items_json=normalized, version=1)
        db.add(draft)
    else:
        draft.items_json = normalized
        draft.version += 1
    await db.flush()
    return DraftCartOut(
        items=_draft_items_out(normalized),
        version=draft.version,
        updatedAt=draft.updated_at.isoformat() if draft.updated_at else None,
    )


@router.delete("/draft-cart", status_code=status.HTTP_204_NO_CONTENT)
async def delete_draft_cart(
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> None:
    draft = await db.get(DraftCart, buyer.id, with_for_update=True)
    if draft is not None:
        await db.delete(draft)


@router.get("/notification-preferences", response_model=BuyerNotificationPreferences)
async def get_notification_preferences(
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> BuyerNotificationPreferences:
    return _preferences_out(await _get_preferences(db, buyer.id))


@router.patch("/notification-preferences", response_model=BuyerNotificationPreferences)
async def patch_notification_preferences(
    body: BuyerNotificationPreferencesPatch,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> BuyerNotificationPreferences:
    preferences = await _get_preferences(db, buyer.id)
    for field, value in body.model_dump(exclude_unset=True).items():
        if value is not None:
            setattr(preferences, field, value)
    return _preferences_out(preferences)


async def clear_buyer_draft_cart(db: AsyncSession, buyer_id: int) -> None:
    """Clear the draft inside the successful order transaction."""
    if not hasattr(db, "get"):
        return
    draft = await db.get(DraftCart, buyer_id, with_for_update=True)
    if draft is not None:
        await db.delete(draft)


__all__ = ["clear_buyer_draft_cart", "router"]

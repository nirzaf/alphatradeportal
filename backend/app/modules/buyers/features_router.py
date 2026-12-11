from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import BigInteger, Boolean, column, select, table
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.cart_service import (
    clear_buyer_draft_cart,
    read_draft_cart,
    write_draft_cart,
)
from app.modules.buyers.features_schemas import (
    BuyerNotificationPreferences,
    BuyerNotificationPreferencesPatch,
    DraftCartMutation,
    DraftCartOut,
    LegacyFavoritesImportIn,
    SavedProductIdsOut,
)
from app.modules.buyers.models import BuyerNotificationPreference, SavedProduct
from app.platform.auth.access import require_buyer_owner
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_commit_before_response_db, get_db

router = APIRouter(prefix="/api/v1/buyer", tags=["buyer-features"])

_products = table(
    "products",
    column("id", BigInteger),
    column("active", Boolean),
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


def _preferences_out(preferences: BuyerNotificationPreference) -> BuyerNotificationPreferences:
    return BuyerNotificationPreferences.model_validate(
        {
            "promotionalInApp": preferences.promotional_in_app,
            "promotionalEmail": preferences.promotional_email,
            "promotionalSms": preferences.promotional_sms,
            "stockAlertInApp": preferences.stock_alert_in_app,
            "stockAlertEmail": preferences.stock_alert_email,
            "stockAlertSms": preferences.stock_alert_sms,
            "orderUpdateInApp": preferences.order_update_in_app,
            "orderUpdateEmail": preferences.order_update_email,
            "orderUpdateSms": preferences.order_update_sms,
        }
    )


async def _get_preferences(
    db: AsyncSession, buyer_id: int, *, for_update: bool = False
) -> BuyerNotificationPreference:
    preferences = await db.get(BuyerNotificationPreference, buyer_id)
    if preferences is not None and not for_update:
        return preferences

    if preferences is None:
        await db.execute(
            pg_insert(BuyerNotificationPreference)
            .values(buyer_id=buyer_id)
            .on_conflict_do_nothing(index_elements=[BuyerNotificationPreference.buyer_id])
        )

    query = select(BuyerNotificationPreference).where(
        BuyerNotificationPreference.buyer_id == buyer_id
    )
    if for_update:
        query = query.with_for_update().execution_options(populate_existing=True)
    return (await db.execute(query)).scalar_one()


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


@router.post("/saved-products/{product_id:int}", response_model=SavedProductIdsOut)
async def save_product(
    product_id: int,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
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


@router.delete("/saved-products/{product_id:int}", response_model=SavedProductIdsOut)
async def unsave_product(
    product_id: int,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> SavedProductIdsOut:
    saved = await db.get(SavedProduct, (buyer.id, product_id))
    if saved is not None:
        await db.delete(saved)
    return await get_saved_products(db, buyer)


@router.post("/saved-products/import", response_model=SavedProductIdsOut)
async def import_legacy_favorites(
    body: LegacyFavoritesImportIn,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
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
    return await read_draft_cart(db, buyer.id)


@router.put("/draft-cart", response_model=DraftCartOut)
async def save_draft_cart(
    body: DraftCartMutation,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> DraftCartOut:
    return await write_draft_cart(db, buyer.id, body)


@router.delete("/draft-cart", response_model=DraftCartOut)
async def delete_draft_cart(
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
    expected_version: Annotated[int, Query(alias="expectedVersion", ge=0)],
) -> DraftCartOut:
    return await save_draft_cart(
        DraftCartMutation(items=[], expectedVersion=expected_version), db, buyer
    )


@router.get("/notification-preferences", response_model=BuyerNotificationPreferences)
async def get_notification_preferences(
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> BuyerNotificationPreferences:
    return _preferences_out(await _get_preferences(db, buyer.id))


@router.patch("/notification-preferences", response_model=BuyerNotificationPreferences)
async def patch_notification_preferences(
    body: BuyerNotificationPreferencesPatch,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> BuyerNotificationPreferences:
    preferences = await _get_preferences(db, buyer.id, for_update=True)
    for field, value in body.model_dump(exclude_unset=True).items():
        if value is not None:
            setattr(preferences, field, value)
    return _preferences_out(preferences)


__all__ = ["clear_buyer_draft_cart", "router"]

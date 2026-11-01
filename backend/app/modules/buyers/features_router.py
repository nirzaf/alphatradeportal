from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import BigInteger, Boolean, Integer, column, select, table
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.features_schemas import (
    BuyerNotificationPreferences,
    BuyerNotificationPreferencesPatch,
    DraftCartIn,
    DraftCartItem,
    DraftCartMutation,
    DraftCartNotice,
    DraftCartOut,
    LegacyFavoritesImportIn,
    SavedProductIdsOut,
)
from app.modules.buyers.models import BuyerNotificationPreference, DraftCart, SavedProduct, User
from app.modules.catalog.public import normalize_quantity
from app.platform.auth.access import require_buyer_owner
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.settings.runtime_values import get_runtime_values

router = APIRouter(prefix="/api/v1/buyer", tags=["buyer-features"])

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
        notices=_draft_notices(draft.items_json, normalized),
    )


@router.put("/draft-cart", response_model=DraftCartOut)
async def save_draft_cart(
    body: DraftCartMutation,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[AuthenticatedUser, Depends(require_buyer_owner)],
) -> DraftCartOut:
    normalized = await _normalize_draft_items(db, body)
    draft = await _locked_draft(db, buyer.id)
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


async def clear_buyer_draft_cart(db: AsyncSession, buyer_id: int) -> None:
    """Clear the draft inside the successful order transaction."""
    draft = await _locked_draft(db, buyer_id)
    draft.items_json = []
    draft.version += 1


__all__ = ["clear_buyer_draft_cart", "router"]

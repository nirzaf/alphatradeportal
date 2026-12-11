from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from app.modules.buyers import cart_service
from app.modules.buyers import features_router as features
from app.modules.buyers.features_schemas import (
    BuyerNotificationPreferencesPatch,
    DraftCartMutation,
    LegacyFavoritesImportIn,
)
from app.modules.buyers.models import BuyerNotificationPreference, DraftCart
from fastapi import HTTPException
from sqlalchemy.dialects import postgresql

from .conftest import FakeResult


@pytest.mark.asyncio
async def test_draft_normalization_conflicts_clear_and_restore_notices(monkeypatch):
    monkeypatch.setattr(
        cart_service, "get_runtime_values", AsyncMock(return_value={"enable_inventory": True})
    )
    product = SimpleNamespace(
        id=1,
        minimum_order=10,
        order_increment=6,
        max_quantity=27,
        stock=25,
        reserved_stock=0,
        non_sellable_stock=0,
    )
    db = MagicMock()
    db.execute = AsyncMock(return_value=FakeResult(rows=[product]))
    draft = DraftCart(buyer_id=1, items_json=[], version=0)
    db.get = AsyncMock(return_value=draft)
    db.flush = AsyncMock()
    db.refresh = AsyncMock()
    buyer = SimpleNamespace(id=1)
    payload = DraftCartMutation(
        expectedVersion=0,
        items=[{"productId": 1, "quantity": 100}, {"productId": 2, "quantity": 2}],
    )
    saved = await features.save_draft_cart(payload, db, buyer)
    assert saved.version == 1 and saved.items[0].quantity == 22
    assert [notice.code for notice in saved.notices] == ["QUANTITY_ADJUSTED", "PRODUCT_UNAVAILABLE"]
    with pytest.raises(HTTPException) as stale:
        await features.save_draft_cart(payload, db, buyer)
    assert stale.value.detail == {"code": "DRAFT_VERSION_CONFLICT", "version": 1}
    assert draft.items_json == [{"product_id": 1, "quantity": 22}]
    product.stock = 9
    restored = await features.get_draft_cart(db, buyer)
    assert restored.items == [] and restored.notices[0].code == "PRODUCT_UNAVAILABLE"
    assert draft.items_json != []  # reading an adjusted snapshot does not mutate the saved draft
    with pytest.raises(HTTPException):
        await features.delete_draft_cart(db, buyer, 0)
    cleared = await features.delete_draft_cart(db, buyer, 1)
    assert cleared.version == 2 and cleared.items == [] and cleared.notices == []
    assert draft.version == 2 and draft.items_json == []
    assert (await features.get_draft_cart(db, buyer)).version == 2
    db.get.return_value = None
    assert (await features.get_draft_cart(db, buyer)).version == 0
    await features.clear_buyer_draft_cart(db, 1)
    created = db.add.call_args.args[0]
    assert created.version == 1 and created.items_json == []


@pytest.mark.asyncio
async def test_saved_import_requires_confirmation_and_deduplicates_active_products():
    buyer = SimpleNamespace(id=1)
    db = MagicMock()
    db.execute = AsyncMock(side_effect=[FakeResult(rows=[1]), FakeResult(), FakeResult(rows=[1])])
    body = LegacyFavoritesImportIn(productIds=[1, 1, 2], confirmed=False)
    with pytest.raises(HTTPException):
        await features.import_legacy_favorites(body, db, buyer)
    db.execute.assert_not_called()
    body.confirmed = True
    assert (await features.import_legacy_favorites(body, db, buyer)).product_ids == [1]
    db.execute.side_effect = [FakeResult(rows=[1]), FakeResult(), FakeResult(rows=[1])]
    assert (await features.save_product(1, db, buyer)).product_ids == [1]
    db.execute.side_effect = [FakeResult(rows=[])]
    with pytest.raises(HTTPException) as missing:
        await features.save_product(2, db, buyer)
    assert missing.value.status_code == 404
    db.get = AsyncMock(return_value=object())
    db.delete = AsyncMock()
    db.execute.side_effect = [FakeResult(rows=[])]
    assert (await features.unsave_product(1, db, buyer)).product_ids == []
    db.delete.assert_awaited_once()


@pytest.mark.asyncio
async def test_notification_preferences_patch_does_not_enable_unspecified_channels():
    preferences = BuyerNotificationPreference(
        buyer_id=1,
        promotional_in_app=True,
        promotional_email=True,
        promotional_sms=True,
        stock_alert_in_app=True,
        stock_alert_email=False,
        stock_alert_sms=False,
        order_update_in_app=True,
        order_update_email=True,
        order_update_sms=True,
    )
    db = MagicMock()
    db.get = AsyncMock(return_value=preferences)
    db.execute = AsyncMock(return_value=FakeResult(value=preferences))
    result = await features.patch_notification_preferences(
        BuyerNotificationPreferencesPatch(stockAlertEmail=True), db, SimpleNamespace(id=1)
    )
    assert result.stock_alert_email is True and result.stock_alert_sms is False
    locked_select = db.execute.await_args.args[0]
    assert locked_select._for_update_arg is not None
    assert locked_select.get_execution_options()["populate_existing"] is True
    assert (
        await features.get_notification_preferences(db, SimpleNamespace(id=1))
    ).promotional_in_app is True


@pytest.mark.asyncio
async def test_notification_preferences_initialization_uses_conflict_safe_insert():
    preferences = BuyerNotificationPreference(
        buyer_id=1,
        promotional_in_app=True,
        promotional_email=True,
        promotional_sms=True,
        stock_alert_in_app=True,
        stock_alert_email=False,
        stock_alert_sms=False,
        order_update_in_app=True,
        order_update_email=True,
        order_update_sms=True,
    )
    db = MagicMock()
    db.get = AsyncMock(return_value=None)
    db.execute = AsyncMock(side_effect=[FakeResult(), FakeResult(value=preferences)])

    result = await features.get_notification_preferences(db, SimpleNamespace(id=1))

    assert result.model_dump(by_alias=True) == {
        "promotionalInApp": True,
        "promotionalEmail": True,
        "promotionalSms": True,
        "stockAlertInApp": True,
        "stockAlertEmail": False,
        "stockAlertSms": False,
        "orderUpdateInApp": True,
        "orderUpdateEmail": True,
        "orderUpdateSms": True,
    }
    insert_sql = str(db.execute.await_args_list[0].args[0].compile(dialect=postgresql.dialect()))
    assert "ON CONFLICT (buyer_id) DO NOTHING" in insert_sql
    assert len(db.execute.await_args_list) == 2


def test_notification_preferences_reject_coerced_booleans():
    with pytest.raises(ValueError):
        BuyerNotificationPreferencesPatch(orderUpdateEmail="false")

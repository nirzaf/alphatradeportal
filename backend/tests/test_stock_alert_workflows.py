from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from app.modules.notifications import stock_alerts_router as alerts
from app.modules.notifications.models import StockAlert
from app.modules.notifications.stock_alerts_schemas import StockAlertCreate
from fastapi import HTTPException


def result(value=None, rows=()):
    response = MagicMock()
    response.all.return_value = list(rows)
    response.scalars.return_value.all.return_value = list(rows)
    response.scalar_one_or_none.return_value = value
    response.mappings.return_value.one.return_value = value
    response.mappings.return_value.one_or_none.return_value = value
    return response


def subscription():
    return StockAlert(
        id=1,
        buyer_id=1,
        product_id=2,
        channels_json=["in_app", "email", "sms"],
        active=True,
        availability_cycle=0,
        last_available=False,
    )


@pytest.mark.asyncio
async def test_stock_worker_enqueues_enabled_channels_transactionally_and_completes_once(
    monkeypatch,
):
    alert = subscription()
    user = {
        "email": "buyer@example.com",
        "phone": "+94771234567",
        "contact_name": "Buyer",
        "language_preference": "en",
    }
    preferences = {"stock_alert_in_app": True, "stock_alert_email": True, "stock_alert_sms": True}
    db = AsyncMock()
    db.execute.side_effect = [
        result(rows=[(alert, "Tea", 10, 2, 0)]),
        result(user),
        result(preferences),
    ]
    context = AsyncMock()
    context.__aenter__.return_value = db
    monkeypatch.setattr(alerts, "async_session", lambda: context)
    monkeypatch.setattr(alerts, "_inventory_enabled", AsyncMock(return_value=True))
    for method in ["queue_email", "queue_sms", "create_notification"]:
        monkeypatch.setattr(alerts, method, AsyncMock())
    assert await alerts.process_stock_alert_batch() == 1
    assert not alert.active and alert.notified_cycle == alert.availability_cycle == 1
    alerts.create_notification.assert_awaited_once()
    alerts.queue_email.assert_awaited_once()
    alerts.queue_sms.assert_awaited_once()
    sms_args = alerts.queue_sms.await_args.args
    assert "Tea is back in stock" in sms_args[2]
    assert f"{alerts.settings.buyer_portal_url}/?product=2" in sms_args[2]
    assert alerts.queue_sms.await_args.kwargs["language"] == "en"
    db.commit.assert_awaited_once()
    sql = str(db.execute.call_args_list[0].args[0])
    assert "portal_users.status" in sql and "products.active" in sql and "LIMIT" in sql


@pytest.mark.asyncio
async def test_stock_worker_skips_subscription_when_preferences_remove_every_channel(monkeypatch):
    alert = subscription()
    user = {
        "email": "buyer@example.com",
        "phone": "+94771234567",
        "contact_name": "Buyer",
        "language_preference": "en",
    }
    preferences = {
        "stock_alert_in_app": False,
        "stock_alert_email": False,
        "stock_alert_sms": False,
    }
    db = AsyncMock()
    db.execute.side_effect = [
        result(rows=[(alert, "Tea", 10, 2, 0)]),
        result(user),
        result(preferences),
    ]
    context = AsyncMock()
    context.__aenter__.return_value = db
    monkeypatch.setattr(alerts, "async_session", lambda: context)
    monkeypatch.setattr(alerts, "_inventory_enabled", AsyncMock(return_value=True))
    for method in ["queue_email", "queue_sms", "create_notification"]:
        monkeypatch.setattr(alerts, method, AsyncMock())

    assert await alerts.process_stock_alert_batch() == 0
    assert not alert.active
    assert alert.notified_cycle is None
    alerts.create_notification.assert_not_awaited()
    alerts.queue_email.assert_not_awaited()
    alerts.queue_sms.assert_not_awaited()
    db.commit.assert_awaited_once()


@pytest.mark.asyncio
async def test_subscribe_lists_channels_and_rearm_respects_preferences(monkeypatch):
    monkeypatch.setattr(alerts, "_inventory_enabled", AsyncMock(return_value=True))
    alert = subscription()
    alert.active = False
    alert.last_available = True
    db = AsyncMock()
    db.execute.side_effect = [
        result({"id": 2, "stock": 0, "reserved_stock": 0}),
        result({}),
        result(None),
        result(),
        result(alert),
    ]
    body = StockAlertCreate(productId=2)
    saved = await alerts.subscribe_stock_alert(body, db, SimpleNamespace(id=1))
    assert saved.active and saved.channels == ["in_app"] and alert.last_available is False
    db.execute.side_effect = [result(rows=[alert])]
    assert (await alerts.list_stock_alerts(db, SimpleNamespace(id=1)))[0].product_id == 2
    db.execute.side_effect = [result(alert)]
    await alerts.remove_stock_alert(2, db, SimpleNamespace(id=1))
    db.delete.assert_awaited_once_with(alert)
    db.execute.side_effect = [
        result({"id": 2, "stock": 0, "reserved_stock": 0}),
        result({"email": "buyer@example.com"}),
        result(None),
    ]
    with pytest.raises(HTTPException) as disabled:
        await alerts.subscribe_stock_alert(
            StockAlertCreate(productId=2, channels=["email"]), db, SimpleNamespace(id=1)
        )
    assert disabled.value.detail == "STOCK_ALERT_CHANNEL_DISABLED"


@pytest.mark.asyncio
async def test_stock_worker_does_not_queue_quarantine_only_snapshot(monkeypatch):
    alert = subscription()
    db = AsyncMock()
    db.execute.return_value = result(rows=[(alert, "Tea", 10, 2, 8)])
    context = AsyncMock()
    context.__aenter__.return_value = db
    monkeypatch.setattr(alerts, "async_session", lambda: context)
    monkeypatch.setattr(alerts, "_inventory_enabled", AsyncMock(return_value=True))
    for method in ["queue_email", "queue_sms", "create_notification"]:
        monkeypatch.setattr(alerts, method, AsyncMock())
    assert await alerts.process_stock_alert_batch() == 0
    alerts.create_notification.assert_not_awaited()
    alerts.queue_email.assert_not_awaited()
    alerts.queue_sms.assert_not_awaited()
    assert alert.last_available is False and alert.active is True
    db.execute.assert_awaited_once()

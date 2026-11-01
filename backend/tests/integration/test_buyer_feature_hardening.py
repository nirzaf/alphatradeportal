import asyncio
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from app.modules.notifications import stock_alerts_router
from app.platform.database.database import engine
from sqlalchemy import text

pytestmark = pytest.mark.integration
BUYER = {"Authorization": "Bearer buyer-token"}


@pytest.mark.asyncio
async def test_saved_import_route_and_owner_boundary(api_client):
    response = await api_client.post(
        "/api/v1/buyer/saved-products/import",
        headers=BUYER,
        json={"productIds": [1, 1], "confirmed": True},
    )
    assert response.status_code == 200, response.text
    assert response.json()["productIds"] == [1]
    forbidden = await api_client.post(
        "/api/v1/buyer/saved-products/import",
        headers={"Authorization": "Bearer super-token"},
        json={"productIds": [1], "confirmed": True},
    )
    assert forbidden.status_code == 403


@pytest.mark.asyncio
async def test_notification_preferences_concurrent_first_reads_create_one_default_row(api_client):
    path = "/api/v1/buyer/notification-preferences"
    defaults = {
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

    responses = await asyncio.wait_for(
        asyncio.gather(
            api_client.get(path, headers=BUYER),
            api_client.get(path, headers=BUYER),
        ),
        timeout=15,
    )

    assert [response.status_code for response in responses] == [200, 200], [
        response.text for response in responses
    ]
    assert [response.json() for response in responses] == [defaults, defaults]
    async with engine.connect() as connection:
        row_count = await connection.scalar(
            text(
                "SELECT COUNT(*) FROM buyer_notification_preferences "
                "WHERE buyer_id = (SELECT id FROM portal_users WHERE auth_user_id = "
                "'integration-buyer')"
            )
        )
    assert row_count == 1


@pytest.mark.asyncio
async def test_notification_preferences_concurrent_partial_patches_preserve_both_updates(
    api_client,
):
    path = "/api/v1/buyer/notification-preferences"
    initialized = await api_client.get(path, headers=BUYER)
    assert initialized.status_code == 200, initialized.text

    responses = await asyncio.wait_for(
        asyncio.gather(
            api_client.patch(path, headers=BUYER, json={"stockAlertEmail": True}),
            api_client.patch(path, headers=BUYER, json={"stockAlertSms": True}),
        ),
        timeout=15,
    )

    assert [response.status_code for response in responses] == [200, 200], [
        response.text for response in responses
    ]
    persisted = await api_client.get(path, headers=BUYER)
    assert persisted.status_code == 200, persisted.text
    assert persisted.json()["stockAlertEmail"] is True
    assert persisted.json()["stockAlertSms"] is True
    assert persisted.json()["promotionalEmail"] is True
    assert persisted.json()["stockAlertInApp"] is True


@pytest.mark.asyncio
async def test_draft_concurrent_first_writes_and_stale_clear(api_client):
    path = "/api/v1/buyer/draft-cart"

    async def save(quantity):
        return await api_client.put(
            path,
            headers=BUYER,
            json={"expectedVersion": 0, "items": [{"productId": 1, "quantity": quantity}]},
        )

    results = await asyncio.gather(save(2), save(3))
    assert sorted(response.status_code for response in results) == [200, 409]
    current = (await api_client.get(path, headers=BUYER)).json()
    assert current["version"] == 1
    cleared = await api_client.delete(path + "?expectedVersion=1", headers=BUYER)
    assert cleared.status_code == 200
    assert cleared.json()["version"] == 2 and cleared.json()["items"] == []
    stale = await api_client.put(
        path, headers=BUYER, json={"expectedVersion": 1, "items": [{"productId": 1, "quantity": 2}]}
    )
    assert stale.status_code == 409
    current = (await api_client.get(path, headers=BUYER)).json()
    assert current["items"] == [] and current["version"] == 2
    updated = await api_client.put(
        path, headers=BUYER, json={"expectedVersion": 2, "items": [{"productId": 1, "quantity": 4}]}
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["version"] == 3
    assert updated.json()["updatedAt"] is not None


@pytest.mark.asyncio
@pytest.mark.usefixtures("ledger_buyer_session")
async def test_checkout_clears_versioned_draft_and_preserves_metadata(api_client, monkeypatch):
    saved = await api_client.put(
        "/api/v1/buyer/draft-cart",
        headers=BUYER,
        json={"expectedVersion": 0, "items": [{"productId": 1, "quantity": 2}]},
    )
    assert saved.status_code == 200, saved.text
    headers = {**BUYER, "Idempotency-Key": "checkout-metadata-replay-1"}
    payload = {
        "items": [{"product_id": 1, "quantity": 2}],
        "delivery_address": "Warehouse A",
        "billing_address": "Office B",
        "po_reference": "PO-123",
        "payment_terms": "Agreed terms",
        "notes": "Handle carefully",
        "requested_delivery_date": str(datetime.now(ZoneInfo("Asia/Colombo")).date()),
    }
    submitted = await api_client.post("/api/v1/orders", headers=headers, json=payload)
    assert submitted.status_code == 200, submitted.text
    from app.modules.orders import router as orders_router

    class Tomorrow(datetime):
        @classmethod
        def now(cls, tz=None):
            midnight = datetime.now(ZoneInfo("Asia/Colombo")).replace(
                hour=0, minute=0, second=0, microsecond=0
            ) + timedelta(days=1)
            return midnight.astimezone(tz)

    monkeypatch.setattr(orders_router, "datetime", Tomorrow)
    replay = await api_client.post("/api/v1/orders", headers=headers, json=payload)
    assert replay.json() == submitted.json()
    async with engine.connect() as connection:
        row = (
            (
                await connection.execute(
                    text(
                        "SELECT delivery_address,billing_address,po_reference,payment_terms,notes FROM orders"
                    )
                )
            )
            .mappings()
            .one()
        )
        assert row["po_reference"] == "PO-123" and row["billing_address"] == "Office B"
    snapshot = (await api_client.get("/api/v1/buyer/draft-cart", headers=BUYER)).json()
    assert snapshot["items"] == [] and snapshot["version"] == 2
    stale = await api_client.put(
        "/api/v1/buyer/draft-cart",
        headers=BUYER,
        json={"expectedVersion": 1, "items": [{"productId": 1, "quantity": 2}]},
    )
    assert stale.status_code == 409


@pytest.mark.asyncio
@pytest.mark.usefixtures("ledger_buyer_session")
async def test_past_delivery_date_rejected(api_client):
    yesterday = datetime.now(ZoneInfo("Asia/Colombo")).date() - timedelta(days=1)
    response = await api_client.post(
        "/api/v1/orders",
        headers=BUYER,
        json={
            "items": [{"product_id": 1, "quantity": 1}],
            "requested_delivery_date": str(yesterday),
        },
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "REQUESTED_DELIVERY_DATE_IN_PAST"


@pytest.mark.asyncio
@pytest.mark.usefixtures("ledger_buyer_session")
async def test_concurrent_claim_retry_replays_instead_of_overclaim(api_client):
    order = await api_client.post(
        "/api/v1/orders", headers=BUYER, json={"items": [{"product_id": 1, "quantity": 2}]}
    )
    assert order.status_code == 200, order.text
    async with engine.begin() as connection:
        await connection.execute(text("UPDATE orders SET status='delivered'"))
        await connection.execute(text("UPDATE order_items SET fulfilled_quantity=quantity"))
        item_id = (await connection.execute(text("SELECT id FROM order_items"))).scalar_one()

    async def claim():
        return await api_client.post(
            f"/api/v1/orders/{order.json()['order_number']}/claims",
            headers={**BUYER, "Idempotency-Key": "claim-concurrent-identical"},
            json={"reason": "damaged", "items": [{"order_item_id": item_id, "quantity": 2}]},
        )

    first, second = await asyncio.gather(claim(), claim())
    assert first.status_code == second.status_code == 201, (first.text, second.text)
    assert first.json()["id"] == second.json()["id"]
    path = f"/api/v1/orders/{order.json()['order_number']}/claims"
    changed = await api_client.post(
        path,
        headers={**BUYER, "Idempotency-Key": "claim-concurrent-identical"},
        json={"reason": "damaged", "items": [{"order_item_id": item_id, "quantity": 1}]},
    )
    assert changed.status_code == 409
    excess = await api_client.post(
        path,
        headers={**BUYER, "Idempotency-Key": "claim-new-over-limit"},
        json={"reason": "damaged", "items": [{"order_item_id": item_id, "quantity": 1}]},
    )
    assert excess.status_code == 409
    claims = await api_client.get("/api/v1/claims?limit=1&status=submitted", headers=BUYER)
    assert claims.status_code == 200 and len(claims.json()) == 1
    following = await api_client.get(
        f"/api/v1/claims?limit=1&beforeId={first.json()['id']}", headers=BUYER
    )
    assert following.json() == []


@pytest.mark.asyncio
@pytest.mark.usefixtures("ledger_buyer_session")
async def test_checkout_racing_autosave_cannot_resurrect_cart(api_client):
    await api_client.put(
        "/api/v1/buyer/draft-cart",
        headers=BUYER,
        json={"expectedVersion": 0, "items": [{"productId": 1, "quantity": 1}]},
    )
    checkout, save = await asyncio.gather(
        api_client.post(
            "/api/v1/orders", headers=BUYER, json={"items": [{"product_id": 1, "quantity": 1}]}
        ),
        api_client.put(
            "/api/v1/buyer/draft-cart",
            headers=BUYER,
            json={"expectedVersion": 1, "items": [{"productId": 1, "quantity": 3}]},
        ),
    )
    assert checkout.status_code == 200, checkout.text
    assert save.status_code in {200, 409}, save.text
    draft = (await api_client.get("/api/v1/buyer/draft-cart", headers=BUYER)).json()
    assert draft["items"] == []
    assert draft["version"] == (3 if save.status_code == 200 else 2)


@pytest.mark.asyncio
async def test_stock_worker_skips_unavailable_and_disabled_before_batch_limit(monkeypatch):
    monkeypatch.setattr(stock_alerts_router.settings, "stock_alert_batch_size", 1)
    async with engine.begin() as connection:
        await connection.execute(text("UPDATE products SET stock=0"))
        await connection.execute(
            text("""
            INSERT INTO products (sku,name,category,description,pack,price,stock,reserved_stock,minimum_order,order_increment,active)
            VALUES ('AVAILABLE','Available','GENERAL HOUSEHOLDS','Available integration product','case',100,10,0,1,1,true)
        """)
        )
        await connection.execute(
            text("""
            INSERT INTO stock_alerts (buyer_id,product_id,channels_json,active,availability_cycle,last_available)
            VALUES (1,1,'["in_app"]',true,0,false), (3,2,'["in_app"]',true,0,false), (1,2,'["in_app"]',true,0,false)
        """)
        )
    assert await stock_alerts_router.process_stock_alert_batch() == 1
    assert await stock_alerts_router.process_stock_alert_batch() == 0
    async with engine.connect() as connection:
        notices = (
            (
                await connection.execute(
                    text("SELECT user_id FROM notifications WHERE type='stock_alert'")
                )
            )
            .scalars()
            .all()
        )
        assert notices == [1]
        assert (
            await connection.execute(
                text("SELECT active FROM stock_alerts WHERE buyer_id=1 AND product_id=2")
            )
        ).scalar_one() is False


@pytest.mark.asyncio
async def test_stock_subscribe_is_concurrency_safe_and_cancelled(api_client):
    async with engine.begin() as connection:
        await connection.execute(text("UPDATE products SET stock=0"))

    async def subscribe():
        return await api_client.post(
            "/api/v1/notifications/stock-alerts",
            headers=BUYER,
            json={"productId": 1, "channels": ["in_app"]},
        )

    first, second = await asyncio.gather(subscribe(), subscribe())
    assert first.status_code == second.status_code == 201, (first.text, second.text)
    assert first.json()["id"] == second.json()["id"]
    assert (
        await api_client.delete("/api/v1/notifications/stock-alerts/1", headers=BUYER)
    ).status_code == 204
    assert (await api_client.get("/api/v1/notifications/stock-alerts", headers=BUYER)).json() == []


@pytest.mark.asyncio
async def test_stock_subscription_rejects_disabled_channels_and_missing_destinations(api_client):
    async with engine.begin() as connection:
        await connection.execute(text("UPDATE products SET stock=0"))
        await connection.execute(
            text(
                "INSERT INTO buyer_notification_preferences (buyer_id, stock_alert_email, stock_alert_sms) VALUES (1,false,true)"
            )
        )
    for channel, detail in [
        ("email", "STOCK_ALERT_CHANNEL_DISABLED"),
        ("sms", "STOCK_ALERT_DESTINATION_REQUIRED"),
    ]:
        response = await api_client.post(
            "/api/v1/notifications/stock-alerts",
            headers=BUYER,
            json={"productId": 1, "channels": [channel]},
        )
        assert response.status_code == 422
        assert response.json()["detail"] == detail
    assert (await api_client.get("/api/v1/notifications/stock-alerts", headers=BUYER)).json() == []


@pytest.mark.asyncio
async def test_campaign_confirmation_conflict_rolls_back_and_all_active_is_snapshotted(
    approved_promotion_revision,
):
    from app.modules.administration.campaigns import count_audience, create_campaign_job
    from app.platform.database.database import async_session
    from fastapi import HTTPException

    fields = dict(
        campaign_type="promotional_offers",
        banner_url="https://example.com/banner.webp",
        link_url="",
        created_by=2,
        idempotency_key="integration-campaign-confirmation",
        promotion_revision_id="",
    )
    async with async_session() as session:
        fields["promotion_revision_id"] = await approved_promotion_revision(
            session,
            created_by=2,
            campaign_type="promotional_offers",
            asset_url="https://example.com/banner.webp",
            destination_url="",
        )
        assert await count_audience(session, {}) == 1
        with pytest.raises(HTTPException) as conflict:
            await create_campaign_job(session, **fields, expected_audience_count=2)
        assert conflict.value.status_code == 409
        await session.rollback()
    async with engine.connect() as connection:
        assert (
            await connection.execute(text("SELECT count(*) FROM campaign_jobs"))
        ).scalar_one() == 0
        assert (
            await connection.execute(text("SELECT count(*) FROM campaign_recipients"))
        ).scalar_one() == 0
    async with async_session() as session:
        fields["promotion_revision_id"] = await approved_promotion_revision(
            session,
            created_by=2,
            campaign_type="promotional_offers",
            asset_url="https://example.com/banner.webp",
            destination_url="",
        )
        job = await create_campaign_job(session, **fields, expected_audience_count=1)
        assert job.audience_count == 1 and job.audience_criteria == {}
        await session.commit()
    async with engine.begin() as connection:
        await connection.execute(text("UPDATE portal_users SET status='active' WHERE id=3"))
        assert (
            await connection.execute(text("SELECT buyer_id FROM campaign_recipients"))
        ).scalars().all() == [1]
    async with async_session() as session:
        replay = await create_campaign_job(session, **fields, expected_audience_count=1)
        assert replay.id == job.id and replay.audience_count == 1

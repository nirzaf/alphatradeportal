import asyncio
from datetime import datetime, timezone

import pytest
from app.modules.orders.idempotency_cleanup import delete_expired_idempotency_keys
from app.modules.orders.reservation_expiry import release_expired_reservations
from app.platform.database.database import async_session
from app.platform.settings.config import settings
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.exc import TimeoutError as SqlAlchemyTimeoutError
from sqlalchemy.ext.asyncio import create_async_engine

pytestmark = pytest.mark.integration

BUYER_HEADERS = {"Authorization": "Bearer buyer-token"}
ADMIN_HEADERS = {"Authorization": "Bearer admin-token"}


async def product_id() -> int:
    async with async_session() as session:
        return (
            await session.execute(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        ).scalar_one()


async def scalar(statement: str):
    async with async_session() as session:
        return (await session.execute(text(statement))).scalar_one()


async def set_inventory_runtime(enabled: bool) -> None:
    async with async_session.begin() as session:
        await session.execute(
            text(
                "UPDATE system_settings SET value=CAST(:value AS jsonb) WHERE key='enable_inventory'"
            ),
            {"value": "true" if enabled else "false"},
        )


async def submit(api_client, *, quantity: int, key: str):
    return await api_client.post(
        "/api/orders",
        headers={**BUYER_HEADERS, "Idempotency-Key": key},
        json={"items": [{"product_id": await product_id(), "quantity": quantity}]},
    )


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_concurrent_orders_do_not_oversell(api_client):
    first, second = await asyncio.gather(
        submit(api_client, quantity=6, key="stock-race-a"),
        submit(api_client, quantity=6, key="stock-race-b"),
    )

    assert sorted([first.status_code, second.status_code]) == [200, 409]
    assert await scalar("SELECT reserved_stock FROM products WHERE sku='INT-TEA'") == 6
    assert await scalar("SELECT count(*) FROM orders") == 1


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_concurrent_idempotency_replays_the_winner(api_client):
    first, second = await asyncio.gather(
        submit(api_client, quantity=2, key="same-submission"),
        submit(api_client, quantity=2, key="same-submission"),
    )

    assert first.status_code == second.status_code == 200
    assert first.json()["order_number"] == second.json()["order_number"]
    assert await scalar("SELECT count(*) FROM orders") == 1
    assert await scalar("SELECT count(*) FROM idempotency_keys") == 1


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_retention_purges_only_expired_idempotency_keys_in_bounded_batches(api_client):
    for key in ("expired-a", "expired-b", "still-live"):
        assert (await submit(api_client, quantity=1, key=key)).status_code == 200
    async with async_session.begin() as session:
        await session.execute(
            text(
                "UPDATE idempotency_keys SET expires_at = NOW() - INTERVAL '1 minute' "
                "WHERE key IN ('expired-a','expired-b')"
            )
        )

    async with async_session.begin() as session:
        assert await delete_expired_idempotency_keys(session, batch_size=1) == 1
    async with async_session.begin() as session:
        assert await delete_expired_idempotency_keys(session, batch_size=1) == 1
    async with async_session.begin() as session:
        assert await delete_expired_idempotency_keys(session, batch_size=1) == 0
    assert await scalar("SELECT string_agg(key, ',') FROM idempotency_keys") == "still-live"

    # A purged key no longer replays; reusing it records a fresh submission.
    reused = await submit(api_client, quantity=1, key="expired-a")
    assert reused.status_code == 200
    assert await scalar("SELECT count(*) FROM orders") == 4
    assert await scalar("SELECT count(*) FROM idempotency_keys") == 2

    # An expired key the worker has not reached yet is replaced during reuse.
    async with async_session.begin() as session:
        await session.execute(
            text(
                "UPDATE idempotency_keys SET expires_at = NOW() - INTERVAL '1 minute' "
                "WHERE key = 'still-live'"
            )
        )
    assert (await submit(api_client, quantity=1, key="still-live")).status_code == 200
    assert await scalar("SELECT count(*) FROM orders") == 5
    assert (
        await scalar(
            "SELECT count(*) FROM idempotency_keys WHERE key='still-live' AND expires_at > NOW()"
        )
        == 1
    )


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_order_side_effects_commit_together(api_client):
    before_audits = await scalar("SELECT count(*) FROM audit_events")
    response = await submit(api_client, quantity=2, key="atomic-order")
    assert response.status_code == 200

    counts = {
        table: await scalar(f"SELECT count(*) FROM {table}")
        for table in [
            "orders",
            "order_status_history",
            "notifications",
            "email_outbox",
            "audit_events",
        ]
    }
    assert counts == {
        "orders": 1,
        "order_status_history": 1,
        "notifications": 2,
        "email_outbox": 2,
        "audit_events": before_audits + 2,  # reservation + order submission
    }
    async with async_session() as session:
        recipients = (
            await session.execute(
                text(
                    "SELECT u.auth_user_id, n.type FROM notifications n "
                    "JOIN portal_users u ON u.id = n.user_id"
                )
            )
        ).all()
    assert set(recipients) == {
        ("integration-buyer", "order_created"),
        ("integration-admin", "new_order"),
    }


async def test_media_metadata_update_returns_refreshed_timestamp_and_audit(api_client):
    async with async_session.begin() as session:
        asset_id = await session.scalar(
            text(
                """
                INSERT INTO media_assets
                    (filename, object_key, public_url, mime_type, size_bytes,
                     width, height, title, alt_text, status, enhancement_status)
                VALUES
                    ('metadata.png', 'media/integration/metadata.png',
                     'https://cdn.example.test/media/integration/metadata.png',
                     'image/png', 1024, 300, 300, 'Before', 'Before alt',
                     'active', 'not_started')
                RETURNING id
                """
            )
        )

    response = await api_client.patch(
        f"/api/admin/media/{asset_id}",
        headers=ADMIN_HEADERS,
        json={"title": "Updated title", "alt_text": "Updated alt"},
    )

    assert response.status_code == 200
    assert response.json()["title"] == "Updated title"
    assert response.json()["altText"] == "Updated alt"
    assert response.json()["updatedAt"]
    assert (
        await scalar(
            f"SELECT count(*) FROM audit_events WHERE event_type='media_asset_updated' "
            f"AND target_id='{asset_id}'"
        )
        == 1
    )


async def test_media_metadata_update_rolls_back_when_audit_fails(api_client, monkeypatch):
    async with async_session.begin() as session:
        asset_id = await session.scalar(
            text(
                """
                INSERT INTO media_assets
                    (filename, object_key, public_url, mime_type, size_bytes,
                     title, status, enhancement_status)
                VALUES
                    ('rollback.png', 'media/integration/rollback.png',
                     'https://cdn.example.test/media/integration/rollback.png',
                     'image/png', 1024, 'Before', 'active', 'not_started')
                RETURNING id
                """
            )
        )

    async def fail_audit(*_args, **_kwargs):
        raise RuntimeError("forced media audit failure")

    monkeypatch.setattr("app.modules.media.router.record_audit_event", fail_audit)
    response = await api_client.patch(
        f"/api/admin/media/{asset_id}",
        headers=ADMIN_HEADERS,
        json={"title": "Must roll back", "alt_text": "Must roll back"},
    )

    assert response.status_code == 500
    assert await scalar(f"SELECT title FROM media_assets WHERE id={asset_id}") == "Before"
    assert (
        await scalar(
            f"SELECT count(*) FROM audit_events WHERE event_type='media_asset_updated' "
            f"AND target_id='{asset_id}'"
        )
        == 0
    )


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_database_failure_rolls_back_every_order_side_effect(api_client, monkeypatch):
    async def fail_audit(*_args, **_kwargs):
        raise RuntimeError("forced audit failure")

    monkeypatch.setattr("app.modules.orders.router.record_audit_event", fail_audit)
    before_audits = await scalar("SELECT count(*) FROM audit_events")
    response = await submit(api_client, quantity=2, key="rollback-order")
    assert response.status_code == 500
    for table in [
        "orders",
        "order_status_history",
        "notifications",
        "email_outbox",
        "idempotency_keys",
    ]:
        assert await scalar(f"SELECT count(*) FROM {table}") == 0
    assert await scalar("SELECT count(*) FROM audit_events") == before_audits
    assert await scalar("SELECT reserved_stock FROM products WHERE sku='INT-TEA'") == 0


async def test_buyer_lifecycle_outbox_failure_rolls_back_transition(api_client, monkeypatch):
    async with async_session.begin() as session:
        buyer_id = await session.scalar(
            text(
                """
                INSERT INTO portal_users
                    (business_name,contact_name,email,phone,auth_user_id,role,status,language_preference)
                VALUES
                    ('Pending Buyer','Pending','pending@example.test','+94770000002',
                     'integration-pending','buyer','pending_approval','en')
                RETURNING id
                """
            )
        )

    async def fail_outbox(*_args, **_kwargs):
        raise RuntimeError("forced buyer outbox failure")

    monkeypatch.setattr("app.modules.buyers.lifecycle.queue_email", fail_outbox)
    response = await api_client.patch(
        f"/api/admin/buyers/{buyer_id}/status",
        headers=ADMIN_HEADERS,
        json={"id": buyer_id, "status": "active"},
    )
    assert response.status_code == 500
    assert (
        await scalar("SELECT status FROM portal_users WHERE auth_user_id='integration-pending'")
        == "pending_approval"
    )
    for table in ("notifications", "email_outbox", "sms_outbox", "audit_events", "auth_audit_logs"):
        assert await scalar(f"SELECT count(*) FROM {table}") == 0


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_order_lifecycle_outbox_failure_rolls_back_transition(api_client, monkeypatch):
    created = await submit(api_client, quantity=2, key="approval-outbox-rollback")
    assert created.status_code == 200
    order_id = await scalar("SELECT id FROM orders")
    before_audits = await scalar("SELECT count(*) FROM audit_events")

    async def fail_outbox(*_args, **_kwargs):
        raise RuntimeError("forced order outbox failure")

    monkeypatch.setattr("app.modules.orders.lifecycle.queue_email", fail_outbox)
    response = await api_client.post(f"/api/admin/orders/{order_id}/approve", headers=ADMIN_HEADERS)
    assert response.status_code == 500
    assert await scalar("SELECT status FROM orders") == "submitted"
    assert await scalar("SELECT invoice_version FROM orders") == 0
    assert await scalar("SELECT invoice_asset_id FROM orders") is None
    assert await scalar("SELECT reserved_stock FROM products WHERE sku='INT-TEA'") == 2
    assert await scalar("SELECT count(*) FROM order_status_history") == 1
    assert await scalar("SELECT count(*) FROM media_assets") == 0
    # Submission notified the Buyer and active Admin; failed approval must
    # add none of its own durable effects.
    assert await scalar("SELECT count(*) FROM notifications") == 2
    assert await scalar("SELECT count(*) FROM email_outbox") == 2
    assert await scalar("SELECT count(*) FROM audit_events") == before_audits


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_database_constraints_reject_invalid_product_and_order_state(api_client):
    with pytest.raises(IntegrityError):
        async with async_session.begin() as session:
            await session.execute(text("UPDATE products SET price=-1 WHERE sku='INT-TEA'"))
    assert await scalar("SELECT price FROM products WHERE sku='INT-TEA'") >= 0

    created = await submit(api_client, quantity=1, key="constraint-order")
    assert created.status_code == 200
    created_order = await scalar("SELECT id FROM orders LIMIT 1")

    with pytest.raises(IntegrityError):
        async with async_session.begin() as session:
            await session.execute(
                text("UPDATE orders SET status='invalid-state' WHERE id=:order_id"),
                {"order_id": created_order},
            )

    with pytest.raises(IntegrityError):
        async with async_session.begin() as session:
            await session.execute(
                text("UPDATE orders SET inventory_reservation_active=NULL WHERE id=:order_id"),
                {"order_id": created_order},
            )


async def test_database_pool_exhaustion_and_slow_queries_are_bounded():
    bounded_pool = create_async_engine(
        settings.database_url,
        pool_size=1,
        max_overflow=0,
        pool_timeout=0.05,
    )
    try:
        async with bounded_pool.connect():
            with pytest.raises(SqlAlchemyTimeoutError):
                await bounded_pool.connect()
    finally:
        await bounded_pool.dispose()

    bounded_query = create_async_engine(
        settings.database_url,
        connect_args={"command_timeout": 0.05},
    )
    try:
        with pytest.raises((DBAPIError, TimeoutError)):
            async with bounded_query.connect() as connection:
                await connection.execute(text("SELECT pg_sleep(1)"))
    finally:
        await bounded_query.dispose()


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_cancellation_releases_reservation_once(api_client):
    created = await submit(api_client, quantity=4, key="cancel-once")
    assert created.status_code == 200
    order_id = await scalar("SELECT id FROM orders")

    approved = await api_client.post(f"/api/admin/orders/{order_id}/approve", headers=ADMIN_HEADERS)
    assert approved.status_code == 200
    cancelled = await api_client.patch(
        f"/api/admin/orders/{order_id}/status",
        headers=ADMIN_HEADERS,
        json={"status": "cancelled", "reason": "Buyer requested cancellation"},
    )
    assert cancelled.status_code == 200
    repeated = await api_client.patch(
        f"/api/admin/orders/{order_id}/status",
        headers=ADMIN_HEADERS,
        json={"status": "cancelled", "reason": "Repeated request"},
    )
    assert repeated.status_code == 200
    assert await scalar("SELECT reserved_stock FROM products WHERE sku='INT-TEA'") == 0
    assert (
        await scalar("SELECT count(*) FROM order_status_history WHERE to_status='cancelled'") == 1
    )
    assert await scalar("SELECT invoice_revoked_at IS NOT NULL FROM orders") is True
    assert await scalar("SELECT invoice_url IS NULL FROM orders") is True
    assert await scalar("SELECT count(*) FROM media_assets WHERE status='archived'") == 1


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_concurrent_cancellation_releases_reservation_exactly_once(api_client):
    created = await submit(api_client, quantity=4, key="concurrent-cancel")
    assert created.status_code == 200
    order_id = await scalar("SELECT id FROM orders")
    approved = await api_client.post(f"/api/admin/orders/{order_id}/approve", headers=ADMIN_HEADERS)
    assert approved.status_code == 200

    async def cancel(reason: str):
        return await api_client.patch(
            f"/api/admin/orders/{order_id}/status",
            headers=ADMIN_HEADERS,
            json={"status": "cancelled", "reason": reason},
        )

    first, second = await asyncio.gather(
        cancel("Concurrent cancellation A"), cancel("Concurrent cancellation B")
    )
    assert sorted([first.status_code, second.status_code]) == [200, 200]
    assert await scalar("SELECT reserved_stock FROM products WHERE sku='INT-TEA'") == 0
    assert (
        await scalar("SELECT count(*) FROM order_status_history WHERE to_status='cancelled'") == 1
    )


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_reservation_expiry_uses_persisted_order_marker_not_runtime_flag(api_client):
    owned = await submit(api_client, quantity=2, key="expiry-marker-true")
    assert owned.status_code == 200
    owned_number = owned.json()["order_number"]

    async with async_session.begin() as session:
        await session.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )

    no_reservation = await submit(api_client, quantity=1, key="expiry-marker-false")
    assert no_reservation.status_code == 200
    no_reservation_number = no_reservation.json()["order_number"]

    async with async_session.begin() as session:
        await session.execute(
            text(
                "UPDATE orders SET created_at=NOW() - INTERVAL '10 days' "
                "WHERE order_number IN (:owned, :disabled)"
            ),
            {
                "owned": owned_number,
                "disabled": no_reservation_number,
            },
        )
    async with async_session.begin() as session:
        released = await release_expired_reservations(
            session,
            now=datetime.now(timezone.utc),
            job_id="integration-expiry-sweep",
        )

    assert released == 1
    assert (
        await scalar(f"SELECT status FROM orders WHERE order_number='{owned_number}'")
        == "cancelled"
    )
    assert (
        await scalar(
            f"SELECT inventory_reservation_active FROM orders WHERE order_number='{owned_number}'"
        )
        is False
    )
    assert (
        await scalar(f"SELECT status FROM orders WHERE order_number='{no_reservation_number}'")
        == "submitted"
    )
    assert (
        await scalar(
            f"SELECT inventory_reservation_active FROM orders WHERE order_number='{no_reservation_number}'"
        )
        is False
    )
    assert await scalar("SELECT reserved_stock FROM products WHERE sku='INT-TEA'") == 0
    assert (
        await scalar(
            f"SELECT count(*) FROM order_status_history WHERE order_id=(SELECT id FROM orders WHERE order_number='{owned_number}') AND to_status='cancelled'"
        )
        == 1
    )
    assert (
        await scalar(
            f"SELECT count(*) FROM audit_events WHERE target_id='{owned_number}' AND event_type='order_status_changed'"
        )
        == 1
    )
    assert (
        await scalar(
            f"SELECT count(*) FROM notifications WHERE entity_id='{owned_number}' AND type='order_status'"
        )
        == 1
    )
    assert (
        await scalar(
            f"SELECT count(*) FROM email_outbox WHERE entity_id='{owned_number}' AND template='order-status-update'"
        )
        == 1
    )


@pytest.mark.parametrize(
    ("fulfilled_quantity", "expected_stock", "expected_fulfilled"),
    [(None, 6, 4), (0, 10, 0), (3, 7, 3)],
)
@pytest.mark.usefixtures("ledger_buyer_session")
async def test_dispatch_persists_actual_quantity_and_clears_full_reservation(
    api_client, fulfilled_quantity, expected_stock, expected_fulfilled
):
    created = await submit(
        api_client,
        quantity=4,
        key=f"dispatch-{fulfilled_quantity}",
    )
    assert created.status_code == 200
    order_id = await scalar("SELECT id FROM orders")
    item_id = await scalar("SELECT id FROM order_items WHERE order_id=(SELECT id FROM orders)")

    approved = await api_client.post(f"/api/admin/orders/{order_id}/approve", headers=ADMIN_HEADERS)
    assert approved.status_code == 200
    processing = await api_client.patch(
        f"/api/admin/orders/{order_id}/status",
        headers=ADMIN_HEADERS,
        json={"status": "processing"},
    )
    assert processing.status_code == 200
    if fulfilled_quantity is not None:
        fulfillment = await api_client.put(
            f"/api/admin/orders/{order_id}/items",
            headers=ADMIN_HEADERS,
            json={
                "items": [
                    {
                        "item_id": item_id,
                        "fulfilled_quantity": fulfilled_quantity,
                    }
                ]
            },
        )
        assert fulfillment.status_code == 200

    dispatched = await api_client.patch(
        f"/api/admin/orders/{order_id}/status",
        headers=ADMIN_HEADERS,
        json={"status": "dispatched"},
    )
    assert dispatched.status_code == 200
    assert await scalar("SELECT stock FROM products WHERE sku='INT-TEA'") == expected_stock
    assert await scalar("SELECT reserved_stock FROM products WHERE sku='INT-TEA'") == 0
    assert (
        await scalar(
            "SELECT fulfilled_quantity FROM order_items WHERE id=(SELECT id FROM order_items LIMIT 1)"
        )
        == expected_fulfilled
    )
    assert (
        await scalar("SELECT count(*) FROM order_status_history WHERE to_status='dispatched'") == 1
    )


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_fulfillment_update_serializes_with_dispatch(api_client):
    created = await submit(api_client, quantity=4, key="fulfillment-dispatch-race")
    assert created.status_code == 200
    order_id = await scalar("SELECT id FROM orders")
    item_id = await scalar("SELECT id FROM order_items WHERE order_id=(SELECT id FROM orders)")

    approved = await api_client.post(f"/api/admin/orders/{order_id}/approve", headers=ADMIN_HEADERS)
    assert approved.status_code == 200
    processing = await api_client.patch(
        f"/api/admin/orders/{order_id}/status",
        headers=ADMIN_HEADERS,
        json={"status": "processing"},
    )
    assert processing.status_code == 200

    fulfillment, dispatched = await asyncio.gather(
        api_client.put(
            f"/api/admin/orders/{order_id}/items",
            headers=ADMIN_HEADERS,
            json={"items": [{"item_id": item_id, "fulfilled_quantity": 2}]},
        ),
        api_client.patch(
            f"/api/admin/orders/{order_id}/status",
            headers=ADMIN_HEADERS,
            json={"status": "dispatched"},
        ),
    )

    assert dispatched.status_code == 200
    assert fulfillment.status_code in {200, 422}
    final_quantity = await scalar(f"SELECT fulfilled_quantity FROM order_items WHERE id={item_id}")
    final_stock = await scalar("SELECT stock FROM products WHERE sku='INT-TEA'")
    assert (fulfillment.status_code, final_quantity, final_stock) in {
        (200, 2, 8),
        (422, 4, 6),
    }
    assert (
        await scalar("SELECT status FROM orders WHERE id=(SELECT id FROM orders)") == "dispatched"
    )
    assert await scalar("SELECT reserved_stock FROM products WHERE sku='INT-TEA'") == 0


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_approved_order_alteration_conflicts_without_commercial_or_invoice_changes(
    api_client,
):
    created = await submit(api_client, quantity=4, key="approved-commercial-freeze")
    assert created.status_code == 200
    order_id = await scalar("SELECT id FROM orders")
    item_id = await scalar("SELECT id FROM order_items WHERE order_id=(SELECT id FROM orders)")
    approved = await api_client.post(f"/api/admin/orders/{order_id}/approve", headers=ADMIN_HEADERS)
    assert approved.status_code == 200

    before = (
        await scalar(f"SELECT total_amount FROM orders WHERE id={order_id}"),
        await scalar(f"SELECT quantity FROM order_items WHERE id={item_id}"),
        await scalar("SELECT reserved_stock FROM products WHERE sku='INT-TEA'"),
        await scalar(f"SELECT invoice_version FROM orders WHERE id={order_id}"),
        await scalar(f"SELECT invoice_asset_id FROM orders WHERE id={order_id}"),
        await scalar(f"SELECT invoice_revoked_at FROM orders WHERE id={order_id}"),
    )
    response = await api_client.post(
        f"/api/admin/orders/{order_id}/alter",
        headers=ADMIN_HEADERS,
        json={
            "items": [{"item_id": item_id, "quantity": 2}],
            "reason_code": "out_of_stock",
        },
    )

    assert response.status_code == 409
    assert response.json()["code"] == "ORDER_ITEMS_FROZEN_AFTER_APPROVAL"
    after = (
        await scalar(f"SELECT total_amount FROM orders WHERE id={order_id}"),
        await scalar(f"SELECT quantity FROM order_items WHERE id={item_id}"),
        await scalar("SELECT reserved_stock FROM products WHERE sku='INT-TEA'"),
        await scalar(f"SELECT invoice_version FROM orders WHERE id={order_id}"),
        await scalar(f"SELECT invoice_asset_id FROM orders WHERE id={order_id}"),
        await scalar(f"SELECT invoice_revoked_at FROM orders WHERE id={order_id}"),
    )
    assert after == before


async def test_bulk_import_rejects_duplicate_skus_without_writes(api_client):
    row = {
        "sku": "DUPLICATE-SKU",
        "name": "තේ பொதி",
        "category": "Beverages",
        "pack": "case",
        "price": "100.00",
        "stock": 5,
        "minimum_order": 1,
        "order_increment": 1,
        "featured_rank": 10,
        "active": True,
    }
    response = await api_client.post(
        "/api/admin/products/bulk-upsert",
        headers=ADMIN_HEADERS,
        json={"products": [row, {**row, "name": "Duplicate"}]},
    )

    assert response.status_code == 422
    assert await scalar("SELECT count(*) FROM products WHERE sku='DUPLICATE-SKU'") == 0


@pytest.mark.usefixtures("ledger_virtual_locations", "legacy_buyer_session")
async def test_sinhala_and_tamil_profile_round_trip(api_client):
    response = await api_client.patch(
        "/api/users/me/profile",
        headers=BUYER_HEADERS,
        json={
            "business_name": "සිංහල වෙළඳසැල",
            "contact_name": "தமிழ் வணிகர்",
            "language_preference": "ta",
        },
    )
    assert response.status_code == 200
    assert response.json()["business_name"] == "සිංහල වෙළඳසැල"
    assert response.json()["contact_name"] == "தமிழ் வணிகர்"
    assert response.json()["language_preference"] == "ta"

    catalog_name = "සිංහල තේ — தமிழ் தேநீர்"
    async with async_session.begin() as session:
        await session.execute(
            text(
                "INSERT INTO product_categories (name,sort_order,active) "
                "VALUES ('දේශීය / உள்ளூர்', 2, true)"
            )
        )
    created = await api_client.post(
        "/api/admin/products/bulk-upsert",
        headers=ADMIN_HEADERS,
        json={
            "products": [
                {
                    "sku": "UNICODE-TEA",
                    "name": catalog_name,
                    "category": "දේශීය / உள்ளூர்",
                    "pack": "පෙට්ටි 12 / 12 பெட்டிகள்",
                    "price": "250.00",
                    "stock": 5,
                    "minimum_order": 1,
                    "order_increment": 1,
                    "featured_rank": 5,
                    "active": True,
                }
            ]
        },
    )
    assert created.status_code == 200
    unicode_product_id = await scalar("SELECT id FROM products WHERE sku='UNICODE-TEA'")
    catalog = await api_client.get(f"/api/catalog/{unicode_product_id}", headers=BUYER_HEADERS)
    assert catalog.status_code == 200
    assert catalog.json()["name"] == catalog_name
    assert catalog.json()["category"] == "දේශීය / உள்ளூர்"


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_catalog_v2_returns_sku_and_ordered_preferred_images(api_client):
    response = await api_client.get("/api/catalog/v2?search=tea", headers=BUYER_HEADERS)

    assert response.status_code == 200
    product = response.json()["products"][0]
    assert product["sku"] == "INT-TEA"
    assert product["image"] == "https://cdn.example.test/int-tea-approved.webp"
    assert product["images"] == [
        "https://cdn.example.test/int-tea-approved.webp",
        "https://cdn.example.test/int-tea-back.jpg",
    ]


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_legacy_active_product_under_inactive_category_is_hidden(api_client):
    async with async_session.begin() as session:
        await session.execute(
            text("UPDATE product_categories SET active=false WHERE name='GENERAL HOUSEHOLDS'")
        )

    response = await api_client.get("/api/catalog", headers=BUYER_HEADERS)
    assert response.status_code == 200
    assert response.json()["items"] == []
    assert response.json()["totalCount"] == 0


async def test_category_deactivation_races_product_creation_without_orphaning(api_client):
    async with async_session.begin() as session:
        category_id = await session.scalar(
            text(
                "INSERT INTO product_categories (name,sort_order,active) "
                "VALUES ('Race Category',10,true) RETURNING id"
            )
        )

    deactivate, create = await asyncio.gather(
        api_client.patch(
            f"/api/admin/categories/{category_id}",
            headers=ADMIN_HEADERS,
            json={"active": False},
        ),
        api_client.post(
            "/api/admin/products",
            headers=ADMIN_HEADERS,
            json={
                "sku": "RACE-PRODUCT",
                "name": "Race product",
                "category": "Race Category",
                "price": "100.00",
                "stock": 1,
            },
        ),
    )
    responses = [deactivate, create]
    assert sum(200 <= response.status_code < 300 for response in responses) == 1
    assert next(
        response for response in responses if not 200 <= response.status_code < 300
    ).status_code in {
        409,
        422,
    }
    assert (
        await scalar(
            """
        SELECT count(*)
        FROM products p
        JOIN product_categories c ON c.name=p.category
        WHERE p.active=true AND c.active=false AND c.name='Race Category'
        """
        )
        == 0
    )


async def test_catalog_search_uses_the_deployed_gin_expression_index():
    # Isolate the indexed full-text predicate when proving index eligibility.
    # The production search condition also includes substring fallback branches;
    # PostgreSQL can legitimately choose a sequential plan for that OR on the
    # fixture's single row even when the GIN expression is valid.
    statement = """
        EXPLAIN SELECT id FROM products
        WHERE to_tsvector(
            'simple',
            coalesce(name, '') || ' ' ||
            coalesce(sku, '') || ' ' ||
            coalesce(category, '') || ' ' ||
            coalesce(badge, '') || ' ' ||
            coalesce(localized::text, '')
        ) @@ to_tsquery('simple', 'tea:*')
    """

    async with async_session() as session:
        await session.execute(text("SET LOCAL enable_seqscan = off"))
        plan_rows = (await session.execute(text(statement))).scalars().all()

    plan = "\n".join(str(row) for row in plan_rows)
    assert "ix_products_catalog_search_fts" in plan


@pytest.mark.parametrize("token", ["suspended-token", "disabled-token"])
async def test_inactive_buyers_are_rejected_with_valid_identity(api_client, token):
    response = await api_client.get("/api/portal", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 403


@pytest.mark.usefixtures("ledger_buyer_session")
@pytest.mark.parametrize("save", [False, True])
async def test_first_checkout_snapshot_replay_and_explicit_consent(api_client, save):
    async with async_session.begin() as db:
        await db.execute(
            text(
                "UPDATE portal_users SET contact_name=NULL,business_name=NULL,street_address=NULL,province=NULL,city=NULL,district=NULL WHERE auth_user_id='integration-buyer'"
            )
        )
    body = {"items": [{"product_id": await product_id(), "quantity": 2}]}
    headers = {**BUYER_HEADERS, "Idempotency-Key": "buyer-order-delivery-test"}

    async def send(payload):
        return await api_client.post("/api/v1/orders", headers=headers, json=payload)

    assert (await send(body)).status_code == 422
    details = {
        "recipient_name": "Recipient",
        "business_name": "Delivery Shop",
        "business_type": "Retail",
        "street_address": "10 Test Road",
        "province": "Western",
        "district": "Colombo",
        "city": "Fort",
        "save_for_future": save,
    }
    for field, value in [
        ("district", "Kandy"),
        ("city", "No such town"),
        ("street_address", "  "),
        ("recipient_name", ""),
    ]:
        rejected = await send({**body, "delivery": {**details, field: value}})
        assert rejected.status_code == 422 and "delivery." + field in rejected.text, rejected.text
    assert await scalar("SELECT COUNT(*) FROM orders") == 0
    body["delivery"] = details
    first, second = await asyncio.gather(send(body), send(body))
    assert first.status_code == 200, first.text
    assert first.json() == second.json()
    assert await scalar("SELECT COUNT(*) FROM orders") == 1
    assert await scalar("SELECT reserved_stock FROM products WHERE sku='INT-TEA'") == 2
    assert await scalar("SELECT business_name FROM orders") == "Delivery Shop"
    assert await scalar("SELECT business_type_snapshot FROM orders") == "Retail"
    assert await scalar(
        "SELECT business_name FROM portal_users WHERE auth_user_id='integration-buyer'"
    ) == ("Delivery Shop" if save else None)
    assert (
        await send({**body, "delivery": {**details, "business_type": "Other"}})
    ).status_code == 409
    assert await scalar(
        "SELECT street_address FROM portal_users WHERE auth_user_id='integration-buyer'"
    ) == ("10 Test Road" if save else None)
    assert await scalar(
        "SELECT contact_name FROM portal_users WHERE auth_user_id='integration-buyer'"
    ) == ("Recipient" if save else None)
    assert (
        await send({**body, "delivery": {**details, "save_for_future": not save}})
    ).status_code == 409
    async with async_session.begin() as db:
        await db.execute(
            text(
                "UPDATE portal_users SET contact_name='Later',street_address='Later' WHERE auth_user_id='integration-buyer'"
            )
        )
        await db.execute(
            text("UPDATE auth_users SET phone_number_verified=false WHERE id='integration-buyer'")
        )
    assert (await send(body)).json() == first.json()
    assert await scalar("SELECT contact_name FROM orders") == "Recipient"
    assert await scalar("SELECT phone FROM orders") == "+94770000001"
    assert (
        await scalar("SELECT delivery_address FROM orders")
        == "10 Test Road, Fort, Colombo, Western"
    )
    headers["Idempotency-Key"] = "buyer-order-delivery-new"
    rejected = await send(body)
    assert rejected.status_code == 422 and "delivery.phone" in rejected.text
    assert await scalar("SELECT COUNT(*) FROM orders") == 1
    assert (
        await scalar("SELECT contact_name FROM portal_users WHERE auth_user_id='integration-buyer'")
        == "Later"
    )


async def test_optional_name_migration_preserves_legacy_rows_and_staff_invariant():
    import importlib

    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    migration = importlib.import_module("app.migrations.versions.080_buyer_optional_names")
    assert migration.down_revision == "079_whatsapp_completion"
    assert migration.migration_safety["previous_release_compatible"] is False

    def upgrade(connection):
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()

    async with async_session() as db:
        # Temporary table shadows the production-shaped table only on this connection.
        await db.execute(
            text("""CREATE TEMP TABLE portal_users (
            role text NOT NULL, business_name varchar(160) NOT NULL,
            contact_name varchar(120) NOT NULL) ON COMMIT DROP""")
        )
        await db.execute(
            text(
                "INSERT INTO portal_users VALUES ('buyer','Shop','Recipient'),('admin','Office','Staff')"
            )
        )
        await (await db.connection()).run_sync(upgrade)
        assert (await db.execute(text("SELECT * FROM portal_users ORDER BY role"))).all() == [
            ("admin", "Office", "Staff"),
            ("buyer", "Shop", "Recipient"),
        ]
        await db.execute(text("INSERT INTO portal_users(role) VALUES ('buyer')"))
        for role in ("admin", "catalog_staff", "super_admin"):
            for missing in ("business_name", "contact_name"):
                with pytest.raises(IntegrityError) as error:
                    async with db.begin_nested():
                        await db.execute(
                            text(
                                f"INSERT INTO portal_users(role, {missing}) VALUES (:role, 'Staff')"
                            ),
                            {"role": role},
                        )
                assert "staff_names_required" in str(error.value)

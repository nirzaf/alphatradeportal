"""T012: real bearer HTTP checkout with exact, atomic location reservations."""

import asyncio
from uuid import uuid4

import pytest
from app.modules.inventory.bootstrap import initialize_product_inventory, read_opening_products
from app.modules.inventory.ledger_schemas import BalanceDelta, InventorySource
from app.modules.inventory.ledger_service import post_inventory_command
from app.platform.database.database import async_session, engine
from sqlalchemy import text

from .test_access_control import assign_role, install_real_verifier
from .test_internal_inventory_ledger import post_receipt, posting_identity
from .test_internal_locations import chain, location

pytestmark = pytest.mark.integration


@pytest.fixture
async def buyer_headers(ledger_virtual_locations, monkeypatch):
    token = install_real_verifier(monkeypatch)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified,phone_number,phone_number_verified) VALUES ('integration-buyer','Buyer','buyer@example.com',true,'+94770000001',true)"
            )
        )
        await db.execute(
            text(
                "UPDATE portal_users SET phone='+94770000001',street_address='Test Road',city='Fort',district='Colombo',province='Western' WHERE auth_user_id='integration-buyer'"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('integration-buyer-session','integration-buyer','synthetic-buyer-session',NOW()+INTERVAL '1 day',NOW())"
            )
        )
    return {
        "Authorization": "Bearer " + token("integration-buyer", "integration-buyer-session")
    }, token


@pytest.fixture
async def ready_checkout(request, buyer_headers):
    stock = getattr(request, "param", 10)
    async with engine.begin() as db:
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        await db.execute(
            text("UPDATE products SET stock=:stock WHERE id=:id"), {"id": product, "stock": stock}
        )
    async with async_session() as db, db.begin():
        expected = (await read_opening_products(db, product_id=product))[0]
        await initialize_product_inventory(db, expected)
    return product, buyer_headers[0]


async def submit(api_client, headers, product, *, quantity=2, key="checkout", items=None):
    return await api_client.post(
        "/api/v1/orders",
        headers={**headers, "Idempotency-Key": key},
        json={"items": items or [{"product_id": product, "quantity": quantity}]},
    )


async def facts():
    async with engine.connect() as db:
        return {
            key: await db.scalar(text(sql))
            for key, sql in {
                "orders": "SELECT count(*) FROM orders",
                "lines": "SELECT count(*) FROM order_items",
                "replays": "SELECT count(*) FROM idempotency_keys",
                "reservations": "SELECT count(*) FROM inventory_commands WHERE kind='reserve'",
                "reserve_movements": "SELECT count(*) FROM stock_movements m JOIN inventory_commands c ON c.id=m.command_id WHERE c.kind='reserve'",
                "allocations": "SELECT count(*) FROM reservation_allocations",
                "reserved": "SELECT reserved_stock FROM products WHERE sku='INT-TEA'",
                "stock": "SELECT stock FROM products WHERE sku='INT-TEA'",
                "notifications": "SELECT count(*) FROM notifications",
                "email": "SELECT count(*) FROM email_outbox",
                "sms": "SELECT count(*) FROM sms_outbox",
                "audit": "SELECT count(*) FROM audit_events",
            }.items()
        }


async def test_concurrent_checkout_last_units_only_one_succeeds(
    api_client, ready_checkout, buyer_headers
):
    product, first_headers = ready_checkout
    token = buyer_headers[1]
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status) VALUES ('Second','Second','second@example.test','second-buyer','buyer','active')"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified,phone_number,phone_number_verified) VALUES ('second-buyer','Second','second@example.test',true,'+94770000002',true)"
            )
        )
        await db.execute(
            text(
                "UPDATE portal_users SET phone='+94770000002',street_address='Test Road',city='Fort',district='Colombo',province='Western' WHERE auth_user_id='second-buyer'"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('second-session','second-buyer','synthetic-second',NOW()+INTERVAL '1 day',NOW())"
            )
        )
    second_headers = {"Authorization": "Bearer " + token("second-buyer", "second-session")}
    responses = await asyncio.wait_for(
        asyncio.gather(
            submit(api_client, first_headers, product, quantity=6, key="last-a"),
            submit(api_client, second_headers, product, quantity=6, key="last-b"),
        ),
        timeout=12,
    )
    # Preserve this repository's established 200 order-creation contract.
    assert sorted(response.status_code for response in responses) == [200, 409]
    result = await facts()
    assert (
        result["orders"],
        result["reserved"],
        result["reservations"],
        result["reserve_movements"],
    ) == (1, 6, 1, 1)


@pytest.mark.parametrize("ready_checkout", [12], indirect=True)
async def test_duplicate_lines_allocate_aggregate_once(api_client, ready_checkout):
    product, headers = ready_checkout
    response = await submit(
        api_client,
        headers,
        product,
        items=[{"product_id": product, "quantity": 6}, {"product_id": product, "quantity": 6}],
    )
    assert response.status_code == 200, response.text
    result = await facts()
    assert (
        result["lines"],
        result["allocations"],
        result["reserved"],
        result["reservations"],
        result["reserve_movements"],
    ) == (2, 2, 12, 1, 1)
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT inventory_effect_version FROM orders")) == 1
        assert (
            await db.execute(
                text("SELECT quantity FROM reservation_allocations ORDER BY order_item_id")
            )
        ).scalars().all() == [6, 6]


async def test_order_replay_has_one_reservation_command(api_client, ready_checkout):
    product, headers = ready_checkout
    one, two = await asyncio.wait_for(
        asyncio.gather(
            submit(api_client, headers, product, key="same"),
            submit(api_client, headers, product, key="same"),
        ),
        timeout=12,
    )
    assert one.status_code == two.status_code == 200
    assert one.json() == two.json()
    before = await facts()
    async with engine.begin() as db:
        await db.execute(text("UPDATE products SET price=999 WHERE id=:id"), {"id": product})
    replay = await submit(api_client, headers, product, key="same")
    assert replay.status_code == 200 and replay.json() == one.json()
    assert await facts() == before
    assert before["reservations"] == before["reserve_movements"] == 1


@pytest.mark.parametrize("failure", ["audit", "commit"])
async def test_failed_order_commit_has_no_reservation_or_ledger(
    api_client, ready_checkout, monkeypatch, failure
):
    product, headers = ready_checkout
    before = await facts()
    if failure == "audit":
        from app.modules.inventory import ledger_service

        async def fail_audit(*args, **kwargs):
            raise RuntimeError("Synthetic ledger audit failure")

        monkeypatch.setattr(ledger_service, "record_event", fail_audit)
    else:
        from sqlalchemy.ext.asyncio import AsyncSession

        original_commit = AsyncSession.commit

        async def fail_commit(db):
            if any(
                isinstance(key, tuple) and key[0] == "prepared_inventory_reservation"
                for key in db.info
            ):
                raise RuntimeError("Synthetic order commit failure")
            await original_commit(db)

        monkeypatch.setattr(AsyncSession, "commit", fail_commit)
    response = await submit(api_client, headers, product, key="failed-order")
    assert response.status_code == 500
    assert await facts() == before


async def test_tracking_disabled_order_has_no_allocation(api_client, buyer_headers):
    headers, _ = buyer_headers
    async with engine.begin() as db:
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
        await db.execute(text("UPDATE products SET stock=0 WHERE id=:id"), {"id": product})
    response = await submit(api_client, headers, product, quantity=50)
    assert response.status_code == 200, response.text
    result = await facts()
    assert (
        result["orders"],
        result["reservations"],
        result["allocations"],
        result["stock"],
        result["reserved"],
    ) == (1, 0, 0, 0, 0)
    async with engine.connect() as db:
        assert (
            await db.execute(
                text("SELECT inventory_reservation_active,inventory_effect_version FROM orders")
            )
        ).one() == (False, 0)


async def test_uninitialized_tracked_product_rejects_without_partial_order(
    api_client, buyer_headers
):
    headers, _ = buyer_headers
    async with engine.connect() as db:
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
    before = await facts()
    response = await submit(api_client, headers, product)
    assert response.status_code == 409 and response.json()["detail"] == "INVENTORY_NOT_INITIALIZED"
    assert await facts() == before


async def test_price_conflict_rolls_back_private_order_header(api_client, ready_checkout):
    product, headers = ready_checkout
    before = await facts()
    response = await submit(
        api_client,
        headers,
        product,
        items=[{"product_id": product, "quantity": 2, "expected_unit_price": "1.00"}],
    )
    assert response.status_code == 409 and response.json()["detail"] == "PRICE_CHANGED"
    assert await facts() == before


@pytest.mark.parametrize("quantity", [8, 10])
async def test_physical_bins_precede_virtual_and_quarantine_is_never_reserved(
    api_client, ready_checkout, quantity
):
    product, headers = ready_checkout
    await assign_role(["inventory.read", "inventory.adjust"])
    async with engine.begin() as db:
        _, _, floor, first = await chain(db)
        second = await location(db, "bin", floor, "SECOND")
        virtual = await db.scalar(
            text("SELECT id FROM inventory_locations WHERE kind='bin' AND is_system_unallocated")
        )
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    async with async_session() as db, db.begin():
        posting_identity(db)
        await post_inventory_command(
            db,
            operation_id=uuid4(),
            actor_id=actor,
            kind="transfer",
            request_hash="a" * 64,
            source=InventorySource(type="manual"),
            reason_code="known_test_layout",
            reason=None,
            deltas=[
                BalanceDelta(
                    product_id=product, location_id=virtual, on_hand=-9, expected_version=1
                ),
                BalanceDelta(product_id=product, location_id=first, on_hand=6, expected_version=0),
                BalanceDelta(product_id=product, location_id=second, on_hand=3, expected_version=0),
            ],
            allocation_changes=[],
            order_id=None,
            request_id=None,
        )
        await post_inventory_command(
            db,
            operation_id=uuid4(),
            actor_id=actor,
            kind="receipt",
            request_hash="b" * 64,
            source=InventorySource(type="manual"),
            reason_code="quarantine",
            reason=None,
            deltas=[
                BalanceDelta(
                    product_id=product,
                    location_id=first,
                    on_hand=2,
                    non_sellable=2,
                    expected_version=1,
                )
            ],
            allocation_changes=[],
            order_id=None,
            request_id=None,
        )
    response = await submit(api_client, headers, product, quantity=quantity)
    assert response.status_code == 200, response.text
    async with engine.connect() as db:
        allocations = dict(
            (
                await db.execute(text("SELECT location_id,quantity FROM reservation_allocations"))
            ).all()
        )
        assert allocations == (
            {first: 6, second: 2} if quantity == 8 else {first: 6, second: 3, virtual: 1}
        )
        assert (
            await db.execute(
                text("SELECT stock,reserved_stock,non_sellable_stock FROM products WHERE id=:id"),
                {"id": product},
            )
        ).one() == (12, quantity, 2)


async def test_new_bin_receipt_between_preparation_and_product_lock_requires_clean_retry(
    api_client, ready_checkout, monkeypatch
):
    product, headers = ready_checkout
    from app.modules.orders import router

    original_validate = router.lock_and_validate_products_for_order
    await assign_role(["inventory.read", "inventory.adjust"])
    async with engine.begin() as db:
        _, _, _, new_bin = await chain(db)
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    injected = False

    async def concurrent_receipt(db, *args, **kwargs):
        nonlocal injected
        if not injected:
            injected = True
            async with async_session() as other, other.begin():
                posting_identity(other)
                await post_receipt(other, actor, product, new_bin, amount=1, version=0)
        return await original_validate(db, *args, **kwargs)

    monkeypatch.setattr(router, "lock_and_validate_products_for_order", concurrent_receipt)
    response = await asyncio.wait_for(submit(api_client, headers, product, quantity=1), timeout=12)
    assert response.status_code == 409 and response.json()["detail"] == "VERSION_CONFLICT"
    result = await facts()
    assert (result["orders"], result["replays"], result["reserved"], result["reservations"]) == (
        0,
        0,
        0,
        0,
    )
    assert result["stock"] == 11
    retry = await submit(api_client, headers, product, quantity=1)
    assert retry.status_code == 200, retry.text
    assert (await facts())["reserved"] == 1


@pytest.mark.parametrize("entry", ["adapter", "primitive"])
async def test_reserve_cannot_create_allocations_for_an_order_without_ownership(
    ready_checkout, entry
):
    from app.modules.inventory.ledger_schemas import AllocationChange
    from app.modules.inventory.reservations import ReservationDemand, reserve_order_inventory
    from fastapi import HTTPException

    from .test_internal_inventory_ledger import order_line

    product, _ = ready_checkout
    async with engine.begin() as db:
        order, line = await order_line(db, product, active=False)
        await db.execute(
            text("UPDATE orders SET inventory_effect_version=1 WHERE id=:id"), {"id": order}
        )
        await db.execute(
            text("UPDATE order_items SET price_unit='each',pieces_per_unit=1 WHERE id=:id"),
            {"id": line},
        )
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        where = await db.scalar(
            text("SELECT id FROM inventory_locations WHERE kind='bin' AND is_system_unallocated")
        )
    before = await facts()
    async with async_session() as db, db.begin():
        posting_identity(db, "integration-buyer", "buyer")
        with pytest.raises(HTTPException, match="INVENTORY_RESERVATION_NOT_OWNED"):
            if entry == "adapter":
                await reserve_order_inventory(
                    db,
                    order_id=order,
                    items=[
                        ReservationDemand(
                            order_item_id=line,
                            product_id=product,
                            quantity=3,
                            price_unit="each",
                            pieces_per_unit=1,
                            custom_unit_label=None,
                            inventory_unit_version=1,
                        )
                    ],
                    actor_id=actor,
                    request_id=None,
                )
            else:
                await post_inventory_command(
                    db,
                    operation_id=uuid4(),
                    actor_id=actor,
                    kind="reserve",
                    request_hash="a" * 64,
                    source=InventorySource(type="order_effect", id=order, version=1),
                    reason_code=None,
                    reason=None,
                    deltas=[BalanceDelta(product_id=product, location_id=where, reserved=3)],
                    allocation_changes=[
                        AllocationChange(
                            order_item_id=line,
                            product_id=product,
                            location_id=where,
                            quantity_delta=3,
                            inventory_unit_version=1,
                        )
                    ],
                    order_id=order,
                    request_id=None,
                )
    assert await facts() == before
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT inventory_effect_version FROM orders WHERE id=:id"), {"id": order}
            )
            == 1
        )


# T013: the same signed HTTP and migrated database fixtures now exercise every
# order-owned lifecycle effect, not isolated counter mutations.
@pytest.fixture
async def staff_headers(buyer_headers):
    import time

    token = buyer_headers[1]
    now = int(time.time())
    return {
        "admin": {
            "Authorization": "Bearer "
            + token(
                "integration-admin",
                "integration-admin-session",
                role="admin",
                mfa=True,
                access_version=1,
            )
        },
        "super": {
            "Authorization": "Bearer "
            + token(
                "integration-super",
                "integration-super-session",
                role="super_admin",
                mfa=True,
                super_admin_elevated=True,
                super_admin_elevated_at=now,
                super_admin_elevated_until=now + 3600,
            )
        },
    }


async def submitted_order(api_client, ready_checkout, *, quantity=10, key="lifecycle", items=None):
    product, headers = ready_checkout
    response = await submit(api_client, headers, product, quantity=quantity, key=key, items=items)
    assert response.status_code == 200, response.text
    async with engine.connect() as db:
        order = await db.scalar(
            text("SELECT id FROM orders WHERE order_number=:number"),
            {"number": response.json()["order_number"]},
        )
        lines = (
            (
                await db.execute(
                    text("SELECT id FROM order_items WHERE order_id=:id ORDER BY id"), {"id": order}
                )
            )
            .scalars()
            .all()
        )
    return order, response.json()["order_number"], lines


async def approve_processing(api_client, order, headers):
    approved = await api_client.post(f"/api/v1/admin/orders/{order}/approve", headers=headers)
    assert approved.status_code == 200, approved.text
    processing = await api_client.patch(
        f"/api/v1/admin/orders/{order}/status", headers=headers, json={"status": "processing"}
    )
    assert processing.status_code == 200, processing.text


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_dispatch_partial_releases_full_reservation(
    api_client, ready_checkout, staff_headers
):
    order, _, lines = await submitted_order(api_client, ready_checkout)
    headers = staff_headers["admin"]
    await approve_processing(api_client, order, headers)
    edited = await api_client.put(
        f"/api/v1/admin/orders/{order}/items",
        headers=headers,
        json={"items": [{"item_id": lines[0], "fulfilled_quantity": 8}]},
    )
    assert edited.status_code == 200, edited.text
    response = await api_client.patch(
        f"/api/v1/admin/orders/{order}/status", headers=headers, json={"status": "dispatched"}
    )
    assert response.status_code == 200, response.text
    async with engine.connect() as db:
        assert (
            await db.execute(text("SELECT stock,reserved_stock FROM products WHERE sku='INT-TEA'"))
        ).one() == (12, 0)
        assert await db.scalar(text("SELECT sum(picked) FROM inventory_balances")) == 0
        assert await db.scalar(text("SELECT count(*) FROM reservation_allocations")) == 0
        assert (
            await db.execute(
                text(
                    "SELECT inventory_effect_version,inventory_reservation_active FROM orders WHERE id=:id"
                ),
                {"id": order},
            )
        ).one() == (2, False)
        assert (
            await db.execute(
                text(
                    "SELECT m.delta_on_hand,m.delta_reserved,m.order_item_id_snapshot FROM stock_movements m JOIN inventory_commands c ON c.id=m.command_id WHERE c.kind='dispatch'"
                )
            )
        ).one() == (-8, -10, lines[0])


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
@pytest.mark.parametrize("explicit", [True, False])
async def test_explicit_zero_dispatch_deducts_zero(
    api_client, ready_checkout, staff_headers, explicit
):
    order, _, lines = await submitted_order(api_client, ready_checkout)
    headers = staff_headers["admin"]
    await approve_processing(api_client, order, headers)
    if explicit:
        result = await api_client.put(
            f"/api/v1/admin/orders/{order}/items",
            headers=headers,
            json={"items": [{"item_id": lines[0], "fulfilled_quantity": 0}]},
        )
        assert result.status_code == 200, result.text
    response = await api_client.patch(
        f"/api/v1/admin/orders/{order}/status", headers=headers, json={"status": "dispatched"}
    )
    assert response.status_code == 200, response.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT stock FROM products WHERE sku='INT-TEA'")) == (
            20 if explicit else 10
        )
        assert await db.scalar(text("SELECT reserved_stock FROM products WHERE sku='INT-TEA'")) == 0
        assert (
            await db.execute(
                text(
                    "SELECT fulfilled_quantity,fulfilled_quantity_explicit FROM order_items WHERE id=:id"
                ),
                {"id": lines[0]},
            )
        ).one() == (0 if explicit else 10, True)


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_cancel_after_tracking_disabled_releases_owned_allocations(
    api_client, ready_checkout
):
    order, number, _ = await submitted_order(api_client, ready_checkout)
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    response = await api_client.post(
        f"/api/v1/orders/{number}/cancel",
        headers=ready_checkout[1],
        json={"reason": "Buyer requested cancellation"},
    )
    assert response.status_code == 200, response.text
    result = await facts()
    assert (result["stock"], result["reserved"], result["allocations"]) == (20, 0, 0)
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT status,inventory_effect_version,inventory_reservation_active FROM orders WHERE id=:id"
                ),
                {"id": order},
            )
        ).one() == ("cancelled", 2, False)
        assert (
            await db.scalar(text("SELECT count(*) FROM inventory_commands WHERE kind='release'"))
            == 1
        )


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_reject_reapprove_reject_has_three_distinct_effects(
    api_client, ready_checkout, staff_headers
):
    order, number, _ = await submitted_order(api_client, ready_checkout)
    approved = await api_client.post(
        f"/api/v1/admin/orders/{order}/approve", headers=staff_headers["admin"]
    )
    assert approved.status_code == 200, approved.text
    for decision in ("rejected", "approved", "rejected"):
        response = await api_client.post(
            f"/api/v1/super-admin/orders/{order}/override-decision",
            headers=staff_headers["super"],
            json={
                "decision": decision,
                "reason": "Documented decision correction",
                "confirmation": number,
            },
        )
        assert response.status_code == 200, response.text
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT kind,source_version FROM inventory_commands WHERE source_type='order_effect' ORDER BY source_version"
                )
            )
        ).all() == [("reserve", 1), ("release", 2), ("reserve", 3), ("release", 4)]
        assert (
            await db.execute(text("SELECT stock,reserved_stock FROM products WHERE sku='INT-TEA'"))
        ).one() == (20, 0)
        assert (
            await db.scalar(
                text("SELECT inventory_effect_version FROM orders WHERE id=:id"), {"id": order}
            )
            == 4
        )


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
@pytest.mark.parametrize("failure", ["ledger_audit", "lifecycle_after_invoice"])
async def test_ledger_exception_rolls_back_order_status_and_invoice_effects(
    api_client, ready_checkout, staff_headers, monkeypatch, failure
):
    order, _, _ = await submitted_order(api_client, ready_checkout)
    response = await api_client.post(
        f"/api/v1/admin/orders/{order}/approve", headers=staff_headers["admin"]
    )
    assert response.status_code == 200, response.text
    async with engine.connect() as db:
        before = (
            await db.execute(
                text(
                    "SELECT status,inventory_effect_version,inventory_reservation_active,invoice_url,invoice_version,invoice_revoked_at,invoice_asset_id FROM orders WHERE id=:id"
                ),
                {"id": order},
            )
        ).one()
    before_facts = await facts()
    if failure == "ledger_audit":
        from app.modules.inventory import ledger_service

        async def fail(*args, **kwargs):
            raise RuntimeError("Synthetic ledger audit failure")

        monkeypatch.setattr(ledger_service, "record_event", fail)
    else:
        from app.modules.orders import lifecycle

        original = lifecycle.record_audit_event

        async def fail(*args, **kwargs):
            if kwargs["event_type"] == "order_status_changed":
                raise RuntimeError("Synthetic post-invoice lifecycle failure")
            await original(*args, **kwargs)

        monkeypatch.setattr(lifecycle, "record_audit_event", fail)
    response = await api_client.patch(
        f"/api/v1/admin/orders/{order}/status",
        headers=staff_headers["admin"],
        json={"status": "cancelled", "reason": "Documented cancellation"},
    )
    assert response.status_code == 500
    assert await facts() == before_facts
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT status,inventory_effect_version,inventory_reservation_active,invoice_url,invoice_version,invoice_revoked_at,invoice_asset_id FROM orders WHERE id=:id"
                ),
                {"id": order},
            )
        ).one() == before


async def test_same_state_transition_has_no_new_effect_or_history(
    api_client, ready_checkout, staff_headers
):
    order, _, _ = await submitted_order(api_client, ready_checkout, quantity=2)
    one = await api_client.post(
        f"/api/v1/admin/orders/{order}/approve", headers=staff_headers["admin"]
    )
    assert one.status_code == 200, one.text
    before = await facts()
    async with engine.connect() as db:
        history = await db.scalar(text("SELECT count(*) FROM order_status_history"))
    two = await api_client.post(
        f"/api/v1/admin/orders/{order}/approve", headers=staff_headers["admin"]
    )
    assert two.status_code == 200, two.text
    assert await facts() == before
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM order_status_history")) == history
        assert (
            await db.scalar(
                text("SELECT inventory_effect_version FROM orders WHERE id=:id"), {"id": order}
            )
            == 1
        )


async def test_alteration_releases_before_line_deletion_and_does_not_double_release(
    api_client, ready_checkout, staff_headers
):
    order, _, lines = await submitted_order(api_client, ready_checkout)
    headers = staff_headers["admin"]
    for quantity in (6, 0):
        response = await api_client.post(
            f"/api/v1/admin/orders/{order}/alter",
            headers=headers,
            json={
                "items": [{"item_id": lines[0], "quantity": quantity}],
                "reason_code": "buyer_request",
            },
        )
        assert response.status_code == 200, response.text
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM order_items WHERE order_id=:id"), {"id": order}
            )
            == 0
        )
        assert await db.scalar(text("SELECT count(*) FROM reservation_allocations")) == 0
        assert await db.scalar(text("SELECT reserved_stock FROM products WHERE sku='INT-TEA'")) == 0
        assert (
            await db.execute(
                text(
                    "SELECT m.delta_reserved,m.order_item_id_snapshot,c.source_version FROM stock_movements m JOIN inventory_commands c ON c.id=m.command_id WHERE c.kind='release' ORDER BY c.source_version,m.entry_no"
                )
            )
        ).all() == [(-4, lines[0], 2), (-6, lines[0], 3)]
        assert (
            await db.execute(
                text("SELECT status,inventory_effect_version FROM orders WHERE id=:id"),
                {"id": order},
            )
        ).one() == ("rejected", 3)


async def test_multi_line_removal_retains_each_deleted_line_movement_snapshot(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    order, _, lines = await submitted_order(
        api_client,
        ready_checkout,
        items=[{"product_id": product, "quantity": 2}, {"product_id": product, "quantity": 3}],
    )
    response = await api_client.post(
        f"/api/v1/admin/orders/{order}/alter",
        headers=staff_headers["admin"],
        json={
            "items": [{"item_id": line, "quantity": 0} for line in lines],
            "reason_code": "buyer_request",
        },
    )
    assert response.status_code == 200, response.text
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT m.order_item_id_snapshot,m.delta_reserved FROM stock_movements m JOIN inventory_commands c ON c.id=m.command_id WHERE c.kind='release' ORDER BY m.entry_no"
                )
            )
        ).all() == [(lines[0], -2), (lines[1], -3)]
        assert (
            await db.scalar(text("SELECT count(*) FROM inventory_commands WHERE kind='release'"))
            == 1
        )
        assert await db.scalar(text("SELECT count(*) FROM order_items")) == 0


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_partial_dispatch_consumes_all_picked_segments_before_unpicked(
    api_client, ready_checkout, staff_headers
):
    from app.modules.inventory.ledger_schemas import AllocationChange
    from app.modules.inventory.ledger_service import lock_inventory_operation
    from app.modules.inventory.public import fence_order_inventory_effects

    order, _, lines = await submitted_order(api_client, ready_checkout)
    await approve_processing(api_client, order, staff_headers["admin"])
    product, _ = ready_checkout
    async with engine.begin() as db:
        _, _, floor, first = await chain(db)
        second = await location(db, "bin", floor, "SECOND-PICK")
        virtual = await db.scalar(
            text("SELECT id FROM inventory_locations WHERE kind='bin' AND is_system_unallocated")
        )
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    # Explicit isolated picked-state fixture through the existing posting primitive;
    # the order-owned pick HTTP writer is T014, not claimed implemented here.
    async with async_session() as db, db.begin():
        posting_identity(db)
        await fence_order_inventory_effects(db, [order], actor_id=actor, action=None)
        operation = uuid4()
        await lock_inventory_operation(db, operation)
        await db.execute(text("SELECT id FROM orders WHERE id=:id FOR UPDATE"), {"id": order})
        await db.execute(
            text("UPDATE orders SET inventory_effect_version=2 WHERE id=:id"), {"id": order}
        )
        await post_inventory_command(
            db,
            operation_id=operation,
            actor_id=actor,
            kind="pick",
            request_hash="c" * 64,
            source=InventorySource(type="order_effect", id=order, version=2),
            reason_code="picked_test_fixture",
            reason=None,
            deltas=[
                BalanceDelta(product_id=product, location_id=virtual, on_hand=-10, reserved=-10),
                BalanceDelta(
                    product_id=product, location_id=first, on_hand=6, reserved=6, picked=1
                ),
                BalanceDelta(
                    product_id=product, location_id=second, on_hand=4, reserved=4, picked=4
                ),
            ],
            allocation_changes=[
                AllocationChange(
                    order_item_id=lines[0],
                    product_id=product,
                    location_id=virtual,
                    quantity_delta=-10,
                    inventory_unit_version=1,
                ),
                AllocationChange(
                    order_item_id=lines[0],
                    product_id=product,
                    location_id=first,
                    quantity_delta=6,
                    picked_delta=1,
                    inventory_unit_version=1,
                ),
                AllocationChange(
                    order_item_id=lines[0],
                    product_id=product,
                    location_id=second,
                    quantity_delta=4,
                    picked_delta=4,
                    inventory_unit_version=1,
                ),
            ],
            order_id=order,
            request_id=None,
        )
    changed = await api_client.put(
        f"/api/v1/admin/orders/{order}/items",
        headers=staff_headers["admin"],
        json={"items": [{"item_id": lines[0], "fulfilled_quantity": 3}]},
    )
    assert changed.status_code == 200, changed.text
    response = await api_client.patch(
        f"/api/v1/admin/orders/{order}/status",
        headers=staff_headers["admin"],
        json={"status": "dispatched"},
    )
    assert response.status_code == 200, response.text
    async with engine.connect() as db:
        assert dict(
            (
                await db.execute(
                    text("SELECT location_id,on_hand FROM inventory_balances WHERE product_id=:id"),
                    {"id": product},
                )
            ).all()
        ) == {virtual: 10, first: 5, second: 2}
        assert (
            await db.execute(
                text("SELECT stock,reserved_stock FROM products WHERE id=:id"), {"id": product}
            )
        ).one() == (17, 0)
        assert await db.scalar(text("SELECT sum(picked) FROM inventory_balances")) == 0
        assert await db.scalar(text("SELECT count(*) FROM reservation_allocations")) == 0


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_cancel_vs_dispatch_serializes_to_one_terminal_inventory_effect(
    api_client, ready_checkout, staff_headers
):
    order, number, _ = await submitted_order(api_client, ready_checkout)
    await approve_processing(api_client, order, staff_headers["admin"])
    responses = await asyncio.wait_for(
        asyncio.gather(
            api_client.post(
                f"/api/v1/orders/{number}/cancel",
                headers=ready_checkout[1],
                json={"reason": "Buyer changed delivery plan"},
            ),
            api_client.patch(
                f"/api/v1/admin/orders/{order}/status",
                headers=staff_headers["admin"],
                json={"status": "dispatched"},
            ),
        ),
        timeout=12,
    )
    assert sorted(response.status_code for response in responses) == [200, 409]
    async with engine.connect() as db:
        state = await db.scalar(text("SELECT status FROM orders WHERE id=:id"), {"id": order})
        assert state in {"cancelled", "dispatched"}
        assert (
            await db.execute(text("SELECT stock,reserved_stock FROM products WHERE sku='INT-TEA'"))
        ).one() == (20 if state == "cancelled" else 10, 0)
        assert (
            await db.scalar(
                text("SELECT count(*) FROM inventory_commands WHERE kind IN ('release','dispatch')")
            )
            == 1
        )
        assert (
            await db.scalar(
                text("SELECT inventory_effect_version FROM orders WHERE id=:id"), {"id": order}
            )
            == 2
        )
        assert await db.scalar(text("SELECT count(*) FROM reservation_allocations")) == 0


async def test_concurrent_dispatch_retry_has_one_effect_and_one_status_history(
    api_client, ready_checkout, staff_headers
):
    order, _, _ = await submitted_order(api_client, ready_checkout, quantity=2)
    await approve_processing(api_client, order, staff_headers["admin"])

    async def dispatch():
        return await api_client.patch(
            f"/api/v1/admin/orders/{order}/status",
            headers=staff_headers["admin"],
            json={"status": "dispatched"},
        )

    responses = await asyncio.wait_for(asyncio.gather(dispatch(), dispatch()), timeout=12)
    assert all(response.status_code == 200 for response in responses), [
        response.text for response in responses
    ]
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT count(*) FROM inventory_commands WHERE kind='dispatch'"))
            == 1
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM order_status_history WHERE to_status='dispatched'")
            )
            == 1
        )
        assert (
            await db.execute(text("SELECT stock,reserved_stock FROM products WHERE sku='INT-TEA'"))
        ).one() == (8, 0)


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_expiry_batch_prelocks_all_order_resources_and_ignores_disabled_runtime(
    api_client, ready_checkout
):
    from app.modules.orders.reservation_expiry import release_expired_reservations

    first, _, _ = await submitted_order(api_client, ready_checkout, quantity=3, key="expired-one")
    second, _, _ = await submitted_order(api_client, ready_checkout, quantity=4, key="expired-two")
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE orders SET created_at=NOW()-INTERVAL '8 days' WHERE id IN (:first,:second)"
            ),
            {"first": first, "second": second},
        )
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    async with async_session() as db:
        assert await release_expired_reservations(db, batch_size=20) == 2
        await db.commit()
        # Reuse the actual session after commit: transaction-scoped markers must
        # not make a later sweep believe previous fences are still held.
        assert await release_expired_reservations(db, batch_size=20) == 0
        await db.commit()
    async with engine.connect() as db:
        assert (
            await db.execute(text("SELECT stock,reserved_stock FROM products WHERE sku='INT-TEA'"))
        ).one() == (20, 0)
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM inventory_commands WHERE kind='release' AND actor_id IS NULL"
                )
            )
            == 2
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM order_status_history WHERE to_status='cancelled' AND actor_role='system' AND actor_id IS NULL"
                )
            )
            == 2
        )
        assert await db.scalar(text("SELECT count(*) FROM reservation_allocations")) == 0


async def test_expiry_skip_locked_order_is_retried_after_lock_owner_finishes(
    api_client, ready_checkout
):
    from app.modules.orders.reservation_expiry import release_expired_reservations

    order, _, _ = await submitted_order(api_client, ready_checkout, quantity=2)
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE orders SET created_at=NOW()-INTERVAL '8 days' WHERE id=:id"), {"id": order}
        )
    async with async_session() as blocker, blocker.begin():
        await blocker.execute(text("SELECT id FROM orders WHERE id=:id FOR UPDATE"), {"id": order})
        async with async_session() as db, db.begin():
            assert await asyncio.wait_for(release_expired_reservations(db), timeout=3) == 0
    async with async_session() as db, db.begin():
        assert await release_expired_reservations(db) == 1
    assert (await facts())["reserved"] == 0


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_shipment_auto_dispatch_preserves_explicit_zero_and_posts_once(
    api_client, ready_checkout, staff_headers
):
    order, _, lines = await submitted_order(api_client, ready_checkout)
    await approve_processing(api_client, order, staff_headers["admin"])
    changed = await api_client.put(
        f"/api/v1/admin/orders/{order}/items",
        headers=staff_headers["admin"],
        json={"items": [{"item_id": lines[0], "fulfilled_quantity": 0}]},
    )
    assert changed.status_code == 200, changed.text
    result = await api_client.post(
        f"/api/v1/admin/orders/{order}/shipment",
        headers=staff_headers["admin"],
        json={
            "carrier": " Synthetic carrier ",
            "tracking_reference": " TEST-SHIP-ONE ",
            "status": "dispatched",
        },
    )
    assert result.status_code == 200, result.text
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT status,carrier,tracking_reference,inventory_effect_version FROM orders WHERE id=:id"
                ),
                {"id": order},
            )
        ).one() == ("dispatched", "Synthetic carrier", "TEST-SHIP-ONE", 2)
        assert (
            await db.execute(text("SELECT stock,reserved_stock FROM products WHERE sku='INT-TEA'"))
        ).one() == (20, 0)
        assert (
            await db.scalar(text("SELECT count(*) FROM inventory_commands WHERE kind='dispatch'"))
            == 1
        )


async def test_alteration_invalid_later_line_changes_no_quantity_or_reservation(
    api_client, ready_checkout, staff_headers
):
    order, _, lines = await submitted_order(api_client, ready_checkout, quantity=5)
    before = await facts()
    response = await api_client.post(
        f"/api/v1/admin/orders/{order}/alter",
        headers=staff_headers["admin"],
        json={
            "items": [{"item_id": lines[0], "quantity": 2}, {"item_id": 999999, "quantity": 0}],
            "reason_code": "buyer_request",
        },
    )
    assert response.status_code == 422, response.text
    assert await facts() == before
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT quantity FROM order_items WHERE id=:id"), {"id": lines[0]})
            == 5
        )
        assert (
            await db.scalar(
                text("SELECT inventory_effect_version FROM orders WHERE id=:id"), {"id": order}
            )
            == 1
        )


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_expiry_cross_product_batch_cannot_deadlock_a_receipt_into_its_second_warehouse(
    api_client, ready_checkout, monkeypatch
):
    from app.modules.orders import reservation_expiry

    from .test_internal_inventory_ledger import new_product

    product, headers = ready_checkout
    first_order, _, _ = await submitted_order(
        api_client, ready_checkout, quantity=3, key="batch-first"
    )
    async with engine.begin() as db:
        other = await new_product(db, sku="EXPIRY-SECOND", stock=30)
        _, _, _, second_bin = await chain(db)
        virtual = await db.scalar(
            text("SELECT id FROM inventory_locations WHERE kind='bin' AND is_system_unallocated")
        )
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    async with async_session() as db, db.begin():
        await initialize_product_inventory(
            db, (await read_opening_products(db, product_id=other))[0]
        )
    async with async_session() as db, db.begin():
        posting_identity(db)
        await post_inventory_command(
            db,
            operation_id=uuid4(),
            actor_id=actor,
            kind="transfer",
            request_hash="d" * 64,
            source=InventorySource(type="manual"),
            reason_code="known_second_warehouse",
            reason=None,
            deltas=[
                BalanceDelta(
                    product_id=other, location_id=virtual, on_hand=-30, expected_version=1
                ),
                BalanceDelta(
                    product_id=other, location_id=second_bin, on_hand=30, expected_version=0
                ),
            ],
            allocation_changes=[],
            order_id=None,
            request_id=None,
        )
    response = await submit(api_client, headers, other, quantity=4, key="batch-second")
    assert response.status_code == 200, response.text
    async with engine.begin() as db:
        await db.execute(text("UPDATE orders SET created_at=NOW()-INTERVAL '8 days'"))
    first_finished = asyncio.Event()
    observed_wait = False
    original_transition = reservation_expiry.transition_order_lifecycle

    async def tracked_transition(db, **kwargs):
        nonlocal observed_wait
        result = await original_transition(db, **kwargs)
        if kwargs["order_id"] == first_order:
            first_finished.set()
            # Require an actual competing DB lock wait before processing the
            # second order, rather than relying on timing sleeps as proof.
            for _ in range(100):
                async with engine.connect() as probe:
                    observed_wait = bool(
                        await probe.scalar(
                            text(
                                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND application_name='t013-batch-receipt' AND wait_event_type='Lock')"
                            )
                        )
                    )
                if observed_wait:
                    break
                await asyncio.sleep(0.02)
            assert observed_wait
        return result

    monkeypatch.setattr(reservation_expiry, "transition_order_lifecycle", tracked_transition)

    async def expire():
        async with async_session() as db, db.begin():
            return await reservation_expiry.release_expired_reservations(db, batch_size=20)

    async def receive():
        await first_finished.wait()
        async with async_session() as db, db.begin():
            await db.execute(
                text("SELECT set_config('application_name','t013-batch-receipt',true)")
            )
            posting_identity(db)
            await post_receipt(db, actor, product, second_bin, amount=1, version=0)

    expired, _ = await asyncio.wait_for(asyncio.gather(expire(), receive()), timeout=12)
    assert expired == 2 and observed_wait
    async with engine.connect() as db:
        assert (
            await db.execute(
                text("SELECT stock,reserved_stock FROM products WHERE id=:id"), {"id": product}
            )
        ).one() == (21, 0)
        assert (
            await db.execute(
                text("SELECT stock,reserved_stock FROM products WHERE id=:id"), {"id": other}
            )
        ).one() == (30, 0)
        assert await db.scalar(text("SELECT count(*) FROM reservation_allocations")) == 0


async def test_dispatch_adapter_requires_the_lifecycle_fulfilment_decision(
    api_client, ready_checkout, staff_headers
):
    from app.modules.inventory.public import dispatch_order_inventory, fence_order_inventory_effects
    from fastapi import HTTPException

    order, _, _ = await submitted_order(api_client, ready_checkout, quantity=2)
    await approve_processing(api_client, order, staff_headers["admin"])
    async with engine.connect() as db:
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    before = await facts()
    async with async_session() as db, db.begin():
        posting_identity(db)
        await fence_order_inventory_effects(db, [order], actor_id=actor, action="dispatch")
        await db.execute(text("SELECT id FROM orders WHERE id=:id FOR UPDATE"), {"id": order})
        with pytest.raises(HTTPException, match="FULFILLMENT_UNKNOWN"):
            await dispatch_order_inventory(db, order_id=order, actor_id=actor, request_id=None)
    assert await facts() == before

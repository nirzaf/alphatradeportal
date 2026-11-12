"""T014: actual bearer commands, conserved physical movement and serialized ownership."""

import asyncio
from uuid import uuid4

import pytest
from app.platform.database.database import engine
from sqlalchemy import text

from . import test_internal_inventory_order_races as order_fixtures
from .test_access_control import assign_role
from .test_internal_locations import chain, location

buyer_headers = order_fixtures.buyer_headers
ready_checkout = order_fixtures.ready_checkout
staff_headers = order_fixtures.staff_headers
approve_processing = order_fixtures.approve_processing
submitted_order = order_fixtures.submitted_order

pytestmark = pytest.mark.integration
RECEIPTS = "/api/v1/admin/inventory/receipts"
TRANSFERS = "/api/v1/admin/inventory/transfers"
REASON = "Documented synthetic warehouse operation"


async def bins():
    async with engine.begin() as db:
        _, _, floor, first = await chain(db)
        second = await location(db, "bin", floor, "BIN_B")
        virtual = await db.scalar(
            text("SELECT id FROM inventory_locations WHERE kind='bin' AND is_system_unallocated")
        )
        return first, second, virtual


async def state():
    async with engine.connect() as db:
        return {
            name: [tuple(row) for row in (await db.execute(text(query))).all()]
            for name, query in {
                "products": "SELECT id,stock,reserved_stock,non_sellable_stock FROM products ORDER BY id",
                "balances": "SELECT product_id,location_id,on_hand,reserved,non_sellable,picked,version FROM inventory_balances ORDER BY 1,2",
                "allocations": "SELECT order_item_id,location_id,quantity,picked_quantity FROM reservation_allocations ORDER BY 1,2",
                "commands": "SELECT id,operation_id,kind,completed FROM inventory_commands ORDER BY id",
                "movements": "SELECT id,command_id,delta_on_hand,delta_reserved,delta_non_sellable,delta_picked FROM stock_movements ORDER BY id",
                "orders": "SELECT id,status,inventory_effect_version,inventory_reservation_active FROM orders ORDER BY id",
                "audit": "SELECT id FROM audit_events ORDER BY id",
            }.items()
        }


def receipt(product, where, *, quantity=10, non_sellable=False, version=0):
    return dict(
        operation_id=str(uuid4()),
        product_id=str(product),
        location_id=str(where),
        quantity=quantity,
        non_sellable=non_sellable,
        expected_balance_version=version,
        reason=REASON,
        reference="QA-RECEIPT",
    )


def transfer(
    product,
    origin,
    destination,
    *,
    quantity=3,
    state="sellable",
    origin_version=1,
    destination_version=0,
):
    return dict(
        operation_id=str(uuid4()),
        product_id=str(product),
        from_location_id=str(origin),
        to_location_id=str(destination),
        quantity=quantity,
        stock_state=state,
        expected_from_balance_version=origin_version,
        expected_to_balance_version=destination_version,
        reason=REASON,
    )


def pick(line, origin, destination, *, quantity=4, action="pick", version=1):
    return dict(
        operation_id=str(uuid4()),
        order_item_id=str(line),
        from_location_id=str(origin),
        to_location_id=str(destination),
        quantity=quantity,
        expected_inventory_effect_version=version,
        action=action,
        reason=REASON,
    )


async def post_ok(api_client, url, headers, body):
    response = await api_client.post(url, headers=headers, json=body)
    assert response.status_code == 200, response.text
    assert "no-store" in response.headers["cache-control"]
    return response.json()


async def test_receipt_inactive_location_and_duplicate_operation(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    first, second, _ = await bins()
    headers = staff_headers["admin"]
    body = receipt(product, first)
    initial = await post_ok(api_client, RECEIPTS, headers, body)
    before = await state()
    replay = await post_ok(api_client, RECEIPTS, headers, body)
    assert replay == {**initial, "replayed": True} and await state() == before
    changed = await api_client.post(RECEIPTS, headers=headers, json={**body, "quantity": 11})
    assert changed.status_code == 409 and changed.json()["code"] == "OPERATION_CONFLICT"
    other = await api_client.post(RECEIPTS, headers=staff_headers["super"], json=body)
    assert other.status_code == 409 and other.json()["code"] == "OPERATION_CONFLICT"
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE inventory_locations SET active=false,version=version+1 WHERE id=:id"),
            {"id": second},
        )
    invalid = await api_client.post(RECEIPTS, headers=headers, json=receipt(product, second))
    assert invalid.status_code == 422 and invalid.json()["code"] == "LOCATION_INVALID"
    assert await state() == before


async def test_transfer_cannot_steal_reserved_stock(api_client, ready_checkout, staff_headers):
    product, _ = ready_checkout
    first, second, _ = await bins()
    headers = staff_headers["admin"]
    await post_ok(api_client, RECEIPTS, headers, receipt(product, first))
    await submitted_order(api_client, ready_checkout, quantity=8)
    before = await state()
    body = transfer(product, first, second, origin_version=2)
    failure = await api_client.post(TRANSFERS, headers=headers, json=body)
    assert failure.status_code == 409 and failure.json()["code"] == "INSUFFICIENT_FREE_STOCK"
    assert await state() == before
    result = await post_ok(api_client, TRANSFERS, headers, {**body, "quantity": 2})
    assert result["products"][0]["stock"] == 20 and result["products"][0]["reserved_stock"] == 8
    before = await state()
    replay = await post_ok(api_client, TRANSFERS, headers, {**body, "quantity": 2})
    assert replay["replayed"] and await state() == before


async def test_quarantine_transfer_preserves_classification(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    first, second, _ = await bins()
    headers = staff_headers["admin"]
    result = await post_ok(
        api_client, RECEIPTS, headers, receipt(product, first, non_sellable=True)
    )
    assert result["products"][0]["non_sellable_stock"] == 10
    before = await state()
    rejected = await api_client.post(
        TRANSFERS, headers=headers, json=transfer(product, first, second, quantity=1)
    )
    assert rejected.status_code == 409 and rejected.json()["code"] == "INSUFFICIENT_FREE_STOCK"
    assert await state() == before
    result = await post_ok(
        api_client, TRANSFERS, headers, transfer(product, first, second, state="non_sellable")
    )
    assert (
        result["products"][0]["stock"] == 20 and result["products"][0]["non_sellable_stock"] == 10
    )
    assert sorted((row["on_hand"], row["non_sellable"]) for row in result["balances"]) == [
        (3, 3),
        (7, 7),
    ]


@pytest.mark.parametrize("action", ["pick", "relocate"])
@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_pick_transfers_allocation_and_stock_without_global_deduction(
    api_client, ready_checkout, staff_headers, action
):
    product, _ = ready_checkout
    first, _, virtual = await bins()
    order, _, lines = await submitted_order(api_client, ready_checkout)
    headers = staff_headers["admin"]
    await approve_processing(api_client, order, headers)
    body = pick(lines[0], virtual, first, action=action)
    result = await post_ok(api_client, f"/api/v1/admin/orders/{order}/picks", headers, body)
    assert result["products"][0]["stock"] == 20 and result["products"][0]["reserved_stock"] == 10
    assert result["version"] == 2
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT quantity,picked_quantity FROM reservation_allocations WHERE location_id=:where"
                ),
                {"where": first},
            )
        ).one() == (4, 4 if action == "pick" else 0)
        assert (
            await db.scalar(
                text("SELECT inventory_effect_version FROM orders WHERE id=:id"), {"id": order}
            )
            == 2
        )
    before = await state()
    replay = await post_ok(api_client, f"/api/v1/admin/orders/{order}/picks", headers, body)
    assert replay == {**result, "replayed": True} and await state() == before


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_relocate_legacy_allocation_then_dispatch_is_once_only(
    api_client, ready_checkout, staff_headers
):
    first, _, virtual = await bins()
    order, _, lines = await submitted_order(api_client, ready_checkout)
    headers = staff_headers["admin"]
    await approve_processing(api_client, order, headers)
    body = pick(lines[0], virtual, first, quantity=10, action="relocate")
    url = f"/api/v1/admin/orders/{order}/picks"
    original = await post_ok(api_client, url, headers, body)
    for _ in range(2):
        response = await api_client.patch(
            f"/api/v1/admin/orders/{order}/status", headers=headers, json={"status": "dispatched"}
        )
        assert response.status_code == 200, response.text
    before = await state()
    assert (await post_ok(api_client, url, headers, body)) == {**original, "replayed": True}
    assert await state() == before
    assert before["products"][0][1:3] == (10, 0)
    assert before["allocations"] == []
    assert [row[2] for row in before["commands"]].count("dispatch") == 1


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_unpick_and_relocate_preserve_selected_picked_quantity(
    api_client, ready_checkout, staff_headers
):
    first, second, virtual = await bins()
    order, _, lines = await submitted_order(api_client, ready_checkout)
    headers = staff_headers["admin"]
    await approve_processing(api_client, order, headers)
    url = f"/api/v1/admin/orders/{order}/picks"
    await post_ok(api_client, url, headers, pick(lines[0], virtual, first, quantity=6))
    await post_ok(
        api_client,
        url,
        headers,
        pick(lines[0], first, second, quantity=4, action="relocate", version=2),
    )
    result = await post_ok(
        api_client,
        url,
        headers,
        pick(lines[0], second, second, quantity=2, action="unpick", version=3),
    )
    assert result["balances"][0]["on_hand"] == result["balances"][0]["reserved"] == 4
    assert result["balances"][0]["picked"] == 2
    before = await state()
    denied = await api_client.post(
        url,
        headers=headers,
        json=pick(lines[0], second, second, quantity=3, action="unpick", version=4),
    )
    assert denied.status_code == 409 and denied.json()["code"] == "PICK_EXCEEDS_ALLOCATION"
    assert await state() == before


async def test_pick_vs_cancel_serializes(api_client, ready_checkout, staff_headers):
    first, _, virtual = await bins()
    order, number, lines = await submitted_order(api_client, ready_checkout)
    headers = staff_headers["admin"]
    await approve_processing(api_client, order, headers)
    results = await asyncio.wait_for(
        asyncio.gather(
            api_client.post(
                f"/api/v1/admin/orders/{order}/picks",
                headers=headers,
                json=pick(lines[0], virtual, first),
            ),
            api_client.post(
                f"/api/v1/orders/{number}/cancel",
                headers=ready_checkout[1],
                json={"reason": "Buyer cancelled synthetic order"},
            ),
        ),
        timeout=12,
    )
    assert results[1].status_code == 200, results[1].text
    assert results[0].status_code in {200, 409}, results[0].text
    data = await state()
    assert data["allocations"] == []
    assert data["products"][0][2] == 0
    assert data["orders"][0][1] == "cancelled"


async def test_receipt_audit_failure_and_stale_version_have_no_effect(
    api_client, ready_checkout, staff_headers, monkeypatch
):
    from app.modules.inventory import ledger_service

    product, _ = ready_checkout
    first, _, _ = await bins()
    before = await state()

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic physical command audit failure")

    with monkeypatch.context() as patch:
        patch.setattr(ledger_service, "record_event", fail)
        response = await api_client.post(
            RECEIPTS, headers=staff_headers["admin"], json=receipt(product, first)
        )
    assert response.status_code == 500 and await state() == before
    response = await api_client.post(
        RECEIPTS, headers=staff_headers["admin"], json=receipt(product, first, version=1)
    )
    assert response.status_code == 409 and response.json()["code"] == "VERSION_CONFLICT"
    assert await state() == before


async def test_receipt_permission_revocation_precedes_replay(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    first, _, _ = await bins()
    body = receipt(product, first)
    await post_ok(api_client, RECEIPTS, staff_headers["admin"], body)
    await assign_role(["inventory.read"])
    before = await state()
    response = await api_client.post(RECEIPTS, headers=staff_headers["admin"], json=body)
    assert response.status_code == 403, response.text
    assert await state() == before


@pytest.mark.parametrize(
    "field,value",
    [
        ("product_id", True),
        ("quantity", True),
        ("quantity", 1.5),
        ("quantity", 0),
        ("non_sellable", 1),
        ("location_id", "01"),
        ("reference", "\x00secret"),
        ("reference", "  "),
        ("reason", "short"),
        ("extra", "private"),
    ],
)
async def test_receipt_wire_values_are_strict_and_not_echoed(
    api_client, ready_checkout, staff_headers, field, value
):
    product, _ = ready_checkout
    first, _, _ = await bins()
    before = await state()
    response = await api_client.post(
        RECEIPTS, headers=staff_headers["admin"], json={**receipt(product, first), field: value}
    )
    assert response.status_code == 422 and response.json()["code"] == "INPUT_INVALID", response.text
    if field in {"location_id", "quantity", "reference", "reason"}:
        expected = {"field": field}
        if isinstance(value, str) and "\x00" in value:
            expected["code"] = "INVALID_CHARACTERS"
        assert response.json()["data"] == {"errors": [expected]}
    else:
        assert not response.json().get("data")
    assert "secret" not in response.text and "private" not in response.text
    assert await state() == before


async def test_receipt_reports_all_safe_fields_and_preserves_transfer_error_shape(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    first, second, _ = await bins()
    headers = staff_headers["admin"]
    before = await state()
    response = await api_client.post(
        RECEIPTS,
        headers=headers,
        json={**receipt(product, first), "quantity": 0, "reference": "", "reason": "bad\x00"},
    )
    assert response.status_code == 422 and response.json()["code"] == "INPUT_INVALID"
    assert response.json()["data"] == {
        "errors": [
            {"field": "quantity"},
            {"field": "reference"},
            {"field": "reason", "code": "INVALID_CHARACTERS"},
        ]
    }
    rejected_transfer = await api_client.post(
        TRANSFERS,
        headers=headers,
        json={**transfer(product, first, second), "quantity": 0, "reason": "bad\x00"},
    )
    assert rejected_transfer.status_code == 422
    assert rejected_transfer.json()["code"] == "INPUT_INVALID"
    assert not rejected_transfer.json().get("data")
    assert await state() == before


async def test_parallel_receipt_uuid_retries_return_one_committed_result(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    first, _, _ = await bins()
    body = receipt(product, first)
    results = await asyncio.wait_for(
        asyncio.gather(
            *[
                api_client.post(RECEIPTS, headers=staff_headers["admin"], json=body)
                for _ in range(2)
            ]
        ),
        timeout=12,
    )
    assert all(response.status_code == 200 for response in results), [r.text for r in results]
    assert {r.json()["replayed"] for r in results} == {True, False}
    assert results[0].json()["id"] == results[1].json()["id"]
    data = await state()
    assert [row[2] for row in data["commands"]].count("receipt") == 1
    assert data["products"][0][1] == 20


async def test_opposite_transfers_serialize_without_deadlock(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    first, second, _ = await bins()
    headers = staff_headers["admin"]
    for where in (first, second):
        await post_ok(api_client, RECEIPTS, headers, receipt(product, where))
    results = await asyncio.wait_for(
        asyncio.gather(
            api_client.post(
                TRANSFERS,
                headers=headers,
                json=transfer(product, first, second, destination_version=1),
            ),
            api_client.post(
                TRANSFERS,
                headers=headers,
                json=transfer(product, second, first, destination_version=1),
            ),
        ),
        timeout=12,
    )
    assert sorted(r.status_code for r in results) == [200, 409], [r.text for r in results]
    data = await state()
    assert (
        data["products"][0][1] == 30 and [row[2] for row in data["commands"]].count("transfer") == 1
    )


async def test_pick_rejects_wrong_line_state_stale_version_and_insufficient_allocation(
    api_client, ready_checkout, staff_headers
):
    first, _, virtual = await bins()
    order, _, lines = await submitted_order(api_client, ready_checkout)
    headers = staff_headers["admin"]
    url = f"/api/v1/admin/orders/{order}/picks"
    before = await state()
    response = await api_client.post(url, headers=headers, json=pick(lines[0], virtual, first))
    assert response.status_code == 409 and response.json()["code"] == "ORDER_PICK_STATE_INVALID"
    assert await state() == before
    await approve_processing(api_client, order, headers)
    # A valid line belonging to a different order is not an alternate product selector.
    # Free initial stock is exhausted by this order, so use a real untracked order.
    async with engine.begin() as db:
        other = await db.scalar(
            text(
                "INSERT INTO orders(order_number,buyer_id,status,total_amount,item_count,currency,inventory_reservation_active) SELECT 'OTHER-OWNED-LINE',buyer_id,'submitted',0,1,'LKR',false FROM orders WHERE id=:id RETURNING id"
            ),
            {"id": order},
        )
        others = [
            await db.scalar(
                text(
                    "INSERT INTO order_items(order_id,product_id,sku,product_name,pack,quantity,unit_price,line_total,fulfilled_quantity) SELECT :other,product_id,sku,product_name,pack,1,unit_price,unit_price,0 FROM order_items WHERE id=:line RETURNING id"
                ),
                {"other": other, "line": lines[0]},
            )
        ]
    for body, code in [
        (pick(others[0], virtual, first), "RESOURCE_NOT_FOUND"),
        (pick(lines[0], virtual, first, version=0), "VERSION_CONFLICT"),
        (pick(lines[0], virtual, first, quantity=11), "PICK_EXCEEDS_ALLOCATION"),
    ]:
        before = await state()
        response = await api_client.post(url, headers=headers, json=body)
        assert response.status_code in {404, 409} and response.json()["code"] == code, response.text
        assert await state() == before


async def test_archive_waits_for_receipt_and_cannot_hide_stock(
    api_client, ready_checkout, staff_headers, monkeypatch
):
    from app.modules.inventory import ledger_service, location_router

    await assign_role(["inventory.read", "inventory.adjust", "inventory.locations.manage"])
    product, _ = ready_checkout
    first, _, _ = await bins()
    receipt_has_lock = asyncio.Event()
    original_audit = ledger_service.record_event
    original_patch = location_router.patch_location
    observed_wait = False

    async def tagged_patch(db, *args, **kwargs):
        await db.execute(
            text("SELECT set_config('application_name','t014-archive-contender',true)")
        )
        return await original_patch(db, *args, **kwargs)

    async def gated_audit(db, **kwargs):
        nonlocal observed_wait
        result = await original_audit(db, **kwargs)
        if kwargs.get("new", {}).get("kind") == "receipt":
            receipt_has_lock.set()
            for _ in range(150):
                async with engine.connect() as probe:
                    observed_wait = bool(
                        await probe.scalar(
                            text(
                                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND application_name='t014-archive-contender' AND wait_event_type='Lock')"
                            )
                        )
                    )
                if observed_wait:
                    break
                await asyncio.sleep(0.02)
            assert observed_wait
        return result

    monkeypatch.setattr(location_router, "patch_location", tagged_patch)
    monkeypatch.setattr(ledger_service, "record_event", gated_audit)

    async def archive():
        await receipt_has_lock.wait()
        return await api_client.patch(
            f"/api/v1/admin/inventory/locations/{first}",
            headers=staff_headers["admin"],
            json={"expected_version": 1, "active": False},
        )

    received, archived = await asyncio.wait_for(
        asyncio.gather(
            api_client.post(RECEIPTS, headers=staff_headers["admin"], json=receipt(product, first)),
            archive(),
        ),
        timeout=12,
    )
    assert received.status_code == 200 and archived.status_code == 409, (
        received.text,
        archived.text,
    )
    assert archived.json()["code"] == "LOCATION_IN_USE" and observed_wait
    async with engine.connect() as db:
        assert await db.scalar(
            text("SELECT active FROM inventory_locations WHERE id=:id"), {"id": first}
        )
        assert (
            await db.scalar(
                text(
                    "SELECT on_hand FROM inventory_balances WHERE product_id=:p AND location_id=:l"
                ),
                {"p": product, "l": first},
            )
            == 10
        )


@pytest.mark.parametrize("operation", ["receipt", "transfer", "pick"])
async def test_physical_commands_reject_support_with_no_effect(
    api_client, ready_checkout, staff_headers, buyer_headers, operation
):
    import json

    first, second, virtual = await bins()
    product, _ = ready_checkout
    order, _, lines = await submitted_order(api_client, ready_checkout)
    await approve_processing(api_client, order, staff_headers["admin"])
    grant = str(uuid4())
    async with engine.begin() as db:
        ids = dict(
            (
                await db.execute(
                    text(
                        "SELECT auth_user_id,id FROM portal_users WHERE auth_user_id IN ('integration-admin','integration-super')"
                    )
                )
            ).all()
        )
        await db.execute(
            text(
                "INSERT INTO auth_verifications(id,identifier,value,expires_at,created_at,updated_at) VALUES (:id,:identifier,:value,NOW()+INTERVAL '10 minutes',NOW(),NOW())"
            ),
            {
                "id": grant,
                "identifier": "support-session:" + grant,
                "value": json.dumps(
                    {
                        "actor_session_id": "integration-super-session",
                        "target_auth_id": "integration-admin",
                        "role": "admin",
                    }
                ),
            },
        )
    headers = {
        "Authorization": "Bearer "
        + buyer_headers[1](
            "integration-admin",
            "integration-super-session",
            role="admin",
            mfa=True,
            support_session_id=grant,
            support_actor_id=ids["integration-super"],
            support_target_id=ids["integration-admin"],
            support_role="admin",
            super_admin_elevated=False,
        )
    }
    url, body = {
        "receipt": (RECEIPTS, receipt(product, first)),
        "transfer": (TRANSFERS, transfer(product, first, second)),
        "pick": (f"/api/v1/admin/orders/{order}/picks", pick(lines[0], virtual, first)),
    }[operation]
    before = await state()
    response = await api_client.post(url, headers=headers, json=body)
    assert response.status_code == 403, response.text
    assert await state() == before


async def test_physical_command_replay_rejects_ended_session(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    first, _, _ = await bins()
    body = receipt(product, first)
    await post_ok(api_client, RECEIPTS, staff_headers["admin"], body)
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    before = await state()
    response = await api_client.post(RECEIPTS, headers=staff_headers["admin"], json=body)
    assert response.status_code == 401, response.text
    assert await state() == before


async def test_tracking_disabled_rejects_new_physical_command(
    api_client, ready_checkout, staff_headers
):
    product, _ = ready_checkout
    first, _, _ = await bins()
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    before = await state()
    response = await api_client.post(
        RECEIPTS, headers=staff_headers["admin"], json=receipt(product, first)
    )
    assert response.status_code == 409 and response.json()["code"] == "INVENTORY_DISABLED", (
        response.text
    )
    assert await state() == before


@pytest.mark.parametrize(
    "grants", [["orders.read", "orders.manage"], ["inventory.read", "inventory.adjust"]]
)
async def test_pick_requires_both_capabilities(api_client, ready_checkout, staff_headers, grants):
    first, _, virtual = await bins()
    order, _, lines = await submitted_order(api_client, ready_checkout)
    await approve_processing(api_client, order, staff_headers["admin"])
    await assign_role(grants)
    before = await state()
    response = await api_client.post(
        f"/api/v1/admin/orders/{order}/picks",
        headers=staff_headers["admin"],
        json=pick(lines[0], virtual, first),
    )
    assert response.status_code == 403, response.text
    assert await state() == before


async def test_pick_audit_failure_rolls_back_effect_version_and_allocation(
    api_client, ready_checkout, staff_headers, monkeypatch
):
    from app.modules.inventory import ledger_service

    first, _, virtual = await bins()
    order, _, lines = await submitted_order(api_client, ready_checkout)
    await approve_processing(api_client, order, staff_headers["admin"])
    before = await state()

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic pick audit failure")

    monkeypatch.setattr(ledger_service, "record_event", fail)
    response = await api_client.post(
        f"/api/v1/admin/orders/{order}/picks",
        headers=staff_headers["admin"],
        json=pick(lines[0], virtual, first),
    )
    assert response.status_code == 500, response.text
    assert await state() == before


@pytest.mark.parametrize(
    "identity", ["buyer", "admin_without_otp", "expired_super", "elevated_super"]
)
async def test_physical_command_preserves_persona_and_elevation_gates(
    api_client, ready_checkout, staff_headers, buyer_headers, identity
):
    import time

    product, _ = ready_checkout
    first, _, _ = await bins()
    token = buyer_headers[1]
    now = int(time.time())
    headers = {
        "buyer": ready_checkout[1],
        "admin_without_otp": {
            "Authorization": "Bearer "
            + token("integration-admin", "integration-admin-session", role="admin", mfa=False)
        },
        "expired_super": {
            "Authorization": "Bearer "
            + token(
                "integration-super",
                "integration-super-session",
                role="super_admin",
                mfa=True,
                super_admin_elevated=True,
                super_admin_elevated_at=now - 3600,
                super_admin_elevated_until=now - 1,
            )
        },
        "elevated_super": staff_headers["super"],
    }[identity]
    before = await state()
    response = await api_client.post(RECEIPTS, headers=headers, json=receipt(product, first))
    if identity == "elevated_super":
        assert response.status_code == 200, response.text
        assert response.json()["products"][0]["stock"] == 20
    else:
        assert response.status_code == 403, response.text
        assert await state() == before


async def test_lost_receipt_response_retries_committed_command_once(ready_checkout, staff_headers):
    from app.main import app
    from httpx import ASGITransport, AsyncBaseTransport, AsyncClient, ReadError

    class LoseResponse(AsyncBaseTransport):
        def __init__(self):
            self.transport = ASGITransport(app=app, raise_app_exceptions=False)
            self.lost = False

        async def handle_async_request(self, request):
            response = await self.transport.handle_async_request(request)
            if not self.lost and response.status_code == 200:
                await response.aread()
                self.lost = True
                raise ReadError("Synthetic committed physical receipt response loss")
            return response

        async def aclose(self):
            await self.transport.aclose()

    product, _ = ready_checkout
    first, _, _ = await bins()
    body = receipt(product, first)
    async with AsyncClient(
        transport=LoseResponse(), base_url="http://integration.test", headers=staff_headers["admin"]
    ) as client:
        with pytest.raises(ReadError):
            await client.post(RECEIPTS, json=body)
        before = await state()
        replay = await client.post(RECEIPTS, json=body)
        assert replay.status_code == 200 and replay.json()["replayed"] is True, replay.text
        assert await state() == before
        assert [row[2] for row in before["commands"]].count("receipt") == 1


@pytest.mark.parametrize("operation", ["transfer", "relocate"])
async def test_same_bin_domain_error_is_location_invalid(
    api_client, ready_checkout, staff_headers, operation
):
    product, _ = ready_checkout
    first, _, virtual = await bins()
    order, _, lines = await submitted_order(api_client, ready_checkout)
    await approve_processing(api_client, order, staff_headers["admin"])
    if operation == "transfer":
        url, body = TRANSFERS, transfer(product, first, first)
    else:
        url, body = (
            f"/api/v1/admin/orders/{order}/picks",
            pick(lines[0], virtual, virtual, action="relocate"),
        )
    before = await state()
    response = await api_client.post(url, headers=staff_headers["admin"], json=body)
    assert response.status_code == 422 and response.json()["code"] == "LOCATION_INVALID", (
        response.text
    )
    assert await state() == before


async def test_catalog_staff_retains_documented_inventory_grant_without_order_authority(
    api_client, ready_checkout, buyer_headers, staff_headers
):
    product, _ = ready_checkout
    first, _, virtual = await bins()
    async with engine.begin() as db:
        role = await db.scalar(text("SELECT id FROM access_roles WHERE key='system_catalog_staff'"))
        await db.execute(
            text(
                "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status,access_role_id) VALUES ('Synthetic catalog','Catalog','catalog@example.test','physical-catalog','catalog_staff','active',:role)"
            ),
            {"role": role},
        )
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('physical-catalog','Catalog','catalog@example.test',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,\"mfaVerifiedAt\") VALUES ('physical-catalog-session','physical-catalog','synthetic-catalog-token',NOW()+INTERVAL '1 day',NOW(),NOW())"
            )
        )
    headers = {
        "Authorization": "Bearer "
        + buyer_headers[1](
            "physical-catalog",
            "physical-catalog-session",
            role="catalog_staff",
            mfa=True,
            access_version=1,
        )
    }
    await post_ok(api_client, RECEIPTS, headers, receipt(product, first))
    order, _, lines = await submitted_order(api_client, ready_checkout)
    await approve_processing(api_client, order, staff_headers["admin"])
    before = await state()
    response = await api_client.post(
        f"/api/v1/admin/orders/{order}/picks", headers=headers, json=pick(lines[0], virtual, first)
    )
    assert response.status_code == 403, response.text
    assert await state() == before


@pytest.mark.parametrize("command", ["receipt", "transfer"])
async def test_previewed_commands_fence_unit_version_and_replay_reference(
    api_client, ready_checkout, staff_headers, command
):
    product, _ = ready_checkout
    headers = staff_headers["admin"]
    from .test_access_control import assign_role

    await assign_role(["inventory.read", "inventory.adjust"])
    first, second, _ = await bins()
    if command == "transfer":
        await post_ok(api_client, RECEIPTS, headers, receipt(product, first, quantity=5))
        body = transfer(product, first, second, quantity=2)
        endpoint = TRANSFERS
    else:
        body = receipt(product, first, quantity=2)
        endpoint = RECEIPTS
    body.update(expected_unit_version=2, reference="QA-REFERENCE-1")
    before = await state()
    rejected = await api_client.post(endpoint, headers=headers, json=body)
    assert rejected.status_code == 409 and rejected.json()["detail"] == "VERSION_CONFLICT", (
        rejected.text
    )
    assert await state() == before
    body["expected_unit_version"] = 1
    result = await post_ok(api_client, endpoint, headers, body)
    after = await state()
    replay = await post_ok(api_client, endpoint, headers, body)
    assert replay["id"] == result["id"] and replay["replayed"] is True
    assert await state() == after
    changed = await api_client.post(
        endpoint, headers=headers, json={**body, "reference": "QA-DIFFERENT-REFERENCE"}
    )
    assert changed.status_code == 409, changed.text
    assert await state() == after
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT reference FROM inventory_commands WHERE id=:id"),
                {"id": int(result["id"])},
            )
            == "QA-REFERENCE-1"
        )


@pytest.mark.parametrize("ready_checkout", [0], indirect=True)
async def test_empty_destination_receipt_rejects_a_changed_product_unit_preview(
    api_client, ready_checkout, staff_headers
):
    from .test_internal_catalog_inventory_boundary import existing, payload, write

    product, _ = ready_checkout
    headers = staff_headers["admin"]
    first, _, _ = await bins()
    body = {**receipt(product, first, quantity=2), "expected_unit_version": 1}
    current = await existing(api_client, product, headers)
    changed = await write(
        api_client,
        "patch",
        headers,
        product,
        {
            **payload(stock=0, expected=current["updatedAt"]),
            "price_unit": "12pc",
            "pieces_per_unit": 12,
        },
    )
    assert changed.status_code == 200, changed.text
    await assign_role(["inventory.read", "inventory.adjust"])
    before = await state()
    rejected = await api_client.post(RECEIPTS, headers=headers, json=body)
    assert rejected.status_code == 409 and rejected.json()["detail"] == "VERSION_CONFLICT", (
        rejected.text
    )
    assert await state() == before

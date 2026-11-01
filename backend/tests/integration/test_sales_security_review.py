"""Independent caller-visible acceptance: signed JWTs, migrated PG, real races.

Run only on an exclusive disposable test database. The shared integration
conftest TRUNCATES all public tables between cases; never use a shared runtime.
No skips: missing implementation/schema is a failure, not acceptance evidence.
"""

import asyncio
import csv
import io
import json
import os
import subprocess
import sys
import time
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

import pytest
from app.modules.reporting.sales_periods import COLOMBO
from app.platform.auth.permissions import PERMISSIONS, evaluate_permissions
from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session, engine
from sqlalchemy import event, text

from .test_access_control import assign_role, install_real_verifier

pytestmark = pytest.mark.integration
SALES = "/api/v1/admin/reporting/sales"
TARGETS = "/api/v1/admin/reporting/sales-targets"
PERIOD = {"date_from": "2026-10-01", "date_to": "2026-10-31"}
GRANTS = [
    "reports.read",
    "orders.read",
    "buyers.read",
    "reports.export",
    "sales.targets.manage",
    "sales.attribution.manage",
    "sales.adjustments.manage",
]
REASON = "Independent synthetic acceptance review"


@pytest.fixture(scope="session", autouse=True)
def require_explicit_disposable_database():
    # Session scope executes before the destructive function-scoped reset fixture.
    assert os.environ.get("TEST_DATABASE_URL"), "Explicit isolated TEST_DATABASE_URL is required"
    assert "test" in (engine.url.database or "").lower(), "Refusing a non-test database"
    assert engine.url.host in {"localhost", "127.0.0.1", "test-db"}, "Use isolated local/test PG"


@pytest.fixture
async def auth(monkeypatch):
    token = install_real_verifier(monkeypatch)
    return {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }


async def ids():
    async with engine.connect() as db:
        return dict((await db.execute(text("SELECT auth_user_id,id FROM portal_users"))).all())


async def audit_count(kind):
    async with engine.connect() as db:
        return await db.scalar(
            text("SELECT count(*) FROM audit_events WHERE event_type=:kind"), {"kind": kind}
        )


async def seed_order(
    number,
    *,
    owner,
    quantity=3,
    shipped=2,
    pieces=12,
    price="100.00",
    status="delivered",
    currency="LKR",
    explicit=True,
    delivered="2026-10-15T06:00:00+00:00",
    created_at="2026-10-01T00:00:00Z",
):
    users = await ids()
    async with engine.begin() as db:
        order = await db.scalar(
            text("""
            INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency,
              sales_owner_id,sales_attribution_source,business_type_snapshot,business_type_key,
              business_name,contact_name,phone,notes,created_at)
            VALUES (:number,:buyer,:amount,1,:status,:currency,:owner,:source,'Retail','retail',
              'PRIVATE-BUYER-IDENTITY','PRIVATE-CONTACT','PRIVATE-PHONE','PRIVATE-NOTES',
              :created_at) RETURNING id
        """),
            {
                "number": number,
                "buyer": users["integration-buyer"],
                "amount": str(quantity * Decimal(price)),
                "status": status,
                "currency": currency,
                "owner": owner,
                "source": "manual" if owner else "unassigned",
                "created_at": (
                    datetime.fromisoformat(created_at.replace("Z", "+00:00"))
                    if isinstance(created_at, str)
                    else created_at
                ),
            },
        )
        item = await db.scalar(
            text("""
            INSERT INTO order_items(order_id,product_id,quantity,unit_price,line_total,
              price_unit,pieces_per_unit,fulfilled_quantity,fulfilled_quantity_explicit)
            SELECT :order,id,:quantity,:price,:amount,:unit,:pieces,:shipped,:explicit
            FROM products WHERE sku='INT-TEA' RETURNING id
        """),
            {
                "order": order,
                "quantity": quantity,
                "price": price,
                "amount": str(quantity * Decimal(price)),
                "unit": "12pc" if pieces == 12 else "each" if pieces == 1 else None,
                "pieces": pieces,
                "shipped": shipped,
                "explicit": explicit,
            },
        )
        if delivered is not None and status == "delivered":
            await db.execute(
                text(
                    "INSERT INTO order_status_history(order_id,to_status,actor_role,created_at) VALUES (:order,'delivered','admin',:at)"
                ),
                {"order": order, "at": datetime.fromisoformat(delivered)},
            )
    return order, item


def target_payload(user, **changes):
    # Target periods follow the business calendar, not UTC. Around midnight
    # UTC those dates can differ and a current-period target may be rejected
    # as already closed.
    today = datetime.now(COLOMBO).date()
    return {
        "user_id": user,
        "period_kind": "monthly",
        "period_start": today.replace(day=1).isoformat(),
        "value_target": "250.00",
        "quantity_target_pieces": 20,
        "reason": REASON,
        "operation_id": str(uuid4()),
        **changes,
    }


def adjustment_payload(item, **changes):
    return {
        "order_item_id": item,
        "kind": "return",
        "selling_units_reduction": 1,
        "value_reduction": "100.00",
        "currency": "LKR",
        "reason_code": "return_confirmed",
        "reason": REASON,
        "operation_id": str(uuid4()),
        **changes,
    }


def assert_no_private_data(response):
    for sentinel in [
        "PRIVATE-BUYER-IDENTITY",
        "PRIVATE-CONTACT",
        "PRIVATE-PHONE",
        "PRIVATE-NOTES",
        "admin@example.com",
        "integration-admin-session",
        "integration-admin-token",
    ]:
        assert sentinel not in response.text


@pytest.mark.asyncio
async def test_reports_only_projection_export_grant_and_live_revocation(api_client, auth):
    """AC005/006: actual policy and signed JWT, no authorization dependency override."""
    user = (await ids())["integration-admin"]
    order, _ = await seed_order("QA-PRIVATE", owner=user)
    role = await assign_role(["reports.read"])
    for path in [SALES, SALES + "/options", TARGETS]:
        response = await api_client.get(path, headers=auth, params=PERIOD if path == SALES else {})
        assert response.status_code == 200, response.text
        assert_no_private_data(response)
    for path in [
        SALES + "/orders",
        SALES + "/export",
        f"/api/v1/admin/orders/{order}/sales-attribution",
    ]:
        response = await api_client.get(path, headers=auth, params=PERIOD)
        assert response.status_code == 403, response.text
        assert_no_private_data(response)
    await assign_role(["reports.read", "reports.export"])
    summary = await api_client.get(SALES + "/export", headers=auth, params=PERIOD)
    assert summary.status_code == 200, summary.text
    assert_no_private_data(summary)
    detail = await api_client.get(
        SALES + "/export", headers=auth, params={**PERIOD, "projection": "orders"}
    )
    assert detail.status_code == 403, detail.text
    role = await assign_role(["reports.read"])
    async with engine.begin() as db:
        await db.execute(
            text("DELETE FROM access_role_permissions WHERE access_role_id=:id"), {"id": role}
        )
    denied = await api_client.get(SALES, headers=auth, params=PERIOD)
    assert denied.status_code == 403
    assert_no_private_data(denied)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "persona,status,grants",
    [
        ("buyer", "active", None),
        ("catalog_staff", "active", None),
        ("admin", "disabled", None),
        ("admin", "active", []),
    ],
)
async def test_denied_personas_cannot_read_any_new_projection(
    api_client, monkeypatch, persona, status, grants
):
    token = install_real_verifier(monkeypatch)
    if grants is not None:
        await assign_role(grants)
    async with engine.begin() as db:
        # Clear the assigned Admin template before crossing the persona ceiling.
        if persona == "admin":
            await db.execute(
                text(
                    "UPDATE portal_users SET status=:status WHERE auth_user_id='integration-admin'"
                ),
                {"status": status},
            )
        else:
            await db.execute(
                text(
                    "UPDATE portal_users SET role=:role,status=:status,access_role_id=NULL WHERE auth_user_id='integration-admin'"
                ),
                {"role": persona, "status": status},
            )
    headers = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role=persona, mfa=True)
    }
    for path in [
        SALES,
        SALES + "/options",
        SALES + "/orders",
        SALES + "/export",
        TARGETS,
        TARGETS + "/999999",
        "/api/v1/admin/orders/999999/sales-attribution",
        "/api/v1/admin/orders/999999/sales-adjustments",
        "/api/v1/admin/buyers/999999/sales-owner",
    ]:
        response = await api_client.get(
            path, headers=headers, params=PERIOD if path.startswith(SALES) else {}
        )
        assert response.status_code in {401, 403}, (path, response.status_code, response.text)
        assert_no_private_data(response)


@pytest.mark.asyncio
async def test_support_uses_target_read_authority_but_cannot_export_or_manage(
    api_client, monkeypatch
):
    """AC011: a real live support grant, backed by elevated operator session."""
    await assign_role(GRANTS)
    users = await ids()
    token = install_real_verifier(monkeypatch)
    grant = str(uuid4())
    async with engine.begin() as db:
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
        + token(
            "integration-admin",
            "integration-super-session",
            role="admin",
            mfa=True,
            support_session_id=grant,
            support_actor_id=users["integration-super"],
            support_target_id=users["integration-admin"],
            support_role="admin",
            super_admin_elevated=False,
        )
    }
    read = await api_client.get(SALES, headers=headers, params=PERIOD)
    assert read.status_code == 200, read.text
    for method, path, body in [
        ("GET", SALES + "/export", None),
        ("POST", TARGETS, target_payload(users["integration-admin"])),
        (
            "PUT",
            f"/api/v1/admin/buyers/{users['integration-buyer']}/sales-owner",
            {"sales_owner_id": users["integration-admin"], "expected_version": 1, "reason": REASON},
        ),
    ]:
        response = await api_client.request(method, path, headers=headers, json=body)
        assert response.status_code == 403, response.text
        assert "SUPPORT" in response.text
    assert await audit_count("sales_target_created") == 0


@pytest.mark.asyncio
async def test_revoked_signed_session_cannot_read_or_replay_target(api_client, auth):
    await assign_role(GRANTS)
    payload = target_payload((await ids())["integration-admin"])
    created = await api_client.post(TARGETS, headers=auth, json=payload)
    assert created.status_code in {200, 201}, created.text
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    for method, path, body in [
        ("GET", SALES, None),
        ("GET", SALES + "/export", None),
        ("POST", TARGETS, payload),
    ]:
        response = await api_client.request(method, path, headers=auth, json=body)
        assert response.status_code == 401, response.text
    assert await audit_count("sales_target_created") == 1


@pytest.mark.asyncio
async def test_target_race_replay_version_conflict_and_closed_period(api_client, auth):
    """AC049/050: requests have independent real database transactions."""
    await assign_role(GRANTS)
    user = (await ids())["integration-admin"]
    first = target_payload(user)
    second = {**first, "operation_id": str(uuid4()), "value_target": "300.00"}
    responses = await asyncio.wait_for(
        asyncio.gather(
            api_client.post(TARGETS, headers=auth, json=first),
            api_client.post(TARGETS, headers=auth, json=second),
        ),
        timeout=15,
    )
    assert sorted(r.status_code for r in responses) in [[200, 409], [201, 409]], [
        r.text for r in responses
    ]
    index = next(i for i, r in enumerate(responses) if r.status_code < 300)
    winner = responses[index].json()
    replay = await api_client.post(TARGETS, headers=auth, json=[first, second][index])
    assert replay.status_code in {200, 201}, replay.text
    assert replay.json()["target_id"] == winner["target_id"]
    assert await audit_count("sales_target_created") == 1
    path = f"{TARGETS}/{winner['target_id']}"
    changes = [
        {"expected_version": winner["version"], "value_target": value, "reason": REASON}
        for value in ["400.00", "500.00"]
    ]
    edited = await asyncio.wait_for(
        asyncio.gather(*(api_client.patch(path, headers=auth, json=body) for body in changes)),
        timeout=15,
    )
    assert sorted(r.status_code for r in edited) == [200, 409], [r.text for r in edited]
    assert await audit_count("sales_target_updated") == 1
    closed = await api_client.post(
        TARGETS, headers=auth, json=target_payload(user, period_start="2020-01-01")
    )
    assert closed.status_code == 409 and "PERIOD_CLOSED" in closed.text, closed.text
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE sales_targets SET period_start='2020-01-01',period_end_exclusive='2020-02-01',start_utc='2019-12-31T18:30:00Z',end_exclusive_utc='2020-01-31T18:30:00Z' WHERE id=:id"
            ),
            {"id": winner["target_id"]},
        )
        before = (
            await db.execute(
                text(
                    "SELECT version,value_target,quantity_target_pieces,status FROM sales_targets WHERE id=:id"
                ),
                {"id": winner["target_id"]},
            )
        ).one()
    closed_edit = await api_client.patch(
        path,
        headers=auth,
        json={"expected_version": before.version, "value_target": "1.00", "reason": REASON},
    )
    assert closed_edit.status_code == 409 and "PERIOD_CLOSED" in closed_edit.text, closed_edit.text
    async with engine.connect() as db:
        after = (
            await db.execute(
                text(
                    "SELECT version,value_target,quantity_target_pieces,status FROM sales_targets WHERE id=:id"
                ),
                {"id": winner["target_id"]},
            )
        ).one()
        assert tuple(after) == tuple(before)


@pytest.mark.asyncio
async def test_adjustment_wrong_order_cap_race_and_double_reversal(api_client, auth):
    """AC041-044: cross-order references, last cap and reversal serialize."""
    await assign_role(GRANTS)
    user = (await ids())["integration-admin"]
    order, item = await seed_order("QA-CAP", owner=user, quantity=1, shipped=1)
    other, other_item = await seed_order("QA-OTHER", owner=user)
    path = f"/api/v1/admin/orders/{order}/sales-adjustments"
    wrong = await api_client.post(path, headers=auth, json=adjustment_payload(other_item))
    assert wrong.status_code in {404, 422}, wrong.text
    assert await audit_count("sales_adjustment_created") == 0
    responses = await asyncio.wait_for(
        asyncio.gather(
            *(api_client.post(path, headers=auth, json=adjustment_payload(item)) for _ in range(2))
        ),
        timeout=15,
    )
    assert sorted(r.status_code for r in responses) in [[200, 409], [201, 409]], [
        r.text for r in responses
    ]
    original = next(r.json() for r in responses if r.status_code < 300)
    adjustment = original.get("adjustment_id", original.get("id"))
    assert adjustment is not None, original
    reverse_path = f"{path}/{adjustment}/reversal"
    reversals = await asyncio.wait_for(
        asyncio.gather(
            *(
                api_client.post(
                    reverse_path,
                    headers=auth,
                    json={"operation_id": str(uuid4()), "reason": REASON},
                )
                for _ in range(2)
            )
        ),
        timeout=15,
    )
    assert sorted(r.status_code for r in reversals) in [[200, 409], [201, 409]], [
        r.text for r in reversals
    ]
    async with engine.connect() as db:
        rows = (
            await db.execute(
                text(
                    "SELECT kind,selling_units_reduction,value_reduction FROM sales_performance_adjustments WHERE order_id=:id ORDER BY id"
                ),
                {"id": order},
            )
        ).all()
        assert len(rows) == 2
        assert sum(r.selling_units_reduction for r in rows) == 0
        assert sum(r.value_reduction for r in rows) == 0
        assert (
            await db.scalar(text("SELECT total_amount FROM orders WHERE id=:id"), {"id": order})
            == 100
        )
        assert await db.scalar(text("SELECT stock FROM products WHERE sku='INT-TEA'")) == 10
        assert (
            await db.scalar(
                text("SELECT count(*) FROM sales_performance_adjustments WHERE order_id=:id"),
                {"id": other},
            )
            == 0
        )
    assert await audit_count("sales_adjustment_created") == 1
    assert await audit_count("sales_adjustment_reversed") == 1


@pytest.mark.asyncio
async def test_adjustment_operation_id_cannot_be_replayed_by_a_different_authorized_actor(
    api_client, monkeypatch
):
    """AC043: identical command bytes do not authorize disclosure of another actor's result."""
    token = install_real_verifier(monkeypatch)
    await assign_role(GRANTS)
    user = (await ids())["integration-admin"]
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('qa-other-admin','QA Other Admin','qa-other@example.test',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,\"mfaVerifiedAt\") VALUES ('qa-other-session','qa-other-admin','qa-other-synthetic-cookie',NOW()+INTERVAL '1 day',NOW(),NOW())"
            )
        )
        await db.execute(
            text(
                "INSERT INTO portal_users(business_name,contact_name,role,status,auth_user_id) VALUES ('QA Other Admin','QA Other Admin','admin','active','qa-other-admin')"
            )
        )
    await assign_role(GRANTS, subject="qa-other-admin")
    first_headers = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    other_headers = {
        "Authorization": "Bearer "
        + token("qa-other-admin", "qa-other-session", role="admin", mfa=True)
    }
    order, item = await seed_order("QA-ACTOR-REPLAY", owner=user)
    path = f"/api/v1/admin/orders/{order}/sales-adjustments"
    payload = adjustment_payload(item)
    first = await api_client.post(path, headers=first_headers, json=payload)
    assert first.status_code == 200, first.text
    replay = await api_client.post(path, headers=first_headers, json=payload)
    assert replay.status_code == 200 and replay.json()["id"] == first.json()["id"]
    unauthorized_replay = await api_client.post(path, headers=other_headers, json=payload)
    assert unauthorized_replay.status_code == 409, unauthorized_replay.text
    assert "actor_id" not in unauthorized_replay.json()
    assert await audit_count("sales_adjustment_created") == 1
    reversal_path = f"{path}/{first.json()['id']}/reversal"
    reversal_body = {"operation_id": str(uuid4()), "reason": REASON}
    reversal = await api_client.post(reversal_path, headers=first_headers, json=reversal_body)
    assert reversal.status_code == 200, reversal.text
    other_reversal = await api_client.post(reversal_path, headers=other_headers, json=reversal_body)
    assert other_reversal.status_code == 409, other_reversal.text
    assert await audit_count("sales_adjustment_reversed") == 1


@pytest.mark.asyncio
async def test_existing_default_admin_cannot_invoke_any_new_management_or_export(api_client, auth):
    """AC007: prove deliberate grant boundary through real handlers and live JWT."""
    users = await ids()
    operations = [
        ("POST", TARGETS, target_payload(users["integration-admin"])),
        (
            "PUT",
            f"/api/v1/admin/buyers/{users['integration-buyer']}/sales-owner",
            {"sales_owner_id": users["integration-admin"], "expected_version": 1, "reason": REASON},
        ),
        (
            "PUT",
            "/api/v1/admin/orders/999999/sales-attribution",
            {"sales_owner_id": users["integration-admin"], "expected_version": 1, "reason": REASON},
        ),
        ("POST", "/api/v1/admin/orders/999999/sales-adjustments", adjustment_payload(999999)),
        (
            "POST",
            "/api/v1/admin/orders/999999/sales-adjustments/999999/reversal",
            {"reason": REASON, "operation_id": str(uuid4())},
        ),
        ("GET", SALES + "/export", None),
    ]
    for method, path, body in operations:
        response = await api_client.request(method, path, headers=auth, json=body)
        assert response.status_code == 403, (path, response.text)
        assert_no_private_data(response)
    assert await audit_count("sales_target_created") == 0
    assert await audit_count("sales_adjustment_created") == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("reference", ["other_order_claim", "unapproved_claim", "wrong_currency"])
async def test_adjustment_invalid_claim_and_currency_are_rejected_without_side_effects(
    api_client, auth, reference
):
    await assign_role(GRANTS)
    users = await ids()
    order, item = await seed_order("QA-REFERENCE", owner=users["integration-admin"])
    other, _ = await seed_order("QA-REFERENCE-OTHER", owner=users["integration-admin"])
    async with engine.begin() as db:
        claim = await db.scalar(
            text(
                "INSERT INTO order_claims(order_id,buyer_id,status,reason,idempotency_key,request_hash) VALUES (:order,:buyer,:status,'damaged',:key,repeat('a',64)) RETURNING id"
            ),
            {
                "order": other if reference == "other_order_claim" else order,
                "buyer": users["integration-buyer"],
                "status": "submitted" if reference == "unapproved_claim" else "approved",
                "key": uuid4().hex,
            },
        )
    payload = adjustment_payload(
        item, claim_id=claim, currency="USD" if reference == "wrong_currency" else "LKR"
    )
    response = await api_client.post(
        f"/api/v1/admin/orders/{order}/sales-adjustments", headers=auth, json=payload
    )
    assert response.status_code == 422, response.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM sales_performance_adjustments")) == 0
        assert (
            await db.scalar(text("SELECT total_amount FROM orders WHERE id=:id"), {"id": order})
            == 300
        )
        assert await db.scalar(text("SELECT stock FROM products WHERE sku='INT-TEA'")) == 10
    assert await audit_count("sales_adjustment_created") == 0


@pytest.mark.asyncio
async def test_attribution_correction_racing_delivery_never_changes_delivered_credit(
    api_client, auth
):
    """AC021/022: the canonical delivery and attribution endpoints share an order lock."""
    await assign_role([*GRANTS, "orders.manage"])
    user = (await ids())["integration-admin"]
    order, _ = await seed_order("QA-DELIVERY-RACE", owner=user, status="dispatched")
    correction = {"sales_owner_id": None, "expected_version": 1, "reason": REASON}
    path = f"/api/v1/admin/orders/{order}"
    corrected, delivered = await asyncio.wait_for(
        asyncio.gather(
            api_client.put(path + "/sales-attribution", headers=auth, json=correction),
            api_client.patch(path + "/status", headers=auth, json={"status": "delivered"}),
        ),
        timeout=15,
    )
    assert delivered.status_code == 200, delivered.text
    assert corrected.status_code in {200, 409}, corrected.text
    async with engine.connect() as db:
        frozen = (
            await db.execute(
                text(
                    "SELECT status,sales_owner_id,sales_attribution_version FROM orders WHERE id=:id"
                ),
                {"id": order},
            )
        ).one()
    assert frozen.status == "delivered"
    assert frozen.sales_owner_id == (None if corrected.status_code == 200 else user)
    denied = await api_client.put(
        path + "/sales-attribution",
        headers=auth,
        json={
            **correction,
            "sales_owner_id": user,
            "expected_version": frozen.sales_attribution_version,
        },
    )
    assert denied.status_code == 409, denied.text
    assert await audit_count("order_sales_attribution_changed") == (
        1 if corrected.status_code == 200 else 0
    )


@pytest.mark.asyncio
@pytest.mark.usefixtures("initialized_inventory_ledger")
async def test_buyer_assignment_races_checkout_and_replay_preserves_original_snapshot(
    api_client, monkeypatch
):
    """AC015-018: real checkout preserves stock/idempotency and captured credit."""
    token = install_real_verifier(monkeypatch)
    await assign_role(GRANTS)
    users = await ids()
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('integration-buyer','Buyer','buyer@example.com',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('qa-buyer-session','integration-buyer','qa-buyer-cookie',NOW()+INTERVAL '1 day',NOW())"
            )
        )
        await db.execute(
            text(
                "UPDATE portal_users SET business_type='  Ｒetail  ',sales_owner_id=:owner WHERE id=:buyer"
            ),
            {"owner": users["integration-admin"], "buyer": users["integration-buyer"]},
        )
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
    manager = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    buyer = {
        "Authorization": "Bearer " + token("integration-buyer", "qa-buyer-session", role="buyer"),
        "Idempotency-Key": "qa-assignment-checkout-" + uuid4().hex,
    }
    body = {"items": [{"product_id": product, "quantity": 1}]}
    assignment_path = f"/api/v1/admin/buyers/{users['integration-buyer']}/sales-owner"
    assigned, submitted = await asyncio.wait_for(
        asyncio.gather(
            api_client.put(
                assignment_path,
                headers=manager,
                json={"sales_owner_id": None, "expected_version": 1, "reason": REASON},
            ),
            api_client.post("/api/v1/orders", headers=buyer, json=body),
        ),
        timeout=15,
    )
    assert assigned.status_code == 200, assigned.text
    assert submitted.status_code == 200, submitted.text
    assert "sales_owner" not in submitted.text
    async with engine.connect() as db:
        snapshot = (
            await db.execute(
                text(
                    "SELECT sales_owner_id,sales_attribution_source,business_type_snapshot,business_type_key FROM orders WHERE order_number=:number"
                ),
                {"number": submitted.json()["order_number"]},
            )
        ).one()
    assert snapshot.sales_owner_id in {None, users["integration-admin"]}
    assert snapshot.sales_attribution_source == (
        "unassigned" if snapshot.sales_owner_id is None else "buyer_default"
    )
    assert snapshot.business_type_snapshot == "Ｒetail"
    assert snapshot.business_type_key == "retail"
    changed = await api_client.put(
        assignment_path,
        headers=manager,
        json={
            "sales_owner_id": users["integration-admin"],
            "expected_version": 2,
            "reason": REASON,
        },
    )
    assert changed.status_code == 200, changed.text
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE portal_users SET business_type='Changed after checkout' WHERE id=:id"),
            {"id": users["integration-buyer"]},
        )
    replay = await api_client.post("/api/v1/orders", headers=buyer, json=body)
    assert (
        replay.status_code == 200
        and replay.json()["order_number"] == submitted.json()["order_number"]
    )
    async with engine.connect() as db:
        after = (
            await db.execute(
                text(
                    "SELECT sales_owner_id,sales_attribution_source,business_type_snapshot,business_type_key FROM orders WHERE order_number=:number"
                ),
                {"number": submitted.json()["order_number"]},
            )
        ).one()
        assert tuple(after) == tuple(snapshot)
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 1
        assert (
            await db.scalar(
                text("SELECT reserved_stock FROM products WHERE id=:id"), {"id": product}
            )
            == 1
        )


@pytest.mark.asyncio
async def test_target_waiting_behind_exclusive_policy_lock_rechecks_revocation(api_client, auth):
    """AC010: deliberately order revocation first; detect missing shared policy lock."""
    role = await assign_role(GRANTS)
    payload = target_payload((await ids())["integration-admin"])
    task = None
    async with async_session() as security:
        await policy_lock(security, exclusive=True)
        task = asyncio.create_task(api_client.post(TARGETS, headers=auth, json=payload))
        try:
            # Observe the actual PG lock wait rather than assume a scheduling sleep is a race.
            for _ in range(100):
                async with engine.connect() as db:
                    waiting = await db.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory' AND pid<>pg_backend_pid()"
                        )
                    )
                if waiting or task.done():
                    break
                await asyncio.sleep(0.02)
            assert not task.done(), "Business write bypassed held exclusive policy lock"
            assert waiting, "Business write never reached shared policy lock"
            await security.execute(
                text(
                    "DELETE FROM access_role_permissions WHERE access_role_id=:id AND permission_code='sales.targets.manage'"
                ),
                {"id": role},
            )
            await security.commit()
        finally:
            await security.rollback()
            if task is not None and not task.done():
                # Release lock before awaiting the HTTP task, including failed assertions.
                await security.close()
    response = await asyncio.wait_for(task, timeout=15)
    assert response.status_code == 403, response.text
    assert await audit_count("sales_target_created") == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("action", ["target", "adjustment", "assignment", "export"])
@pytest.mark.parametrize("at_commit", [False, True])
async def test_database_audit_failure_rolls_back_business_change_and_export_bytes(
    api_client, auth, action, at_commit
):
    """AC060/068: DB trigger failure exercises the real transaction, not a mocked writer."""
    await assign_role(GRANTS)
    users = await ids()
    order, item = await seed_order("QA-ROLLBACK", owner=users["integration-admin"])
    async with engine.begin() as db:
        await db.execute(
            text(
                "CREATE FUNCTION qa_reject_sales_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type IN ('sales_target_created','sales_adjustment_created','buyer_sales_owner_changed','sales_report_export_generated') THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$"
            )
        )
        trigger = (
            "CREATE CONSTRAINT TRIGGER qa_reject_sales_audit AFTER INSERT ON audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION qa_reject_sales_audit()"
            if at_commit
            else "CREATE TRIGGER qa_reject_sales_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION qa_reject_sales_audit()"
        )
        await db.execute(text(trigger))
    try:
        operations = {
            "target": ("POST", TARGETS, target_payload(users["integration-admin"])),
            "adjustment": (
                "POST",
                f"/api/v1/admin/orders/{order}/sales-adjustments",
                adjustment_payload(item),
            ),
            "assignment": (
                "PUT",
                f"/api/v1/admin/buyers/{users['integration-buyer']}/sales-owner",
                {
                    "sales_owner_id": users["integration-admin"],
                    "expected_version": 1,
                    "reason": REASON,
                },
            ),
            "export": ("GET", SALES + "/export", None),
        }
        method, path, body = operations[action]
        response = await api_client.request(
            method, path, headers=auth, json=body, params=PERIOD if action == "export" else {}
        )
        assert response.status_code >= 500, response.text
        assert "text/csv" not in response.headers.get("content-type", "")
        async with engine.connect() as db:
            assert await db.scalar(text("SELECT count(*) FROM sales_targets")) == 0
            assert await db.scalar(text("SELECT count(*) FROM sales_performance_adjustments")) == 0
            buyer = (
                await db.execute(
                    text(
                        "SELECT sales_owner_id,sales_assignment_version FROM portal_users WHERE auth_user_id='integration-buyer'"
                    )
                )
            ).one()
            assert tuple(buyer) == (None, 1)
            assert (
                await db.scalar(
                    text(
                        "SELECT count(*) FROM audit_events WHERE event_type LIKE 'sales_%' OR event_type='buyer_sales_owner_changed'"
                    )
                )
                == 0
            )
    finally:
        async with engine.begin() as db:
            await db.execute(text("DROP TRIGGER qa_reject_sales_audit ON audit_events"))
            await db.execute(text("DROP FUNCTION qa_reject_sales_audit()"))


@pytest.mark.asyncio
async def test_exact_fixture_claims_history_fanout_target_scope_and_export(api_client, auth):
    """AC025/029/039/045/052/054/057: reconcile through the public HTTP contract."""
    await assign_role(GRANTS)
    user = (await ids())["integration-admin"]
    a1, item = await seed_order("QA-A1", owner=user)
    await seed_order("QA-A2", owner=user, quantity=2, shipped=2, pieces=1, price="50.00")
    await seed_order(
        "QA-B1-CANCELLED", owner=user, quantity=10, shipped=0, pieces=1, status="cancelled"
    )
    await seed_order("QA-UNASSIGNED", owner=None, quantity=1, shipped=1, pieces=1, price="7.25")
    await seed_order(
        "QA-FOREIGN", owner=user, quantity=1, shipped=1, pieces=1, price="900.00", currency="USD"
    )
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO order_status_history(order_id,to_status,actor_role,created_at) VALUES (:id,'delivered','admin','2026-10-16T06:00:00Z'),(:id,'delivered','admin','2026-10-17T06:00:00Z')"
            ),
            {"id": a1},
        )
        for _ in range(2):
            claim = await db.scalar(
                text(
                    "INSERT INTO order_claims(order_id,buyer_id,status,reason,idempotency_key,request_hash) SELECT :order,buyer_id,'approved','damaged',:key,repeat('a',64) FROM orders WHERE id=:order RETURNING id"
                ),
                {"order": a1, "key": uuid4().hex},
            )
            await db.execute(
                text(
                    "INSERT INTO order_claim_items(claim_id,order_item_id,product_id,quantity) SELECT :claim,id,product_id,1 FROM order_items WHERE id=:item"
                ),
                {"claim": claim, "item": item},
            )
        await db.execute(
            text("UPDATE products SET price=99999,pieces_per_unit=1,price_unit='each'")
        )
    scoped = {**PERIOD, "sales_owner_id": user}
    gross = await api_client.get(SALES, headers=auth, params=scoped)
    assert gross.status_code == 200, gross.text
    assert gross.json()["summary"]["delivered_value"] == "300.00"
    assert gross.json()["summary"]["net_base_pieces"] == "26"
    assert gross.json()["summary"]["delivered_order_count"] == 2
    assert gross.json()["coverage"]["duplicate_delivery_history_order_count"] == 1
    posted = await api_client.post(
        f"/api/v1/admin/orders/{a1}/sales-adjustments", headers=auth, json=adjustment_payload(item)
    )
    assert posted.status_code in {200, 201}, posted.text
    report = await api_client.get(SALES, headers=auth, params=scoped)
    assert report.status_code == 200, report.text
    summary = report.json()["summary"]
    assert {
        k: summary[k]
        for k in [
            "delivered_order_count",
            "delivered_value",
            "value_reductions",
            "net_sales_value",
            "net_base_pieces",
        ]
    } == {
        "delivered_order_count": 2,
        "delivered_value": "300.00",
        "value_reductions": "100.00",
        "net_sales_value": "200.00",
        "net_base_pieces": "14",
    }
    # Seed an existing historical goal instead of creating a closed-period goal
    # through the API. This fixed arithmetic fixture remains valid after 2026.
    async with engine.begin() as db:
        target_id = await db.scalar(
            text("""INSERT INTO sales_targets(user_id,period_kind,period_start,period_end_exclusive,timezone,start_utc,end_exclusive_utc,currency,value_target,quantity_target_pieces,created_by,updated_by,creation_operation_id,creation_request_hash)
            VALUES (:user,'monthly','2026-10-01','2026-11-01','Asia/Colombo','2026-09-30T18:30:00Z','2026-10-31T18:30:00Z','LKR',250,20,:user,:user,:operation,repeat('a',64)) RETURNING id"""),
            {"user": user, "operation": str(uuid4())},
        )
    target = await api_client.get(f"{TARGETS}/{target_id}", headers=auth)
    assert target.status_code == 200, target.text
    progress = target.json()
    assert (progress["value"]["percent"], progress["value"]["remaining"]) == ("80.00", "50.00")
    assert (progress["quantity"]["percent"], progress["quantity"]["remaining"]) == ("70.00", "6")
    assert progress["progress_status"] != "achieved"
    assert progress["achievement_scope"] == "all_customer_segments_for_target_staff_period_LKR"
    changed = await api_client.get(
        SALES,
        headers=auth,
        params={**scoped, "segment_mode": "value", "segment": "No such segment"},
    )
    assert changed.status_code == 200 and changed.json()["summary"]["delivered_order_count"] == 0
    unchanged = await api_client.get(f"{TARGETS}/{progress['target_id']}", headers=auth)
    assert unchanged.status_code == 200
    assert unchanged.json()["value"]["achieved"] == "200.00"
    exported = await api_client.get(SALES + "/export", headers=auth, params={**scoped, "limit": 1})
    assert exported.status_code == 200, exported.text
    rows = list(csv.DictReader(io.StringIO(exported.text.lstrip("\ufeff"))))
    assert len(rows) == 1 and rows[0]["net_sales_value"] == "200.00"
    assert rows[0]["net_base_pieces"] == "14"
    assert (
        "private" in exported.headers["cache-control"]
        and "no-store" in exported.headers["cache-control"]
    )
    assert exported.headers["content-disposition"].startswith("attachment;")
    assert exported.headers["x-content-type-options"] == "nosniff"
    assert_no_private_data(exported)
    adjustment = posted.json()["id"]
    reversed_response = await api_client.post(
        f"/api/v1/admin/orders/{a1}/sales-adjustments/{adjustment}/reversal",
        headers=auth,
        json={"reason": REASON, "operation_id": str(uuid4())},
    )
    assert reversed_response.status_code in {200, 201}, reversed_response.text
    after = await api_client.get(f"{TARGETS}/{progress['target_id']}", headers=auth)
    assert after.status_code == 200, after.text
    assert (after.json()["value"]["percent"], after.json()["quantity"]["percent"]) == (
        "120.00",
        "130.00",
    )
    assert after.json()["value"]["visual_percent"] == "100.00"
    assert after.json()["quantity"]["visual_percent"] == "100.00"
    organization = await api_client.get(SALES, headers=auth, params=PERIOD)
    assert organization.status_code == 200, organization.text
    body = organization.json()
    assert len([r for r in body["rows"] if r["sales_owner_id"] is None]) == 1
    assert (
        sum(Decimal(r["net_sales_value"]) for r in body["rows"])
        == Decimal(body["summary"]["net_sales_value"])
        == Decimal("307.25")
    )


@pytest.mark.asyncio
async def test_unknown_composition_and_unknown_fulfillment_are_independent(api_client, auth):
    await assign_role(["reports.read"])
    user = (await ids())["integration-admin"]
    await seed_order("QA-UNKNOWN-PIECES", owner=user, pieces=None)
    report = await api_client.get(SALES, headers=auth, params={**PERIOD, "sales_owner_id": user})
    assert report.status_code == 200, report.text
    payload = report.json()
    assert payload["summary"]["net_sales_value"] == "200.00"
    assert payload["summary"]["net_base_pieces"] is None
    assert payload["coverage"]["value_complete"] is True
    assert payload["coverage"]["quantity_complete"] is False
    await seed_order("QA-UNKNOWN-SHIPPED", owner=user, shipped=0, explicit=False)
    await seed_order("QA-EXPLICIT-ZERO", owner=user, shipped=0, explicit=True)
    report = await api_client.get(SALES, headers=auth, params={**PERIOD, "sales_owner_id": user})
    assert report.status_code == 200, report.text
    payload = report.json()
    assert payload["summary"]["net_sales_value"] is None
    assert payload["summary"]["known_net_sales_value"] == "200.00"
    assert payload["summary"]["delivered_order_count"] == 3
    assert payload["coverage"]["unknown_fulfillment_line_count"] == 1


@pytest.mark.asyncio
async def test_colombo_delivery_boundaries_and_cross_period_restatement(api_client, auth):
    """AC033/045: exact half-open local membership; later credit stays in old cohort."""
    await assign_role(GRANTS)
    user = (await ids())["integration-admin"]
    times = [
        "2026-08-31T18:29:59.999999+00:00",
        "2026-08-31T18:30:00+00:00",
        "2026-09-30T18:29:59.999999+00:00",
        "2026-09-30T18:30:00+00:00",
    ]
    items = []
    for index, at in enumerate(times):
        items.append(
            await seed_order(
                f"QA-BOUNDARY-{index}",
                owner=user,
                quantity=1,
                shipped=1,
                price="10.00",
                pieces=1,
                delivered=at,
            )
        )
    async with engine.begin() as db:
        await db.execute(text("UPDATE orders SET created_at='2026-08-01T00:00:00Z'"))
    filters = {"date_from": "2026-09-01", "date_to": "2026-09-30"}
    before = await api_client.get(SALES, headers=auth, params=filters)
    assert before.status_code == 200, before.text
    assert before.json()["summary"]["net_sales_value"] == "20.00"
    assert before.json()["summary"]["delivered_order_count"] == 2
    assert before.json()["period"]["start_utc"] == "2026-08-31T18:30:00Z"
    assert before.json()["period"]["end_exclusive_utc"] == "2026-09-30T18:30:00Z"
    order, item = items[1]
    adjustment = await api_client.post(
        f"/api/v1/admin/orders/{order}/sales-adjustments",
        headers=auth,
        json=adjustment_payload(
            item,
            kind="value_credit",
            selling_units_reduction=0,
            value_reduction="3.25",
            reason_code="goodwill",
        ),
    )
    assert adjustment.status_code == 200, adjustment.text
    after = await api_client.get(SALES, headers=auth, params=filters)
    assert after.status_code == 200, after.text
    assert after.json()["summary"]["net_sales_value"] == "16.75"
    assert after.json()["summary"]["net_base_pieces"] == "2"
    october = await api_client.get(SALES, headers=auth, params=PERIOD)
    assert october.status_code == 200, october.text
    assert october.json()["summary"]["net_sales_value"] == "10.00"
    assert october.json()["summary"]["value_reductions"] == "0.00"


@pytest.mark.asyncio
async def test_pagination_and_full_detail_export_use_identical_scope_and_safe_projections(
    api_client, auth
):
    """AC038/057/061: a requested page never truncates totals or the file."""
    await assign_role(["reports.read", "reports.export", "orders.read"])
    user = (await ids())["integration-admin"]
    async with engine.begin() as db:
        other = await db.scalar(
            text(
                "INSERT INTO portal_users(business_name,contact_name,role,status,auth_user_id) VALUES ('QA Historical','QA Historical','catalog_staff','active','qa-historical') RETURNING id"
            )
        )
    for index, owner in enumerate([user, other, None]):
        await seed_order(
            f"QA-PAGES-{index}", owner=owner, quantity=1, shipped=1, pieces=1, price="12.34"
        )
    filters = {
        **PERIOD,
        "segment_mode": "value",
        "segment": "Retail",
        "sort": "-net_sales_value",
        "limit": 1,
    }
    owners = []
    for page in range(1, 4):
        response = await api_client.get(SALES, headers=auth, params={**filters, "page": page})
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["total_count"] == 3
        assert body["summary"]["net_sales_value"] == "37.02"
        assert len(body["rows"]) == 1
        owners.append(body["rows"][0]["sales_owner_id"])
    assert len(set(owners)) == 3
    summary = await api_client.get(SALES + "/export", headers=auth, params={**filters, "page": 2})
    assert summary.status_code == 200, summary.text
    rows = list(csv.DictReader(io.StringIO(summary.text.lstrip("\ufeff"))))
    assert len(rows) == 3
    assert [int(r["sales_owner_id"]) if r["sales_owner_id"] else None for r in rows] == owners
    detail = await api_client.get(
        SALES + "/export", headers=auth, params={**filters, "projection": "orders"}
    )
    assert detail.status_code == 200, detail.text
    details = list(csv.DictReader(io.StringIO(detail.text.lstrip("\ufeff"))))
    assert len(details) == 3
    assert sum(Decimal(r["net_sales_value"]) for r in details) == Decimal("37.02")
    assert all("buyer_id" not in row and "business_name" not in row for row in details)
    assert_no_private_data(detail)
    for path, params in [
        (SALES + "/orders", {**PERIOD, "include_buyer_identity": "true"}),
        (SALES + "/export", {**PERIOD, "projection": "orders", "include_buyer_identity": "true"}),
    ]:
        denied = await api_client.get(path, headers=auth, params=params)
        assert denied.status_code == 403, denied.text
        assert_no_private_data(denied)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "marker",
    [
        "=1+1",
        " +1",
        "\t@SUM(1)",
        "\r-1",
        "＝1+1",
        "＋1",
        "＠SUM(1)",
        "\u200b=1+1",
        'தமிழ், "සිංහල"\nlabel',
    ],
)
async def test_export_untrusted_cells_are_csv_roundtrippable_and_formula_inert(
    api_client, auth, marker
):
    """AC059: test server CSV cells, not just an isolated escaping helper.

    This proves the text-prefix policy only; supported spreadsheet import and
    re-save behavior still require manual application checks.
    """
    import unicodedata

    await assign_role(["reports.read", "reports.export"])
    user = (await ids())["integration-admin"]
    await seed_order("QA-CSV-TEXT", owner=user)
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE portal_users SET contact_name=:name WHERE id=:id"),
            {"name": marker, "id": user},
        )
    response = await api_client.get(SALES + "/export", headers=auth, params=PERIOD)
    assert response.status_code == 200, response.text
    rows = list(csv.DictReader(io.StringIO(response.text.lstrip("\ufeff"))))
    assert len(rows) == 1
    cell = rows[0]["staff_name"]
    normalized = unicodedata.normalize("NFKC", cell)
    significant = "".join(
        c for c in normalized if not c.isspace() and not unicodedata.category(c).startswith("C")
    )
    assert not significant.startswith(("=", "+", "-", "@")), repr(cell)
    assert marker in cell


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["row", "byte", "empty_byte"])
async def test_export_limits_fail_before_success_bytes(api_client, auth, monkeypatch, case):
    """AC058: lower only existing server caps, still query/serialize actual PG facts."""
    from app.modules.reporting import sales_export

    await assign_role(["reports.read", "reports.export"])
    user = (await ids())["integration-admin"]
    if case != "empty_byte":
        await seed_order("QA-LIMIT-A", owner=user)
        await seed_order("QA-LIMIT-B", owner=None)
    # Use production constants; a missing bounded implementation fails loudly.
    if case == "row":
        monkeypatch.setattr(sales_export, "MAX_EXPORT_ROWS", 1)
    else:
        monkeypatch.setattr(sales_export, "MAX_EXPORT_BYTES", 16)
    response = await api_client.get(SALES + "/export", headers=auth, params=PERIOD)
    assert response.status_code == 413, response.text
    assert "REPORT_EXPORT_TOO_LARGE" in response.text
    assert "attachment" not in response.headers.get("content-disposition", "")
    assert "text/csv" not in response.headers.get("content-type", "")
    assert await audit_count("sales_report_export_generated") == 0


def prerequisite_closure(key):
    result = {key}
    for prerequisite in PERMISSIONS[key].prerequisites:
        result.update(prerequisite_closure(prerequisite))
    return sorted(result)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "grants,overrides,persona",
    [(prerequisite_closure(key), [], "admin") for key in sorted(PERMISSIONS)]
    + [
        (prerequisite_closure(key), [{"permission": key, "effect": "deny"}], "admin")
        for key in sorted(PERMISSIONS)
    ]
    + [
        (GRANTS, [], "admin"),
        (
            ["reports.read", "reports.export"],
            [{"permission": "reports.read", "effect": "deny"}],
            "admin",
        ),
        (["reports.export"], [], "admin"),
        (["reports.read", "unknown.sales.permission"], [], "admin"),
        (["reports.read", "sales.targets.manage"], [], "catalog_staff"),
        (
            ["reports.read", "orders.read"],
            [{"permission": "sales.adjustments.manage", "effect": "allow"}],
            "admin",
        ),
    ],
)
async def test_new_registry_sql_python_parity_on_real_migrated_database(grants, overrides, persona):
    """AC008: exercise new grants, missing prerequisites, denies and wrong persona."""
    await assign_role(
        grants,
        base=persona,
        subject="integration-admin" if persona == "admin" else "unused-qa-subject",
    )
    async with engine.begin() as db:
        if persona == "catalog_staff":
            role = await db.scalar(
                text(
                    "SELECT id FROM access_roles WHERE base_role='catalog_staff' AND NOT is_system ORDER BY id DESC LIMIT 1"
                )
            )
            user = await db.scalar(
                text(
                    "INSERT INTO portal_users(business_name,contact_name,role,status,access_role_id) VALUES ('QA Staff','QA Staff','catalog_staff','active',:role) RETURNING id"
                ),
                {"role": role},
            )
        else:
            user = await db.scalar(
                text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
            )
        for override in overrides:
            await db.execute(
                text(
                    "INSERT INTO user_permission_overrides(user_id,permission_code,effect,reason,changed_by) VALUES (:id,:key,:effect,:reason,:id)"
                ),
                {
                    "id": user,
                    "key": override["permission"],
                    "effect": override["effect"],
                    "reason": REASON,
                },
            )
        actual = await db.scalar(text("SELECT access_effective_permissions(:id)"), {"id": user})
    expected = evaluate_permissions(
        persona=persona, role_persona=persona, grants=grants, overrides=overrides
    )
    assert (actual is not None) == expected.valid
    if expected.valid:
        assert set(actual) == expected.permissions


def record_measurement(name, value):
    artifact_root = Path("/test-artifacts")
    if not artifact_root.is_dir():
        artifact_root = Path(__file__).resolve().parents[3] / "test-artifacts"
    artifact = artifact_root / "group2/security-review.json"
    artifact.parent.mkdir(parents=True, exist_ok=True)
    contents = json.loads(artifact.read_text()) if artifact.exists() else {}
    contents.setdefault("measurements", {})[name] = value
    artifact.write_text(json.dumps(contents, indent=2) + "\n")


@pytest.mark.asyncio
async def test_target_queries_are_batched_for_one_versus_one_hundred_and_explain(api_client, auth):
    """AC056/070: inspect actual bound SQL, with no speculative latency SLA."""
    import tracemalloc

    await assign_role(GRANTS)
    user = (await ids())["integration-admin"]
    sales_timestamp = datetime.now(COLOMBO).isoformat()
    await seed_order("QA-PERF-A", owner=user)
    await seed_order(
        "QA-PERF-CURRENT", owner=user, created_at=sales_timestamp, delivered=sales_timestamp
    )
    created = await api_client.post(TARGETS, headers=auth, json=target_payload(user))
    assert created.status_code in {200, 201}, created.text
    queries = []

    def capture(_conn, _cursor, statement, parameters, _context, _many):
        if statement.lstrip().upper().startswith(("SELECT", "WITH")):
            queries.append((statement, parameters))

    event.listen(engine.sync_engine, "before_cursor_execute", capture)
    try:
        started = time.perf_counter()
        small = await api_client.get(
            TARGETS,
            headers=auth,
            params={
                "period_kind": "monthly",
                "period_start": target_payload(user)["period_start"],
                "limit": 100,
            },
        )
        small_ms = (time.perf_counter() - started) * 1000
        assert small.status_code == 200, small.text
        small_queries = len(queries)
        assert len(small.json()["rows"]) == 1
        async with engine.begin() as db:
            for index in range(99):
                staff = await db.scalar(
                    text(
                        "INSERT INTO portal_users(business_name,contact_name,role,status,auth_user_id) VALUES (:name,:name,'catalog_staff','active',:name) RETURNING id"
                    ),
                    {"name": f"QA-PERF-{index:03d}"},
                )
                await db.execute(
                    text("""INSERT INTO sales_targets(user_id,period_kind,period_start,period_end_exclusive,timezone,start_utc,end_exclusive_utc,currency,value_target,quantity_target_pieces,status,version,created_by,updated_by,creation_operation_id,creation_request_hash)
                    SELECT :staff,period_kind,period_start,period_end_exclusive,timezone,start_utc,end_exclusive_utc,currency,value_target,quantity_target_pieces,status,version,created_by,updated_by,:op,creation_request_hash FROM sales_targets WHERE id=:id"""),
                    {"staff": staff, "op": str(uuid4()), "id": created.json()["target_id"]},
                )
        queries.clear()
        started = time.perf_counter()
        large = await api_client.get(
            TARGETS,
            headers=auth,
            params={
                "period_kind": "monthly",
                "period_start": target_payload(user)["period_start"],
                "limit": 100,
            },
        )
        large_ms = (time.perf_counter() - started) * 1000
        assert large.status_code == 200, large.text
        large_queries = len(queries)
        assert len(large.json()["rows"]) == 100
        assert large_queries <= small_queries + 2, (small_queries, large_queries)
        assert sum(Decimal(r["value"]["known_achieved"]) for r in large.json()["rows"]) == Decimal(
            "200.00"
        )
        # A larger plan fixture is separate from the one/100-target batching
        # comparison. Two lines and two delivery records per order stress the
        # reduction grain while varying owner/segment/date predicates.
        async with engine.begin() as db:
            await db.execute(
                text("""WITH recipients AS (
                SELECT id,row_number() OVER (ORDER BY id) AS ordinal
                FROM portal_users WHERE id=:admin OR auth_user_id LIKE 'QA-PERF-%'
            ) INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency,
                sales_owner_id,sales_attribution_source,business_type_snapshot,business_type_key,created_at)
                SELECT 'QA-PLAN-'||g,:buyer,600,6,'delivered','LKR',r.id,'manual',
                CASE WHEN g%2=0 THEN 'Retail' ELSE 'Hotel' END,
                CASE WHEN g%2=0 THEN 'retail' ELSE 'hotel' END,
                '2026-10-01T00:00:00Z'::timestamptz
                FROM generate_series(1,5000) g JOIN recipients r ON r.ordinal=1+(g%100)"""),
                {"admin": user, "buyer": (await ids())["integration-buyer"]},
            )
            await db.execute(
                text("""INSERT INTO order_items(order_id,product_id,quantity,unit_price,line_total,price_unit,pieces_per_unit,fulfilled_quantity,fulfilled_quantity_explicit)
                SELECT o.id,p.id,3,100,300,'12pc',12,2,true
                FROM orders o CROSS JOIN products p CROSS JOIN generate_series(1,2)
                WHERE o.order_number LIKE 'QA-PLAN-%' AND p.sku='INT-TEA'""")
            )
            await db.execute(
                text("""INSERT INTO order_status_history(order_id,to_status,actor_role,created_at)
                SELECT o.id,'delivered','admin','2026-10-15T06:00:00Z'::timestamptz
                FROM orders o CROSS JOIN generate_series(1,2) WHERE order_number LIKE 'QA-PLAN-%'""")
            )
            await db.execute(
                text("""INSERT INTO sales_performance_adjustments(order_id,order_item_id,kind,selling_units_reduction,value_reduction,currency,reason_code,reason,operation_id,request_hash,actor_id)
                SELECT o.id,min(i.id),'value_credit',0,1,'LKR','goodwill',
                'Synthetic performance seed',md5('qa-plan-'||o.id)::uuid::text,repeat('a',64),:actor
                FROM orders o JOIN order_items i ON i.order_id=o.id
                WHERE o.order_number LIKE 'QA-PLAN-%' AND o.id%5=0 GROUP BY o.id"""),
                {"actor": user},
            )
            await db.execute(text("ANALYZE orders"))
            await db.execute(text("ANALYZE order_items"))
            await db.execute(text("ANALYZE order_status_history"))
            await db.execute(text("ANALYZE sales_performance_adjustments"))
        plans = []
        tracemalloc.start()
        for filters in [
            PERIOD,
            {**PERIOD, "sales_owner_id": user},
            {**PERIOD, "segment_mode": "value", "segment": "Retail"},
            {
                **PERIOD,
                "sales_owner_id": user,
                "segment_mode": "value",
                "segment": "Retail",
                "status": "delivered",
            },
        ]:
            elapsed = []
            for _ in range(2):
                queries.clear()
                started = time.perf_counter()
                report = await api_client.get(SALES, headers=auth, params=filters)
                elapsed.append(round((time.perf_counter() - started) * 1000, 2))
                assert report.status_code == 200, report.text
                if filters == PERIOD:
                    totals = report.json()["summary"]
                    assert totals["delivered_order_count"] == 5001
                    assert totals["net_sales_value"] == "1999200.00"
                    assert totals["net_base_pieces"] == "240024"
            fact_query = next((sql, params) for sql, params in queries if "line_facts" in sql)
            async with engine.connect() as db:
                plan = (
                    await db.exec_driver_sql(
                        "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + fact_query[0], fact_query[1]
                    )
                ).scalar_one()
            plans.append(
                {
                    "filters": filters,
                    "first_observation_ms": elapsed[0],
                    "repeat_ms": elapsed[1],
                    "select_count": len(queries),
                    "plan": plan,
                }
            )
        traced_current, traced_peak = tracemalloc.get_traced_memory()
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", capture)
        if tracemalloc.is_tracing():
            tracemalloc.stop()
    async with engine.connect() as db:
        version = await db.scalar(text("SELECT version()"))
    import platform
    import resource

    record_measurement(
        "target_batching",
        {
            "batching_dataset": {"targets": 100, "orders": 1, "lines": 1},
            "plan_dataset": {
                "staff": 100,
                "targets": 100,
                "orders": 5001,
                "lines": 10001,
                "delivery_history": 10001,
                "value_credit_adjustments": 1000,
            },
            "one_target_selects": small_queries,
            "hundred_target_selects": large_queries,
            "one_target_ms": round(small_ms, 2),
            "hundred_target_ms": round(large_ms, 2),
            "runtime": version,
            "hardware": platform.machine(),
            "python": platform.python_version(),
            "cache": "first observation versus immediate repeat; uncontrolled OS/PG caches, no cold-cache claim",
            "python_process_peak_rss_platform_units": resource.getrusage(
                resource.RUSAGE_SELF
            ).ru_maxrss,
            "python_tracemalloc_current_bytes": traced_current,
            "python_tracemalloc_peak_bytes": traced_peak,
            "memory_limitations": "tracemalloc measures client plus in-process ASGI Python allocations during eight report calls/EXPLAIN collection; excludes PostgreSQL server memory. RSS includes entire pytest process/seed. No unmeasured memory SLA.",
            "plans": plans,
            "release_budget": "No unmeasured SLA. Assert bounded1vs100targetquery growth; representative plans/timings retained for review.",
        },
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("populated", [False, True], ids=["empty", "populated"])
async def test_populated_upgrade_preserves_legacy_facts_restrictive_roles_and_blocks_old_registry(
    populated,
):
    """AC007/024/067/069: actual 059→head upgrade in its own disposable database.

    The surrounding test run must still use the shared PG lock wrapper. A fresh
    sibling database avoids downgrading or modifying another worker's schema.
    """
    import asyncpg

    name = "qa_sales_test_" + uuid4().hex[:12]
    admin_url = engine.url.set(drivername="postgresql").render_as_string(hide_password=False)
    sibling_url = engine.url.set(database=name)
    # app is beside alembic.ini both on the host and in the flattened test image.
    from app import migrations

    backend = Path(migrations.__path__[0]).resolve().parents[1]
    admin = await asyncpg.connect(admin_url)
    await admin.execute(f'CREATE DATABASE "{name}"')
    conn = None

    async def migrate(revision):
        environment = {
            **os.environ,
            "DATABASE_URL": sibling_url.render_as_string(hide_password=False),
            "TEST_DATABASE_URL": sibling_url.render_as_string(hide_password=False),
        }
        result = await asyncio.to_thread(
            subprocess.run,
            [sys.executable, "-m", "alembic", "-c", "alembic.ini", "upgrade", revision],
            cwd=backend,
            env=environment,
            capture_output=True,
            text=True,
            timeout=60,
        )
        assert result.returncode == 0, result.stderr[-3000:]

    try:
        if not populated:
            await migrate("head")
            conn = await asyncpg.connect(
                sibling_url.set(drivername="postgresql").render_as_string(hide_password=False)
            )
            assert await conn.fetchval("SELECT count(*) FROM sales_targets") == 0
            assert await conn.fetchval("SELECT count(*) FROM sales_performance_adjustments") == 0
            assert (
                await conn.fetchval(
                    "SELECT count(*) FROM access_role_permissions WHERE permission_code IN ('reports.export','sales.targets.manage','sales.attribution.manage','sales.adjustments.manage')"
                )
                == 0
            )
            assert (
                await conn.fetchval(
                    "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname='uq_sales_target_period'"
                )
                == 1
            )
            record_measurement(
                "empty_upgrade",
                {
                    "from": "empty database",
                    "to": "060_sales_reporting_targets",
                    "new_grants": 0,
                    "empty_sales_tables": True,
                    "target_unique_index": True,
                },
            )
            return
        await migrate("059_staff_access_policy")
        conn = await asyncpg.connect(
            sibling_url.set(drivername="postgresql").render_as_string(hide_password=False)
        )
        buyer = await conn.fetchval(
            "INSERT INTO portal_users(business_name,contact_name,business_type,role,status) VALUES ('Legacy Buyer','Legacy Buyer','Current type must not backfill','buyer','active') RETURNING id"
        )
        staff = await conn.fetchval(
            "INSERT INTO portal_users(business_name,contact_name,role,status,auth_user_id) VALUES ('QA Manager','QA Manager','admin','active','qa-migration-staff') RETURNING id"
        )
        role = await conn.fetchval(
            "INSERT INTO access_roles(key,name,normalized_name,base_role) VALUES ('qa_restricted','QA Restricted','qa restricted','admin') RETURNING id"
        )
        await conn.execute(
            "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES ($1,'reports.read')",
            role,
        )
        await conn.execute("UPDATE portal_users SET access_role_id=$1 WHERE id=$2", role, staff)
        order = await conn.fetchval(
            "INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status) VALUES ('QA-LEGACY-KEEP',$1,987.65,0,'delivered') RETURNING id",
            buyer,
        )
        await conn.execute(
            "INSERT INTO order_status_history(order_id,to_status,actor_id,actor_role,created_at) VALUES ($1,'delivered',$2,'admin','2020-01-01T00:00:00Z')",
            order,
            staff,
        )
        await conn.execute(
            "INSERT INTO product_categories(name,sort_order,active) VALUES ('GENERAL HOUSEHOLDS',7,true) ON CONFLICT DO NOTHING"
        )
        product = await conn.fetchval(
            "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,active) VALUES ('QA-LEGACY-SKU','Legacy Product','GENERAL HOUSEHOLDS','Synthetic legacy product for the isolated migration acceptance test','case',123.45,10,0,1,1,true) RETURNING id"
        )
        line = await conn.fetchval(
            "INSERT INTO order_items(order_id,product_id,quantity,unit_price,line_total,fulfilled_quantity,fulfilled_quantity_explicit) VALUES ($1,$2,3,123.45,370.35,1,false) RETURNING id",
            order,
            product,
        )
        await conn.execute(
            "INSERT INTO order_items(order_id,product_id,quantity,unit_price,line_total,fulfilled_quantity,fulfilled_quantity_explicit) VALUES ($1,$2,3,34.56,103.68,0,false)",
            order,
            product,
        )
        claim = await conn.fetchval(
            "INSERT INTO order_claims(order_id,buyer_id,status,reason,idempotency_key,request_hash) VALUES ($1,$2,'approved','damaged','qa-legacy-claim',repeat('a',64)) RETURNING id",
            order,
            buyer,
        )
        await conn.execute(
            "INSERT INTO order_claim_items(claim_id,order_item_id,product_id,quantity) VALUES ($1,$2,$3,1)",
            claim,
            line,
            product,
        )
        before_lines = await conn.fetch("SELECT * FROM order_items ORDER BY id")
        before_claims = await conn.fetch("SELECT * FROM order_claims ORDER BY id")
        before_order = await conn.fetchrow(
            "SELECT total_amount,status,buyer_id,item_count,invoice_version,inventory_reservation_active FROM orders WHERE id=$1",
            order,
        )
        before_history = await conn.fetch("SELECT * FROM order_status_history ORDER BY id")
        before_grants = await conn.fetch(
            "SELECT access_role_id,permission_code FROM access_role_permissions ORDER BY 1,2"
        )
        await migrate("head")
        after = await conn.fetchrow(
            "SELECT total_amount,status,buyer_id,item_count,invoice_version,inventory_reservation_active FROM orders WHERE id=$1",
            order,
        )
        assert after == before_order
        for table, before in (
            ("order_status_history", before_history),
            ("order_items", before_lines),
            ("order_claims", before_claims),
        ):
            rows = await conn.fetch(f"SELECT * FROM {table} ORDER BY id")
            assert len(rows) == len(before)
            for old, new in zip(before, rows, strict=True):
                assert {key: new[key] for key in old.keys()} == dict(old)
        history_fields = await conn.fetch(
            "SELECT actor_name_snapshot,operator_id,operator_name_snapshot FROM order_status_history ORDER BY id"
        )
        assert all(tuple(row) == (None, None, None) for row in history_fields)
        provenance = await conn.fetch(
            "SELECT price_source,price_rule_id,price_rule_version,pricing_revision FROM order_items ORDER BY id"
        )
        assert all(tuple(row) == (None, None, None, None) for row in provenance)
        assert await conn.fetchval("SELECT count(*) FROM sales_performance_adjustments") == 0
        assert await conn.fetchval("SELECT count(*) FROM sales_targets") == 0
        assert (
            await conn.fetch(
                "SELECT access_role_id,permission_code FROM access_role_permissions ORDER BY 1,2"
            )
            == before_grants
        )
        legacy = await conn.fetchrow(
            "SELECT sales_owner_id,sales_attribution_source,business_type_snapshot,business_type_key FROM orders WHERE id=$1",
            order,
        )
        assert tuple(legacy) == (None, "legacy_unknown", None, None)
        assert (
            await conn.fetchval("SELECT sales_owner_id FROM portal_users WHERE id=$1", buyer)
            is None
        )
        assert set(await conn.fetchval("SELECT access_effective_permissions($1)", staff)) == {
            "reports.read"
        }
        # The new grant is understood by the migrated registry. An older binary
        # with the frozen 059 evaluator must fail closed, never broaden access.
        await conn.execute(
            "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES ($1,'reports.export')",
            role,
        )
        assert set(await conn.fetchval("SELECT access_effective_permissions($1)", staff)) == {
            "reports.read",
            "reports.export",
        }
        # Migration 059 is the frozen legacy evaluator; it ships in the image.
        baseline = (backend / "app/migrations/versions/059_staff_access_policy.py").read_text()
        import ast

        tree = ast.parse(baseline)
        registry_sql = next(
            node.value
            for node in ast.walk(tree)
            if isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and "CREATE FUNCTION access_effective_permissions(" in node.value
        ).replace(
            "CREATE FUNCTION access_effective_permissions(",
            "CREATE OR REPLACE FUNCTION access_effective_permissions(",
            1,
        )
        transaction = conn.transaction()
        await transaction.start()
        try:
            await conn.execute(registry_sql)
            assert await conn.fetchval("SELECT access_effective_permissions($1)", staff) is None
        finally:
            await transaction.rollback()
        # This sibling is always dropped; no downgrade of shared schema occurs.
        record_measurement(
            "populated_upgrade",
            {
                "from": "059_staff_access_policy",
                "to": "060_sales_reporting_targets",
                "legacy_facts_preserved": True,
                "restrictive_grants_preserved": True,
                "old_registry_new_grant": "fails closed; old application is incompatible",
            },
        )
    finally:
        if conn is not None:
            await conn.close()
        await admin.execute(f'DROP DATABASE "{name}" WITH (FORCE)')
        await admin.close()

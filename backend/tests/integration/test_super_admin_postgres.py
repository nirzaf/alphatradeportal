import asyncio
from datetime import datetime, timezone

import pytest
from sqlalchemy import text

import httpx

from app.database import async_session, engine
from app.services import outbox_service


pytestmark = pytest.mark.integration
AUTH = {"Authorization": "Bearer super-token"}
STALE_AUTH = {"Authorization": "Bearer stale-super-token"}


@pytest.mark.asyncio
async def test_mutations_require_fresh_step_up_confirmation_and_reason(api_client, monkeypatch):
    async def fake_invoke(*_args):
        return None

    monkeypatch.setattr("app.routers.super_admin.auth_invoke", fake_invoke)
    async with engine.begin() as connection:
        target_id = await connection.scalar(text("""
            INSERT INTO portal_users (business_name,contact_name,email,auth_user_id,role,status,language_preference)
            VALUES ('Target','Target','target@example.test','target-auth','admin','active','en') RETURNING id
        """))

    stale = await api_client.patch(
        f"/api/super-admin/users/{target_id}/status",
        headers=STALE_AUTH,
        json={"status": "suspended", "reason": "Security review required", "confirmation": "target@example.test"},
    )
    assert stale.status_code == 403
    assert stale.json()["detail"] == "SUPER_ADMIN_STEP_UP_REQUIRED"

    mismatch = await api_client.patch(
        f"/api/super-admin/users/{target_id}/status",
        headers=AUTH,
        json={"status": "suspended", "reason": "Security review required", "confirmation": "wrong@example.test"},
    )
    assert mismatch.status_code == 422
    assert mismatch.json()["detail"] == "CONFIRMATION_MISMATCH"

    too_short = await api_client.patch(
        f"/api/super-admin/users/{target_id}/status",
        headers=AUTH,
        json={"status": "suspended", "reason": "short", "confirmation": "target@example.test"},
    )
    assert too_short.status_code == 422

    changed = await api_client.patch(
        f"/api/super-admin/users/{target_id}/status",
        headers=AUTH,
        json={"status": "suspended", "reason": "Security review required", "confirmation": "target@example.test"},
    )
    assert changed.status_code == 200
    async with engine.connect() as connection:
        assert await connection.scalar(text("SELECT status FROM portal_users WHERE id=:id"), {"id": target_id}) == "suspended"
        assert await connection.scalar(text("SELECT count(*) FROM audit_events WHERE event_type='super_admin_user_status_changed'")) == 1


@pytest.mark.asyncio
async def test_bulk_status_is_all_or_nothing_and_uses_one_revocation(api_client, monkeypatch):
    calls: list[list[str]] = []

    async def fake_batch(auth_user_ids):
        calls.append(auth_user_ids)

    monkeypatch.setattr("app.routers.super_admin.revoke_sessions_batch", fake_batch)
    async with engine.begin() as connection:
        ids = (await connection.execute(text("""
            INSERT INTO portal_users (business_name,contact_name,email,auth_user_id,role,status,language_preference)
            VALUES ('One','One','one@example.test','bulk-one','buyer','active','en'),
                   ('Two','Two','two@example.test','bulk-two','buyer','active','en') RETURNING id
        """))).scalars().all()
    response = await api_client.post(
        "/api/super-admin/users/bulk-status",
        headers=AUTH,
        json={"user_ids": ids, "status": "disabled", "reason": "Confirmed policy enforcement", "confirmation": "UPDATE 2 USERS"},
    )
    assert response.status_code == 200
    assert response.json() == {"updated": 2}
    assert calls == [["bulk-one", "bulk-two"]]
    async with engine.connect() as connection:
        assert (await connection.execute(text("SELECT status FROM portal_users WHERE id=ANY(:ids) ORDER BY id"), {"ids": ids})).scalars().all() == ["disabled", "disabled"]


@pytest.mark.asyncio
async def test_concurrent_demotion_preserves_one_active_super_admin(api_client, monkeypatch):
    async def fake_invoke(*_args):
        return None

    monkeypatch.setattr("app.routers.super_admin.auth_invoke", fake_invoke)
    async with engine.begin() as connection:
        targets = (await connection.execute(text("""
            INSERT INTO portal_users (business_name,contact_name,email,auth_user_id,role,status,language_preference)
            VALUES ('Super One','One','super-one@example.test','super-one','super_admin','active','en'),
                   ('Super Two','Two','super-two@example.test','super-two','super_admin','active','en') RETURNING id,email
        """))).mappings().all()

    async def demote(target):
        return await api_client.patch(
            f"/api/super-admin/users/{target['id']}/role",
            headers=AUTH,
            json={"role": "admin", "reason": "Operator access consolidation", "confirmation": target["email"]},
        )

    responses = await asyncio.gather(*(demote(target) for target in targets))
    assert [response.status_code for response in responses] == [200, 200]
    async with engine.connect() as connection:
        assert await connection.scalar(text("SELECT count(*) FROM portal_users WHERE role='super_admin' AND status='active'")) == 1


@pytest.mark.asyncio
async def test_eligible_order_override_commits_inventory_history_notification_outbox_and_audit(api_client):
    async with engine.begin() as connection:
        buyer_id = await connection.scalar(text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'"))
        product_id = await connection.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        order_id = await connection.scalar(text("""
            INSERT INTO orders (order_number,buyer_id,total_amount,status,item_count,business_name,contact_name,currency)
            VALUES ('AT-OVERRIDE-1',:buyer,200,'rejected',1,'Integration Buyer','Buyer','LKR') RETURNING id
        """), {"buyer": buyer_id})
        await connection.execute(text("INSERT INTO order_items (order_id,product_id,quantity,unit_price,fulfilled_quantity) VALUES (:order,:product,2,100,0)"), {"order": order_id, "product": product_id})

    listing = await api_client.get("/api/super-admin/orders", headers=AUTH)
    assert listing.status_code == 200
    assert listing.json()["items"][0]["impact"]["inventory"] == "reserve_stock"
    changed = await api_client.post(
        f"/api/super-admin/orders/{order_id}/override-decision", headers=AUTH,
        json={"decision": "approved", "reason": "Reviewed and approved after escalation", "confirmation": "AT-OVERRIDE-1"},
    )
    assert changed.status_code == 200
    async with engine.connect() as connection:
        assert await connection.scalar(text("SELECT reserved_stock FROM products WHERE id=:id"), {"id": product_id}) == 2
        for table in ("order_status_history", "notifications", "email_outbox", "audit_events"):
            assert await connection.scalar(text(f"SELECT count(*) FROM {table}")) == 1


@pytest.mark.asyncio
async def test_audit_filters_and_csv_escape_formula_cells(api_client):
    async with engine.begin() as connection:
        await connection.execute(text("""
            INSERT INTO audit_events (event_type,actor_id,target_type,target_id,reason,created_at)
            VALUES ('formula_test',1,'user','=IMPORTXML(1)','+danger',:created)
        """), {"created": datetime.now(timezone.utc)})
    filtered = await api_client.get("/api/super-admin/audit-logs?source=business&event_type=formula_test&target=IMPORTXML", headers=AUTH)
    assert filtered.status_code == 200
    assert filtered.json()["totalCount"] == 1
    exported = await api_client.get("/api/super-admin/audit-logs/export?source=business&event_type=formula_test", headers=AUTH)
    assert exported.status_code == 200
    assert "'=IMPORTXML" in exported.text
    assert "'+danger" in exported.text


@pytest.mark.asyncio
async def test_concurrent_outbox_workers_skip_locked_rows(monkeypatch):
    delivered: list[str] = []

    async def fake_send(_template, recipient, _data):
        await asyncio.sleep(0.02)
        delivered.append(recipient)

    monkeypatch.setattr(outbox_service, "send_business_mail", fake_send)
    async with engine.begin() as connection:
        await connection.execute(text("""
            INSERT INTO email_outbox (template,recipient,data,status,retry_count)
            VALUES ('test','one@example.test','{}','pending',0),
                   ('test','two@example.test','{}','pending',0)
        """))

    async def flush():
        async with async_session() as session, session.begin():
            return await outbox_service.flush_pending(session, max_items=2)

    counts = await asyncio.gather(flush(), flush())
    assert sum(counts) == 2
    assert sorted(delivered) == ["one@example.test", "two@example.test"]


@pytest.mark.asyncio
async def test_health_probes_auth_and_storage_independently(api_client, monkeypatch):
    class FakeResponse:
        is_success = True
        status_code = 200

    class FakeClient:
        def __init__(self, *_args, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, url):
            if "minio" in url:
                raise httpx.ReadTimeout("storage timeout")
            return FakeResponse()

    monkeypatch.setattr("app.routers.super_admin.httpx.AsyncClient", FakeClient)
    response = await api_client.get("/api/super-admin/system/health", headers=AUTH)
    assert response.status_code == 200
    assert response.json()["checks"]["auth_service"] == "ok"
    assert response.json()["checks"]["object_storage"] == "timeout"
    assert response.json()["status"] == "degraded"

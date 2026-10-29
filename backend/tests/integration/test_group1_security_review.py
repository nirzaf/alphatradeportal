"""Independent HTTP and real-PostgreSQL regressions for Group 1 security.

Only the public-key lookup is replaced: JWT signatures, normal sessions,
profiles, OTP, permission loading, routes and mutation transactions are real.
"""

import asyncio
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID, uuid4

import httpx
import jwt
import pytest
from app.modules.administration import access_service, staff_service, user_security_service
from app.modules.administration import router as super_admin_router
from app.modules.administration.access_schemas import AccessReplace, VersionedCommand
from app.modules.buyers.models import User
from app.modules.catalog import products_router
from app.modules.orders import router as orders_router
from app.platform.auth import jwt_verifier
from app.platform.auth.admin_client import AuthAdminServiceError
from app.platform.auth.permissions import DEFAULT_PERMISSIONS
from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session, engine
from app.platform.settings.config import settings
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

pytestmark = pytest.mark.integration
REAL_VERIFY = jwt_verifier.verify_access_token
REASON = "Independent security regression verification"
CATALOG_READ = ["inventory.read", "catalog.read"]
METADATA_WRITE = [*CATALOG_READ, "catalog.write"]


@pytest.fixture
def bearer(monkeypatch, reset_database):
    key = Ed25519PrivateKey.generate()
    public = jwt.algorithms.OKPAlgorithm.to_jwk(key.public_key(), as_dict=True)
    public["kid"] = "independent-security-review"

    async def public_key(_kid):
        return public

    monkeypatch.setattr(jwt_verifier, "verify_access_token", REAL_VERIFY)
    monkeypatch.setattr(jwt_verifier.jwks_cache, "get", public_key)

    def headers(subject="integration-admin", session="integration-admin-session", **claims):
        now = int(time.time())
        token = jwt.encode(
            {
                "sub": subject,
                "session_id": session,
                "iat": now,
                "exp": now + 600,
                "iss": settings.auth_jwt_issuer,
                "aud": settings.auth_jwt_audience,
                "role": "admin",
                "mfa": True,
                **claims,
            },
            key,
            algorithm="EdDSA",
            headers={"kid": public["kid"]},
        )
        return {"Authorization": "Bearer " + token}

    return headers


async def role_with(grants, *, subject=None, persona="admin"):
    async with engine.begin() as db:
        key = "review_" + uuid4().hex
        role = await db.scalar(
            text(
                "INSERT INTO access_roles(key,name,normalized_name,base_role) "
                "VALUES (:key,:key,:key,:persona) RETURNING id"
            ),
            {"key": key, "persona": persona},
        )
        for permission in grants:
            await db.execute(
                text(
                    "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:role,:permission)"
                ),
                {"role": role, "permission": permission},
            )
        if subject:
            await db.execute(
                text("UPDATE portal_users SET access_role_id=:role WHERE auth_user_id=:subject"),
                {"role": role, "subject": subject},
            )
    return role


async def product_snapshot():
    async with engine.connect() as db:
        return (
            (
                await db.execute(
                    text(
                        "SELECT id,sku,name,price,old_price,stock,updated_at FROM products WHERE sku='INT-TEA'"
                    )
                )
            )
            .mappings()
            .one()
        )


async def staff_target():
    async with engine.begin() as db:
        return await db.scalar(
            text(
                "INSERT INTO portal_users(business_name,contact_name,role,status) "
                "VALUES ('Synthetic staff','Synthetic staff','catalog_staff','active') RETURNING id"
            )
        )


def super_identity():
    now = int(time.time())
    return {
        "sub": "integration-super",
        "session_id": "integration-super-session",
        "super_admin_elevated": True,
        "super_admin_elevated_at": now,
        "super_admin_elevated_until": now + 86400,
    }


async def actor(db, subject="integration-super"):
    return (await db.execute(select(User).where(User.auth_user_id == subject))).scalar_one()


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/admin/orders",
        "/api/admin/orders",
        "/api/v1/admin/buyers",
        "/api/admin/buyers",
        "/api/v1/admin/products",
        "/api/admin/products",
        "/api/v1/admin/media",
        "/api/v1/admin/claims",
        "/api/v1/admin/staff",
        "/api/v1/admin/reporting/retention",
    ],
)
async def test_no_grants_denies_canonical_and_compatibility_reads(api_client, bearer, path):
    await role_with([], subject="integration-admin")
    response = await api_client.get(path, headers=bearer())
    assert response.status_code == 403, (path, response.text)
    assert response.json()["detail"] == "INSUFFICIENT_PERMISSION"


@pytest.mark.parametrize(
    "method,path,body",
    [
        (
            "POST",
            "/api/v1/admin/catalog",
            {"name": "Denied", "category": "GENERAL HOUSEHOLDS", "price": "100", "stock": 0},
        ),
        (
            "PUT",
            "/api/admin/catalog",
            {"products": [{"name": "Denied", "category": "GENERAL HOUSEHOLDS", "price": "100"}]},
        ),
        (
            "POST",
            "/api/v1/admin/products/bulk-upsert",
            {"products": [{"name": "Denied", "category": "GENERAL HOUSEHOLDS", "price": "100"}]},
        ),
    ],
)
async def test_compatibility_and_bulk_creation_cannot_supply_ungranted_price_or_stock(
    api_client, bearer, method, path, body
):
    await role_with(METADATA_WRITE, subject="integration-admin")
    response = await api_client.request(method, path, headers=bearer(), json=body)
    assert response.status_code == 403, response.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM products")) == 1
        assert (
            await db.scalar(text("SELECT count(*) FROM audit_events WHERE target_type='product'"))
            == 0
        )


async def test_metadata_patch_allows_unchanged_price_but_put_default_stock_requires_adjust(
    api_client, bearer
):
    await role_with(METADATA_WRITE, subject="integration-admin")
    before = await product_snapshot()
    changed = await api_client.patch(
        f"/api/v1/admin/products/{before['id']}",
        headers=bearer(),
        json={
            "expected_updated_at": before["updated_at"].isoformat(),
            "name": "Allowed metadata",
            "price": str(before["price"]),
        },
    )
    assert changed.status_code == 200, changed.text
    after = await product_snapshot()
    assert after["name"] == "Allowed metadata" and after["price"] == before["price"]
    denied = await api_client.put(
        f"/api/v1/admin/products/{after['id']}",
        headers=bearer(),
        json={
            "expected_updated_at": after["updated_at"].isoformat(),
            "name": "Denied replacement",
            "description": "A synthetic replacement product description for authorization testing.",
            "category": "GENERAL HOUSEHOLDS",
            "price": str(after["price"]),
        },
    )
    assert denied.status_code == 403, denied.text
    final = await product_snapshot()
    assert (final["name"], final["stock"], final["updated_at"]) == (
        after["name"],
        after["stock"],
        after["updated_at"],
    )


async def test_bulk_is_atomic_when_one_row_contains_an_ungranted_effective_change(
    api_client, bearer
):
    await role_with(METADATA_WRITE, subject="integration-admin")
    before = await product_snapshot()
    response = await api_client.post(
        "/api/v1/admin/products/bulk-upsert",
        headers=bearer(),
        json={
            "products": [
                {
                    "sku": before["sku"],
                    "name": "Must remain unchanged",
                    "category": "GENERAL HOUSEHOLDS",
                    "price": str(before["price"]),
                    "expected_updated_at": before["updated_at"].isoformat(),
                },
                {
                    "name": "New unauthorized commercial basis",
                    "category": "GENERAL HOUSEHOLDS",
                    "price": "200",
                },
            ]
        },
    )
    assert response.status_code == 403, response.text
    assert (await product_snapshot())["name"] == before["name"]
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM products")) == 1
        assert (
            await db.scalar(text("SELECT count(*) FROM audit_events WHERE target_type='product'"))
            == 0
        )


async def seed_invoice_order():
    async with engine.begin() as db:
        asset = await db.scalar(
            text(
                "INSERT INTO media_assets(object_key,filename,public_url,mime_type,size_bytes,status,enhancement_status) "
                "VALUES ('invoices/security-review.pdf','security-review.pdf','/synthetic-invoice','application/pdf',16,'active','not_started') RETURNING id"
            )
        )
        return await db.scalar(
            text(
                "INSERT INTO orders(order_number,buyer_id,total_amount,status,item_count,currency,invoice_asset_id,invoice_generated_at,invoice_version) "
                "SELECT 'REVIEW-INVOICE',id,100,'approved',0,'LKR',:asset,NOW(),1 FROM portal_users WHERE auth_user_id='integration-buyer' RETURNING id"
            ),
            {"asset": asset},
        )


async def test_invoice_bearer_path_requires_orders_permission_then_allows_real_grant(
    api_client, bearer, monkeypatch
):
    await seed_invoice_order()
    role = await role_with(["reports.read"], subject="integration-admin")
    rendered = []

    async def pdf(_db, order):
        rendered.append(order.id)
        return b"%PDF-synthetic-security-review"

    monkeypatch.setattr(orders_router, "_invoice_pdf_bytes", pdf)
    response = await api_client.get("/api/v1/orders/REVIEW-INVOICE/invoice", headers=bearer())
    assert response.status_code == 403, response.text
    assert rendered == []
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:role,'orders.read')"
            ),
            {"role": role},
        )
    response = await api_client.get("/api/v1/orders/REVIEW-INVOICE/invoice", headers=bearer())
    assert response.status_code == 200 and response.content.startswith(b"%PDF")
    assert len(rendered) == 1


async def test_reports_only_bootstrap_does_not_leak_existing_order_or_customer_rows(
    api_client, bearer
):
    await seed_invoice_order()
    await role_with(["reports.read"], subject="integration-admin")
    response = await api_client.get("/api/portal", headers=bearer())
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["stats"]["totalOrders"] == 1
    assert body["orders"] == [] and body["userRetention"] == [] and body["categories"] == []
    assert "REVIEW-INVOICE" not in response.text and "buyer@example.com" not in response.text


async def test_notification_payload_never_reveals_revoked_order_capability(api_client, bearer):
    await role_with(["reports.read"], subject="integration-admin")
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO notifications(user_id,type,title,body,entity_type,entity_id,variables_json) "
                "SELECT id,'order_submitted','Sensitive buyer order','Synthetic buyer confidential reference',"
                "'order','REVIEW-SECRET',CAST(:variables AS json) FROM portal_users WHERE auth_user_id='integration-admin'"
            ),
            {"variables": '{"orderNumber":"REVIEW-SECRET","buyerName":"Private buyer"}'},
        )
    response = await api_client.get("/api/v1/notifications", headers=bearer())
    assert response.status_code in {200, 403}, response.text
    assert "REVIEW-SECRET" not in response.text
    assert "Sensitive buyer order" not in response.text
    assert "Private buyer" not in response.text


async def test_stream_emits_only_opaque_invalidations_and_rejects_revoked_reconnect(
    api_client, bearer, monkeypatch
):
    from app.modules.notifications import router as notifications

    await role_with(["reports.read"], subject="integration-admin")
    original = notifications._notification_stream
    emitted = []

    class ConnectedRequest:
        async def is_disconnected(self):
            return False

    async def bounded_stream(request, *, user_id, max_lifetime_seconds, **context):
        stream = original(ConnectedRequest(), user_id=user_id, max_lifetime_seconds=10, **context)
        try:
            emitted.append(await anext(stream))
            yield emitted[-1]
            async with engine.begin() as db:
                await db.execute(
                    text("DELETE FROM auth_sessions WHERE id='integration-admin-session'")
                )
            # A wake-up is safe only while it contains no protected content.
            notifications.notification_broker.publish(user_id)
            try:
                item = await asyncio.wait_for(anext(stream), timeout=2)
            except StopAsyncIteration:
                return
            emitted.append(item)
            yield item
        finally:
            await stream.aclose()

    monkeypatch.setattr(notifications, "_notification_stream", bounded_stream)
    response = await api_client.get("/api/v1/notifications/stream", headers=bearer())
    assert response.status_code == 200, response.text
    assert emitted[0] == ": connected\n\n"
    assert all(item == "event: notification.changed\ndata: {}\n\n" for item in emitted[1:])
    reconnect = await api_client.get("/api/v1/notifications/stream", headers=bearer())
    assert reconnect.status_code == 401, reconnect.text


async def test_reports_only_retention_cannot_return_raw_customer_details(api_client, bearer):
    await role_with(["reports.read"], subject="integration-admin")
    response = await api_client.get("/api/v1/admin/reporting/retention", headers=bearer())
    assert response.status_code in {200, 403}, response.text
    if response.status_code == 200:
        assert response.json()["users"] == []
    assert "Integration Buyer" not in response.text and "buyer@example.com" not in response.text


async def wait_for_advisory_waiter(min_count=1):
    async def waiting():
        while True:
            async with engine.connect() as db:
                count = await db.scalar(
                    text(
                        "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted "
                        "AND database=(SELECT oid FROM pg_database WHERE datname=current_database())"
                    )
                )
            if count >= min_count:
                return
            await asyncio.sleep(0.01)

    await asyncio.wait_for(waiting(), timeout=5)


async def test_committed_revocation_precedes_waiting_http_mutation(api_client, bearer):
    role = await role_with(METADATA_WRITE, subject="integration-admin")
    before = await product_snapshot()
    pending = None
    try:
        async with async_session() as writer:
            await policy_lock(writer, exclusive=True)
            await writer.execute(
                text(
                    "DELETE FROM access_role_permissions WHERE access_role_id=:role AND permission_code='catalog.write'"
                ),
                {"role": role},
            )
            pending = asyncio.create_task(
                api_client.patch(
                    f"/api/v1/admin/products/{before['id']}",
                    headers=bearer(),
                    json={
                        "name": "Revoked while waiting",
                        "expected_updated_at": before["updated_at"].isoformat(),
                    },
                )
            )
            await wait_for_advisory_waiter()
            assert not pending.done()
            await writer.commit()
        response = await asyncio.wait_for(pending, timeout=5)
        assert response.status_code == 403, response.text
        assert (await product_snapshot())["name"] == before["name"]
    finally:
        if pending is not None and not pending.done():
            pending.cancel()
            await asyncio.gather(pending, return_exceptions=True)


async def test_authorized_write_commits_before_waiting_revocation(api_client, bearer, monkeypatch):
    role = await role_with(METADATA_WRITE, subject="integration-admin")
    before = await product_snapshot()
    authorized = asyncio.Event()
    release = asyncio.Event()
    original = products_router.authorize_product_changes

    async def pause_after_authorizing(*args, **kwargs):
        await original(*args, **kwargs)
        authorized.set()
        await asyncio.wait_for(release.wait(), timeout=5)

    monkeypatch.setattr(products_router, "authorize_product_changes", pause_after_authorizing)

    async def revoke():
        async with async_session() as db:
            async with db.begin():
                await policy_lock(db, exclusive=True)
                await db.execute(
                    text(
                        "DELETE FROM access_role_permissions WHERE access_role_id=:role AND permission_code='catalog.write'"
                    ),
                    {"role": role},
                )

    pending = asyncio.create_task(
        api_client.patch(
            f"/api/v1/admin/products/{before['id']}",
            headers=bearer(),
            json={
                "name": "Committed before revocation",
                "expected_updated_at": before["updated_at"].isoformat(),
            },
        )
    )
    revocation = None
    try:
        await asyncio.wait_for(authorized.wait(), timeout=5)
        revocation = asyncio.create_task(revoke())
        await wait_for_advisory_waiter()
        assert not revocation.done()
        release.set()
        response = await asyncio.wait_for(pending, timeout=5)
        await asyncio.wait_for(revocation, timeout=5)
        assert response.status_code == 200, response.text
        after = await product_snapshot()
        assert after["name"] == "Committed before revocation"
        denied = await api_client.patch(
            f"/api/v1/admin/products/{after['id']}",
            headers=bearer(),
            json={
                "name": "Too late",
                "expected_updated_at": after["updated_at"].isoformat(),
            },
        )
        assert denied.status_code == 403, denied.text
    finally:
        release.set()
        for task in [pending, revocation]:
            if task is not None and not task.done():
                task.cancel()
        await asyncio.gather(
            *[task for task in [pending, revocation] if task is not None], return_exceptions=True
        )


@pytest.mark.parametrize("operation", ["assignment", "lifecycle"])
async def test_audit_flush_failure_rolls_back_assignment_overrides_status_and_cutoff(
    operation, monkeypatch
):
    target_id = await staff_target()
    role = await role_with(CATALOG_READ, persona="catalog_staff")
    async with engine.connect() as db:
        before = (
            (
                await db.execute(
                    text(
                        "SELECT access_role_id,access_version,status,sessions_valid_after FROM portal_users WHERE id=:id"
                    ),
                    {"id": target_id},
                )
            )
            .mappings()
            .one()
        )

    owner = access_service if operation == "assignment" else staff_service
    real_record = owner.record_event

    async def failing_audit(db, **kwargs):
        # The audit INSERT itself fails in PostgreSQL (varchar(80)), after
        # assignment/override/status work has already been staged or flushed.
        await real_record(db, **(kwargs | {"event_type": "x" * 81}))
        await db.flush()

    monkeypatch.setattr(owner, "record_event", failing_audit)
    with pytest.raises(DBAPIError, match="value too long"):
        async with async_session() as db:
            async with db.begin():
                current_actor = await actor(db)
                if operation == "assignment":
                    await access_service.replace_user_access(
                        db,
                        current_actor,
                        super_identity(),
                        target_id,
                        AccessReplace(
                            expected_version=1,
                            access_role_id=role,
                            overrides=[
                                {
                                    "permission": "catalog.write",
                                    "effect": "allow",
                                    "reason": REASON,
                                }
                            ],
                            reason=REASON,
                        ),
                        None,
                        staff_only=False,
                    )
                else:
                    await staff_service.transition_staff_account(
                        db,
                        current_actor,
                        super_identity(),
                        target_id,
                        status="disabled",
                        expected_version=1,
                        reason=REASON,
                        request_id=None,
                    )
    async with engine.connect() as db:
        after = (
            (
                await db.execute(
                    text(
                        "SELECT access_role_id,access_version,status,sessions_valid_after FROM portal_users WHERE id=:id"
                    ),
                    {"id": target_id},
                )
            )
            .mappings()
            .one()
        )
        assert dict(after) == dict(before)
        assert (
            await db.scalar(
                text("SELECT count(*) FROM user_permission_overrides WHERE user_id=:id"),
                {"id": target_id},
            )
            == 0
        )
        assert await db.scalar(text("SELECT count(*) FROM audit_events")) == 0


async def test_archive_racing_assignment_never_leaves_an_archived_assigned_role():
    target_id = await staff_target()
    role_id = await role_with(CATALOG_READ, persona="catalog_staff")

    async def assign():
        async with async_session() as db:
            async with db.begin():
                await access_service.replace_user_access(
                    db,
                    await actor(db),
                    super_identity(),
                    target_id,
                    AccessReplace(
                        expected_version=1, access_role_id=role_id, overrides=[], reason=REASON
                    ),
                    None,
                    staff_only=False,
                )
        return "assigned"

    async def archive():
        async with async_session() as db:
            async with db.begin():
                await access_service.edit_access_role(
                    db,
                    await actor(db),
                    super_identity(),
                    role_id,
                    VersionedCommand(expected_version=1, reason=REASON),
                    None,
                    archive=True,
                )
        return "archived"

    results = await asyncio.wait_for(
        asyncio.gather(assign(), archive(), return_exceptions=True), timeout=8
    )
    assert sum(result in ("assigned", "archived") for result in results) == 1, results
    errors = [result for result in results if isinstance(result, HTTPException)]
    assert len(errors) == 1 and errors[0].detail in {
        "ACCESS_ROLE_IN_USE",
        "INVALID_PERMISSION_SET",
    }, results
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM portal_users u JOIN access_roles r ON r.id=u.access_role_id "
                    "WHERE r.archived_at IS NOT NULL"
                )
            )
            == 0
        )
        assert await db.scalar(text("SELECT count(*) FROM audit_events")) == 1


async def test_directory_grant_omits_session_and_activity_sections_without_bridge_calls(
    api_client, bearer, monkeypatch
):
    target_id = await staff_target()
    await role_with(["staff.read"], subject="integration-admin")

    async def forbidden_http(*args, **kwargs):
        raise AssertionError("Directory-only authority must never query auth sessions")

    monkeypatch.setattr(user_security_service, "get_http_client", forbidden_http)
    response = await api_client.get(f"/api/v1/admin/staff/{target_id}/security", headers=bearer())
    assert response.status_code == 200, response.text
    body = response.json()
    assert (
        body["sessions_availability"] == "not_authorized" and body["active_session_count"] is None
    )
    assert body["activity_availability"] == "not_authorized" and body["audited_actions_30d"] is None
    for suffix in ["sessions", "activity"]:
        denied = await api_client.get(f"/api/v1/admin/staff/{target_id}/{suffix}", headers=bearer())
        assert denied.status_code == 403, denied.text


async def test_session_bridge_closes_read_transaction_before_http_and_keeps_scope_server_owned(
    api_client, bearer, monkeypatch
):
    requests = []
    original = user_security_service.session_bridge

    async def observing_bridge(db, **kwargs):
        # own_profile's real SELECT must have opened the read transaction.
        assert db.in_transaction()

        async def receive(request):
            assert not db.in_transaction(), "Read transaction retained across remote auth request"
            assert not db.new and not db.dirty and not db.deleted
            requests.append(json.loads(request.content))
            return httpx.Response(
                200,
                json={
                    "items": [],
                    "total": 0,
                    "active_session_count": 0,
                    "as_of": datetime.now(timezone.utc).isoformat(),
                    "page": 1,
                    "limit": 25,
                },
            )

        async with httpx.AsyncClient(transport=httpx.MockTransport(receive)) as client:

            async def transport(*args, **transport_kwargs):
                return client

            monkeypatch.setattr(user_security_service, "get_http_client", transport)
            return await original(db, **kwargs)

    # Route still runs its actual JWT/session/ownership checks and bridge logic.
    from app.modules.administration import user_security_router

    monkeypatch.setattr(user_security_router, "session_bridge", observing_bridge)
    response = await api_client.get("/api/v1/users/me/sessions", headers=bearer())
    assert response.status_code == 200, response.text
    assert len(requests) == 1
    async with engine.connect() as db:
        actor_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    assert requests[0] == {
        "actorId": actor_id,
        "actorSessionId": "integration-admin-session",
        "currentSessionId": "integration-admin-session",
        "scope": "self",
        "page": 1,
        "limit": 25,
    }


@pytest.mark.parametrize("mode", ["timeout", "malformed", "extra_secret"])
@pytest.mark.parametrize("operation", ["list", "revoke"])
async def test_session_bridge_outage_or_unsafe_dto_never_becomes_empty_success(
    api_client, bearer, monkeypatch, mode, operation
):
    async def receive(request):
        if mode == "timeout":
            raise httpx.ReadTimeout("Synthetic timeout", request=request)
        body = {
            "items": [],
            "total": 0,
            "active_session_count": 0,
            "as_of": datetime.now(timezone.utc).isoformat(),
            "page": 1,
            "limit": 25,
        }
        if operation == "revoke":
            body = {
                "outcome": "success",
                "revoked_count": 1,
                "current_session_revoked": False,
                "cutoff": datetime.now(timezone.utc).isoformat(),
                "operation_id": str(uuid4()),
            }
        if mode == "malformed":
            body.pop("as_of" if operation == "list" else "cutoff")
        else:
            body["token"] = "SYNTHETIC-SECRET-MUST-NOT-LEAK"
        return httpx.Response(200, json=body)

    async with httpx.AsyncClient(transport=httpx.MockTransport(receive)) as client:

        async def transport(*args, **kwargs):
            return client

        monkeypatch.setattr(user_security_service, "get_http_client", transport)
        response = (
            await api_client.get("/api/v1/users/me/sessions", headers=bearer())
            if operation == "list"
            else await api_client.post(
                "/api/v1/users/me/sessions/revoke-others",
                headers=bearer(),
                json={"operation_id": str(uuid4())},
            )
        )
    assert response.status_code == 503, response.text
    assert response.json()["detail"] == (
        "AUTH_SESSION_UNAVAILABLE" if operation == "list" else "AUTH_SESSION_OUTCOME_UNCONFIRMED"
    )
    assert "SYNTHETIC-SECRET" not in response.text


async def test_activity_counts_actor_allowlist_and_period_and_hides_arbitrary_metadata(
    api_client, bearer
):
    target_id = await staff_target()
    await role_with(["staff.read", "staff.audit.read"], subject="integration-admin")
    async with engine.begin() as db:
        admin_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        now = datetime.now(timezone.utc)
        rows = [
            (target_id, "product_updated", "product", "999", now),
            (admin_id, "product_updated", "portal_user", str(target_id), now),
            (target_id, "heartbeat", "portal_user", str(target_id), now),
            (target_id, "product_updated", "product", "999", now - timedelta(days=31)),
            (target_id, "product_updated", "product", "999", now + timedelta(days=1)),
            (admin_id, "user_access_replaced", "portal_user", str(target_id), now),
            (admin_id, "user_access_replaced", "portal_user", str(admin_id), now),
        ]
        for actor_id, event, target_type, target, created in rows:
            await db.execute(
                text(
                    "INSERT INTO audit_events(actor_id,event_type,target_type,target_id,new_values,created_at) "
                    "VALUES (:actor,:event,:type,:target,CAST(:metadata AS json),:created)"
                ),
                {
                    "actor": actor_id,
                    "event": event,
                    "type": target_type,
                    "target": target,
                    "created": created,
                    "metadata": '{"private":"SYNTHETIC-AUDIT-SECRET"}',
                },
            )
        await db.execute(
            text(
                "INSERT INTO auth_audit_logs(actor_user_id,portal_user_id,event_type,outcome,metadata) "
                "VALUES (:actor,:target,'session_command','success',CAST(:metadata AS json))"
            ),
            {
                "actor": admin_id,
                "target": target_id,
                "metadata": '{"token":"SYNTHETIC-AUDIT-SECRET"}',
            },
        )
    summary = await api_client.get(f"/api/v1/admin/staff/{target_id}/security", headers=bearer())
    assert summary.status_code == 200, summary.text
    assert summary.json()["audited_actions_30d"] == 1
    events = await api_client.get(f"/api/v1/admin/staff/{target_id}/activity", headers=bearer())
    assert events.status_code == 200, events.text
    body = events.json()
    assert body["total"] == 2
    assert {item["event_type"] for item in body["items"]} == {
        "user_access_replaced",
        "session_command",
    }
    assert all(
        item["target_id"] == target_id and item["actor_id"] == admin_id for item in body["items"]
    )
    assert "SYNTHETIC-AUDIT-SECRET" not in events.text


@pytest.mark.parametrize(
    "method,path,body",
    [
        ("GET", "/users/me/security", None),
        ("GET", "/users/me/sessions", None),
        ("GET", "/users/me/activity", None),
        ("POST", "/users/me/sessions/revoke-others", {"operation_id": str(uuid4())}),
        ("GET", "/admin/staff/{target}/security", None),
        ("GET", "/admin/staff/{target}/sessions", None),
        ("GET", "/admin/staff/{target}/activity", None),
        (
            "PUT",
            "/admin/staff/{target}/access",
            {"expected_version": 1, "access_role_id": 1, "overrides": [], "reason": REASON},
        ),
        (
            "POST",
            "/admin/staff/{target}/lifecycle",
            {"expected_version": 1, "status": "disabled", "reason": REASON},
        ),
    ],
)
async def test_valid_support_grant_cannot_call_new_security_operations(
    api_client, bearer, method, path, body
):
    target_id = await staff_target()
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
                "INSERT INTO auth_verifications(id,identifier,value,expires_at,created_at,updated_at) "
                "VALUES (:id,:identifier,:value,NOW()+INTERVAL '10 minutes',NOW(),NOW())"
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
    auth = bearer(
        support_session_id=grant,
        support_actor_id=ids["integration-super"],
        support_target_id=ids["integration-admin"],
        support_role="admin",
        super_admin_elevated=False,
    )
    # Establish that the signed grant itself is accepted; denial below must be
    # the security restriction, rather than invalid identity/setup.
    baseline = await api_client.get("/api/v1/users/me/access", headers=auth)
    assert baseline.status_code == 200, baseline.text
    response = await api_client.request(
        method, "/api/v1" + path.format(target=target_id), headers=auth, json=body
    )
    assert response.status_code == 403, response.text
    assert response.json()["detail"] == "SUPPORT_SECURITY_ACTION_FORBIDDEN"
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT status FROM portal_users WHERE id=:id"), {"id": target_id})
            == "active"
        )
        assert await db.scalar(text("SELECT count(*) FROM audit_events")) == 0


async def test_delegation_rechecks_actor_grant_after_waiting_for_security_lock(api_client, bearer):
    target_id = await staff_target()
    role_id = await role_with(CATALOG_READ, persona="catalog_staff")
    actor_role = await role_with(
        ["staff.read", "staff.manage", *CATALOG_READ], subject="integration-admin"
    )
    pending = None
    try:
        async with async_session() as writer:
            await policy_lock(writer, exclusive=True)
            await writer.execute(
                text(
                    "DELETE FROM access_role_permissions WHERE access_role_id=:role AND permission_code='staff.manage'"
                ),
                {"role": actor_role},
            )
            pending = asyncio.create_task(
                api_client.put(
                    f"/api/v1/admin/staff/{target_id}/access",
                    headers=bearer(),
                    json={
                        "expected_version": 1,
                        "access_role_id": role_id,
                        "overrides": [],
                        "reason": REASON,
                    },
                )
            )
            await wait_for_advisory_waiter()
            assert not pending.done()
            await writer.commit()
        response = await asyncio.wait_for(pending, timeout=5)
        assert response.status_code == 403, response.text
        async with engine.connect() as db:
            state = (
                await db.execute(
                    text("SELECT access_version,access_role_id FROM portal_users WHERE id=:id"),
                    {"id": target_id},
                )
            ).one()
            assert state.access_version == 1 and state.access_role_id != role_id
            assert await db.scalar(text("SELECT count(*) FROM audit_events")) == 0
    finally:
        if pending is not None and not pending.done():
            pending.cancel()
            await asyncio.gather(pending, return_exceptions=True)


async def test_stale_admin_otp_denies_lifecycle_without_advancing_cutoff(api_client, bearer):
    target_id = await staff_target()
    await role_with(["staff.read", "staff.manage"], subject="integration-admin")
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE auth_sessions SET \"mfaVerifiedAt\"=NOW()-INTERVAL '16 minutes' WHERE id='integration-admin-session'"
            )
        )
    response = await api_client.post(
        f"/api/v1/admin/staff/{target_id}/lifecycle",
        headers=bearer(),
        json={
            "expected_version": 1,
            "status": "disabled",
            "reason": REASON,
        },
    )
    assert response.status_code == 403 and response.json()["detail"] == "ADMIN_STEP_UP_REQUIRED", (
        response.text
    )
    async with engine.connect() as db:
        state = (
            await db.execute(
                text(
                    "SELECT status,access_version,sessions_valid_after FROM portal_users WHERE id=:id"
                ),
                {"id": target_id},
            )
        ).one()
        assert (state.status, state.access_version, state.sessions_valid_after) == (
            "active",
            1,
            None,
        )
        assert await db.scalar(text("SELECT count(*) FROM audit_events")) == 0


async def fresh_super_headers(bearer):
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE auth_sessions SET \"superAdminVerifiedAt\"=NOW() WHERE id='integration-super-session'"
            )
        )
    return bearer(
        "integration-super",
        "integration-super-session",
        role="super_admin",
        **{key: value for key, value in super_identity().items() if key.startswith("super_admin_")},
    )


async def test_existing_super_status_path_does_not_revive_old_staff_session_after_cleanup_failure(
    api_client, bearer, monkeypatch
):
    async def unavailable(*args, **kwargs):
        raise AuthAdminServiceError("Synthetic cleanup unavailable")

    monkeypatch.setattr(super_admin_router, "auth_invoke", unavailable)
    auth = await fresh_super_headers(bearer)
    async with engine.connect() as db:
        target_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    for status in ["disabled", "active"]:
        response = await api_client.patch(
            f"/api/v1/super-admin/users/{target_id}/status",
            headers=auth,
            json={
                "status": status,
                "reason": REASON,
                "confirmation": f"USER {target_id}",
            },
        )
        assert response.status_code == 200, response.text
    # The same pre-restriction JWT must not revive when remote cleanup failed.
    response = await api_client.get("/api/v1/admin/buyers", headers=bearer())
    assert response.status_code == 401, response.text
    async with engine.connect() as db:
        cutoff = await db.scalar(
            text("SELECT sessions_valid_after FROM portal_users WHERE id=:id"), {"id": target_id}
        )
        assert cutoff is not None


async def test_existing_super_role_path_clears_staff_assignment_and_commits_before_cleanup(
    api_client, bearer, monkeypatch
):
    observations = []
    async with engine.connect() as db:
        target_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )

    async def cleanup(*args, **kwargs):
        async with engine.connect() as connection:
            state = (
                (
                    await connection.execute(
                        text(
                            "SELECT role,access_role_id,sessions_valid_after FROM portal_users WHERE id=:id"
                        ),
                        {"id": target_id},
                    )
                )
                .mappings()
                .one()
            )
            observations.append(dict(state))

    monkeypatch.setattr(super_admin_router, "auth_invoke", cleanup)
    response = await api_client.patch(
        f"/api/v1/super-admin/users/{target_id}/role",
        headers=await fresh_super_headers(bearer),
        json={
            "role": "super_admin",
            "reason": REASON,
            "confirmation": f"USER {target_id}",
        },
    )
    assert response.status_code == 200, response.text
    assert observations and all(
        state["role"] == "super_admin"
        and state["access_role_id"] is None
        and state["sessions_valid_after"] is not None
        for state in observations
    )
    async with engine.connect() as db:
        state = (
            await db.execute(
                text(
                    "SELECT role,access_role_id,sessions_valid_after FROM portal_users WHERE id=:id"
                ),
                {"id": target_id},
            )
        ).one()
        assert (
            state.role == "super_admin"
            and state.access_role_id is None
            and state.sessions_valid_after is not None
        )


async def second_super_admin(bearer):
    subject, session_id = "review-second-super", "review-second-super-session"
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES (:subject,'Second Super','second-super@example.test',true)"
            ),
            {"subject": subject},
        )
        user_id = await db.scalar(
            text(
                "INSERT INTO portal_users(auth_user_id,business_name,contact_name,role,status) "
                "VALUES (:subject,'Second Super','Second Super','super_admin','active') RETURNING id"
            ),
            {"subject": subject},
        )
        await db.execute(
            text(
                'INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,"superAdminVerifiedAt") '
                "VALUES (:session,:subject,'synthetic-second-super-cookie',NOW()+INTERVAL '1 day',NOW(),NOW())"
            ),
            {"session": session_id, "subject": subject},
        )
    return user_id, bearer(
        subject,
        session_id,
        role="super_admin",
        **{key: value for key, value in super_identity().items() if key.startswith("super_admin_")},
    )


@pytest.mark.parametrize(
    "left_action,right_action",
    [
        ("status", "status"),
        ("role", "role"),
        ("status", "role"),
        ("role", "status"),
    ],
)
async def test_opposite_super_admin_changes_preserve_last_active_authority_under_concurrency(
    api_client, bearer, monkeypatch, left_action, right_action
):
    first_auth = await fresh_super_headers(bearer)
    second_id, second_auth = await second_super_admin(bearer)
    async with engine.connect() as db:
        first_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
    cleanup = []

    async def observe_committed_cleanup(auth_user_id, action, *, payload):
        # This transport seam cannot authorize the business mutation. Its own
        # connection proves cleanup sees the committed target and audit, while
        # the crossed request is free to acquire its user rows in sorted order.
        assert action == "revoke-sessions" and payload.get("cutoff")
        async with engine.connect() as db:
            target = (
                (
                    await db.execute(
                        text(
                            "SELECT id,role,status,sessions_valid_after FROM portal_users WHERE auth_user_id=:subject"
                        ),
                        {"subject": auth_user_id},
                    )
                )
                .mappings()
                .one()
            )
            assert target["sessions_valid_after"] is not None
            assert target["role"] != "super_admin" or target["status"] != "active"
            count = await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE target_type='portal_user' AND target_id=:target "
                    "AND event_type IN ('super_admin_role_changed','super_admin_user_status_changed')"
                ),
                {"target": str(target["id"])},
            )
            assert count == 1
        cleanup.append(auth_user_id)

    monkeypatch.setattr(super_admin_router, "auth_invoke", observe_committed_cleanup)

    async def change(auth, target_id, action):
        body = {"reason": REASON, "confirmation": f"USER {target_id}"}
        body["status" if action == "status" else "role"] = (
            "disabled" if action == "status" else "admin"
        )
        return await api_client.patch(
            f"/api/v1/super-admin/users/{target_id}/{action}", headers=auth, json=body
        )

    tasks = []
    try:
        async with async_session() as blocker:
            await policy_lock(blocker, exclusive=True)
            tasks = [
                asyncio.create_task(change(first_auth, second_id, left_action)),
                asyncio.create_task(change(second_auth, first_id, right_action)),
            ]
            # Both requests must have passed their initial live-identity gates
            # and reached the contended write boundary before either commits.
            await wait_for_advisory_waiter(min_count=2)
            assert not any(task.done() for task in tasks)
            await blocker.commit()
        results = await asyncio.wait_for(asyncio.gather(*tasks), timeout=8)
        assert sorted(response.status_code == 200 for response in results) == [False, True], [
            response.text for response in results
        ]
        rejected = next(response for response in results if response.status_code != 200)
        assert rejected.status_code in {401, 403, 409}, rejected.text
        assert len(cleanup) == 1
        async with engine.connect() as db:
            assert (
                await db.scalar(
                    text(
                        "SELECT count(*) FROM portal_users WHERE role='super_admin' AND status='active'"
                    )
                )
                == 1
            )
            assert (
                await db.scalar(
                    text(
                        "SELECT count(*) FROM audit_events WHERE event_type IN ('super_admin_role_changed','super_admin_user_status_changed')"
                    )
                )
                == 1
            )
            assert (
                await db.scalar(
                    text(
                        "SELECT count(*) FROM portal_users u LEFT JOIN access_roles r ON r.id=u.access_role_id "
                        "WHERE (u.role='super_admin' AND u.access_role_id IS NOT NULL) OR "
                        "(u.role='admin' AND (r.id IS NULL OR r.base_role<>'admin'))"
                    )
                )
                == 0
            )
    finally:
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


@pytest.mark.parametrize("action,value", [("status", "disabled"), ("role", "admin")])
async def test_last_active_super_admin_cannot_remove_own_authority_even_with_concurrent_requests(
    api_client, bearer, action, value
):
    auth = await fresh_super_headers(bearer)
    async with engine.connect() as db:
        user_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
    body = {action: value, "reason": REASON, "confirmation": f"USER {user_id}"}
    results = await asyncio.wait_for(
        asyncio.gather(
            *[
                api_client.patch(
                    f"/api/v1/super-admin/users/{user_id}/{action}", headers=auth, json=body
                )
                for _ in range(2)
            ]
        ),
        timeout=8,
    )
    assert all(
        response.status_code == 409
        and response.json()["detail"] == "SUPER_ADMIN_SELF_ACTION_FORBIDDEN"
        for response in results
    ), [response.text for response in results]
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM portal_users WHERE role='super_admin' AND status='active'"
                )
            )
            == 1
        )
        assert await db.scalar(text("SELECT count(*) FROM audit_events")) == 0


def isolated_backend_directory():
    import app as app_package

    # Source layout: backend/app + backend/alembic.ini. Packaged image layout:
    # /code/app + /code/alembic.ini, while tests live in /code/backend/tests.
    # The application package owns migration configuration in both layouts.
    backend = Path(app_package.__file__).resolve().parent.parent
    assert (backend / "alembic.ini").is_file(), (
        f"Missing owned Alembic configuration: {backend / 'alembic.ini'}"
    )
    return backend


def isolated_cli_diagnostics(code, stdout, stderr):
    return f"Isolated CLI exited {code}\nstdout (tail):\n{stdout[-3000:]}\nstderr (tail):\n{stderr[-3000:]}"


async def run_isolated_module(database_url, *arguments):
    """Run a real repository CLI with an explicit additional-database target."""
    backend = isolated_backend_directory()
    child_environment = os.environ | {
        "ENVIRONMENT": "test",
        "DATABASE_URL": database_url,
        "TEST_DATABASE_URL": database_url,
        "PYTHONPATH": str(backend),
    }
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-m",
        *arguments,
        cwd=backend,
        env=child_environment,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout, stderr = await asyncio.wait_for(process.communicate(), timeout=45)
    except BaseException:
        process.kill()
        await process.communicate()
        raise
    return process.returncode, stdout.decode(), stderr.decode()


@pytest.fixture
async def populated_058_upgrade_database():
    """Create, populate, upgrade, and drop an ADDITIONAL disposable database.

    No downgrade, stamping, trigger bypass, or schema operation ever targets the
    ordinary integration database. Guard against accidental non-test execution.
    """
    assert os.environ.get("ENVIRONMENT") == "test"
    assert os.environ.get("TEST_DATABASE_URL") == settings.database_url
    assert engine.url.database == "alphatrade_test"
    database_name = "g1_review_" + uuid4().hex
    assert database_name.startswith("g1_review_") and database_name.isidentifier()
    url = engine.url.set(database=database_name)
    admin_engine = create_async_engine(engine.url, isolation_level="AUTOCOMMIT", poolclass=NullPool)
    isolated = create_async_engine(url, poolclass=NullPool)
    created = False
    try:
        async with admin_engine.connect() as db:
            await db.execute(text(f'CREATE DATABASE "{database_name}"'))
        created = True
        code, stdout, stderr = await run_isolated_module(
            url.render_as_string(hide_password=False),
            "alembic",
            "-c",
            "alembic.ini",
            "upgrade",
            "058_explicit_fulfillment",
        )
        assert code == 0, isolated_cli_diagnostics(code, stdout, stderr)
        async with isolated.begin() as db:
            await db.execute(
                text(
                    "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status,language_preference) VALUES "
                    "('Prior Admin','Admin','prior-admin@example.test','prior-admin','admin','active','en'),"
                    "('Disabled Admin','Disabled','prior-disabled@example.test','prior-disabled','admin','disabled','ta'),"
                    "('Prior Catalog','Catalog','prior-catalog@example.test','prior-catalog','catalog_staff','active','si'),"
                    "('Suspended Catalog','Suspended','prior-suspended@example.test','prior-suspended','catalog_staff','suspended','en'),"
                    "('Prior Buyer','Buyer','prior-buyer@example.test','prior-buyer','buyer','active','en'),"
                    "('Pending Buyer','Pending','prior-pending@example.test','prior-pending','buyer','pending_approval','ta'),"
                    "('Prior Super','Super','prior-super@example.test','prior-super','super_admin','active','en')"
                )
            )
            await db.execute(
                text(
                    "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active) "
                    "VALUES ('PRIOR-TEA','Prior Tea','GENERAL HOUSEHOLDS','Retain the prior catalog data exactly','each',25.50,9,0,1,1,1,true)"
                )
            )
            await db.execute(
                text(
                    "INSERT INTO orders(order_number,buyer_id,total_amount,status,item_count,currency) "
                    "SELECT 'PRIOR-ORDER',id,25.50,'submitted',1,'LKR' FROM portal_users WHERE auth_user_id='prior-buyer'"
                )
            )
            await db.execute(
                text(
                    "INSERT INTO audit_events(event_type,target_type,target_id,reason) VALUES ('prior_review_anchor','order','1','Preserve historic audit evidence')"
                )
            )
            before = {}
            for table in ["portal_users", "products", "orders", "audit_events"]:
                before[table] = list(
                    (
                        await db.execute(text(f"SELECT to_jsonb(t) FROM {table} t ORDER BY id"))
                    ).scalars()
                )
        code, stdout, stderr = await run_isolated_module(
            url.render_as_string(hide_password=False),
            "alembic",
            "-c",
            "alembic.ini",
            "upgrade",
            "059_staff_access_policy",
        )
        assert code == 0, isolated_cli_diagnostics(code, stdout, stderr)
        yield isolated, url.render_as_string(hide_password=False), before
    finally:
        await isolated.dispose()
        if created:
            async with admin_engine.connect() as db:
                await db.execute(text(f'DROP DATABASE "{database_name}" WITH (FORCE)'))
        await admin_engine.dispose()


async def test_populated_058_upgrade_backfills_exact_staff_defaults_without_changing_existing_data(
    populated_058_upgrade_database,
):
    isolated, _, before = populated_058_upgrade_database
    async with isolated.connect() as db:
        assert (
            await db.scalar(text("SELECT version_num FROM alembic_version"))
            == "059_staff_access_policy"
        )
        for table, rows in before.items():
            after = list(
                (await db.execute(text(f"SELECT to_jsonb(t) FROM {table} t ORDER BY id"))).scalars()
            )
            if table == "portal_users":
                after = [
                    {
                        key: value
                        for key, value in row.items()
                        if key not in {"access_role_id", "access_version", "sessions_valid_after"}
                    }
                    for row in after
                ]
            assert after == rows, f"Prior data changed in {table}"
        assert await db.scalar(text("SELECT count(*) FROM access_roles")) == 2
        for persona, expected in DEFAULT_PERMISSIONS.items():
            grants = list(
                (
                    await db.execute(
                        text(
                            "SELECT p.permission_code FROM access_role_permissions p JOIN access_roles r ON r.id=p.access_role_id WHERE r.key=:key"
                        ),
                        {"key": "system_" + persona},
                    )
                ).scalars()
            )
            assert frozenset(grants) == expected
            assert (
                await db.scalar(
                    text(
                        "SELECT count(*) FROM portal_users u JOIN access_roles r ON r.id=u.access_role_id "
                        "WHERE u.role=:persona AND r.key=:key AND r.base_role=u.role AND u.access_version=1 AND u.sessions_valid_after IS NULL"
                    ),
                    {"persona": persona, "key": "system_" + persona},
                )
                == 2
            )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM portal_users WHERE role IN ('buyer','super_admin') AND access_role_id IS NOT NULL"
                )
            )
            == 0
        )


async def test_post_upgrade_old_writer_inserts_get_atomic_default_assignment_in_additional_database(
    populated_058_upgrade_database,
):
    isolated, _, _ = populated_058_upgrade_database
    async with isolated.begin() as db:
        for persona in ["admin", "catalog_staff", "buyer", "super_admin"]:
            # This is the pre-059 column list. RETURNING proves assignment is
            # part of the INSERT itself, before commit or a repair call.
            row = (
                await db.execute(
                    text(
                        "INSERT INTO portal_users(business_name,contact_name,role,status) VALUES ('Old writer','Old writer',:role,'active') "
                        "RETURNING id,access_role_id,access_version,sessions_valid_after"
                    ),
                    {"role": persona},
                )
            ).one()
            if persona in {"admin", "catalog_staff"}:
                key = await db.scalar(
                    text("SELECT key FROM access_roles WHERE id=:id"), {"id": row.access_role_id}
                )
                assert key == "system_" + persona
                assert (
                    frozenset(
                        await db.scalar(
                            text("SELECT access_effective_permissions(:id)"), {"id": row.id}
                        )
                    )
                    == DEFAULT_PERMISSIONS[persona]
                )
            else:
                assert row.access_role_id is None
            assert row.access_version == 1 and row.sessions_valid_after is None


@pytest.mark.parametrize(
    "fault", ["unknown_grant", "unknown_override", "persona_mismatch", "archived_role"]
)
async def test_preflight_blocks_unknown_keys_mismatched_or_archived_assignments(
    populated_058_upgrade_database, monkeypatch, fault
):
    from app.modules.administration import access_preflight

    isolated, _, _ = populated_058_upgrade_database
    monkeypatch.setattr(access_preflight, "engine", isolated)
    async with isolated.begin() as db:
        admin_role = await db.scalar(text("SELECT id FROM access_roles WHERE key='system_admin'"))
        if fault == "unknown_grant":
            await db.execute(
                text(
                    "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:id,'unknown.future.review')"
                ),
                {"id": admin_role},
            )
        elif fault == "unknown_override":
            await db.execute(
                text(
                    "INSERT INTO user_permission_overrides(user_id,permission_code,effect,reason,changed_by) "
                    "SELECT id,'unknown.future.review','allow','Synthetic invalid preflight fixture',id "
                    "FROM portal_users WHERE auth_user_id='prior-admin'"
                )
            )
        elif fault == "persona_mismatch":
            # Corruption exists only in this additional disposable database.
            await db.execute(
                text("UPDATE access_roles SET base_role='catalog_staff' WHERE id=:id"),
                {"id": admin_role},
            )
        else:
            await db.execute(
                text("UPDATE access_roles SET archived_at=clock_timestamp() WHERE id=:id"),
                {"id": admin_role},
            )
        expected_ids = list(
            (
                await db.execute(text("SELECT id FROM portal_users WHERE role='admin' ORDER BY id"))
            ).scalars()
        )
    if fault == "unknown_override":
        expected_ids = [expected_ids[0]]

    async def policy_snapshot():
        async with isolated.connect() as db:
            return {
                table: list(
                    (
                        await db.execute(
                            text(f"SELECT to_jsonb(t) FROM {table} t ORDER BY {order}")
                        )
                    ).scalars()
                )
                for table, order in [
                    ("portal_users", "id"),
                    ("access_roles", "id"),
                    ("access_role_permissions", "access_role_id,permission_code"),
                    ("user_permission_overrides", "user_id,permission_code"),
                    ("audit_events", "id"),
                ]
            }

    before_preflight = await policy_snapshot()
    result = await access_preflight.check_access_preflight(writers_confirmed=True)
    assert result["status"] == "blocked" and "INVALID_STAFF_POLICY" in result["faults"]
    assert result["invalid_profile_ids"] == expected_ids
    assert result["unknown_permission_count"] == (1 if fault.startswith("unknown_") else 0)
    if fault.startswith("unknown_"):
        assert "UNKNOWN_PERMISSION_KEYS" in result["faults"]
    assert "@example.test" not in json.dumps(result)
    assert await policy_snapshot() == before_preflight, (
        "Read-only preflight changed policy or audit state"
    )


async def test_preflight_requires_separate_writer_and_authorization_rollback_acknowledgments(
    populated_058_upgrade_database, monkeypatch
):
    from app.modules.administration import access_preflight

    isolated, database_url, _ = populated_058_upgrade_database
    monkeypatch.setattr(access_preflight, "engine", isolated)
    default = await access_preflight.check_access_preflight()
    assert default["status"] == "blocked"
    assert "WRITER_COMPATIBILITY_UNVERIFIED" in default["faults"]
    assert "ROLLBACK_ENFORCEMENT_UNVERIFIED" in default["faults"]
    writers_only = await access_preflight.check_access_preflight(writers_confirmed=True)
    assert (
        writers_only["status"] == "blocked"
        and "ROLLBACK_ENFORCEMENT_UNVERIFIED" in writers_only["faults"]
    )
    rollback_only = await access_preflight.check_access_preflight(
        rollback_enforcement_confirmed=True
    )
    assert (
        rollback_only["status"] == "blocked"
        and "WRITER_COMPATIBILITY_UNVERIFIED" in rollback_only["faults"]
    )
    complete = await access_preflight.check_access_preflight(
        writers_confirmed=True, rollback_enforcement_confirmed=True
    )
    assert complete["status"] == "passed" and complete["faults"] == []
    assert complete["invalid_profile_ids"] == [] and complete["unknown_permission_count"] == 0
    code, stdout, _ = await run_isolated_module(
        database_url, "app.modules.administration.access_preflight", "--writers-confirmed"
    )
    assert code != 0 and json.loads(stdout)["status"] == "blocked"
    code, stdout, _ = await run_isolated_module(
        database_url,
        "app.modules.administration.access_preflight",
        "--writers-confirmed",
        "--rollback-enforcement-confirmed",
    )
    assert code == 0 and json.loads(stdout)["status"] == "passed"


async def test_staff_reactivation_rejects_before_during_and_equal_cutoff_sessions_but_accepts_fresh_login(
    api_client, bearer, monkeypatch
):
    subject = "review-cutoff-staff"
    cleanup_cutoffs = []

    async def unavailable_cleanup(auth_user_id, action, *, payload):
        assert auth_user_id == subject and action == "revoke-sessions"
        cleanup_cutoffs.append(datetime.fromisoformat(payload["cutoff"]))
        raise AuthAdminServiceError("Synthetic physical cleanup unavailable")

    monkeypatch.setattr(staff_service, "invoke", unavailable_cleanup)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES (:subject,'Cutoff Staff','cutoff-staff@example.test',true)"
            ),
            {"subject": subject},
        )
        user_id = await db.scalar(
            text(
                "INSERT INTO portal_users(auth_user_id,business_name,contact_name,role,status) "
                "VALUES (:subject,'Cutoff Staff','Cutoff Staff','catalog_staff','active') RETURNING id"
            ),
            {"subject": subject},
        )
        await db.execute(
            text(
                'INSERT INTO auth_sessions(id,user_id,token,created_at,expires_at,updated_at,"mfaVerifiedAt") '
                "VALUES ('cutoff-old',:subject,'synthetic-cutoff-old',NOW()-INTERVAL '5 minutes',NOW()+INTERVAL '1 day',NOW(),NOW())"
            ),
            {"subject": subject},
        )

    def staff_auth(session):
        return bearer(subject, session, role="catalog_staff")

    initial = await api_client.get("/api/v1/admin/products", headers=staff_auth("cutoff-old"))
    assert initial.status_code == 200, initial.text
    restriction = await api_client.post(
        f"/api/v1/admin/staff/{user_id}/lifecycle",
        headers=bearer(),
        json={
            "expected_version": 1,
            "status": "disabled",
            "reason": REASON,
        },
    )
    assert restriction.status_code == 200, restriction.text
    first_cutoff = datetime.fromisoformat(restriction.json()["sessions_valid_after"])
    assert restriction.json()["cleanup_status"] == "pending"
    async with engine.begin() as db:
        await db.execute(
            text(
                'INSERT INTO auth_sessions(id,user_id,token,created_at,expires_at,updated_at,"mfaVerifiedAt") '
                "VALUES ('cutoff-during',:subject,'synthetic-cutoff-during',clock_timestamp(),NOW()+INTERVAL '1 day',NOW(),NOW())"
            ),
            {"subject": subject},
        )
    # Even a session newer than the restriction cutoff cannot authorize staff
    # business access while disabled. Safe account-status display stays usable.
    status_view = await api_client.get("/api/v1/users/me", headers=staff_auth("cutoff-during"))
    assert status_view.status_code == 200, status_view.text
    inactive = await api_client.get("/api/v1/admin/products", headers=staff_auth("cutoff-during"))
    assert inactive.status_code == 403 and inactive.json()["detail"] == "ACCOUNT_DISABLED", (
        inactive.text
    )
    reactivated = await api_client.post(
        f"/api/v1/admin/staff/{user_id}/lifecycle",
        headers=bearer(),
        json={
            "expected_version": 2,
            "status": "active",
            "reason": REASON,
        },
    )
    assert reactivated.status_code == 200, reactivated.text
    second_cutoff = datetime.fromisoformat(reactivated.json()["sessions_valid_after"])
    assert second_cutoff > first_cutoff and second_cutoff.tzinfo is not None
    assert cleanup_cutoffs == [first_cutoff, second_cutoff]
    async with engine.begin() as db:
        for label, delta in [("before", -1), ("equal", 0), ("after", 1)]:
            await db.execute(
                text(
                    'INSERT INTO auth_sessions(id,user_id,token,created_at,expires_at,updated_at,"mfaVerifiedAt") '
                    "VALUES (:id,:subject,:token,:created,NOW()+INTERVAL '1 day',NOW(),NOW())"
                ),
                {
                    "id": "cutoff-" + label,
                    "subject": subject,
                    "token": "synthetic-cutoff-" + label,
                    "created": second_cutoff + timedelta(microseconds=delta),
                },
            )
    for session in ["cutoff-old", "cutoff-during", "cutoff-before", "cutoff-equal"]:
        denied = await api_client.get("/api/v1/admin/products", headers=staff_auth(session))
        assert denied.status_code == 401 and denied.json()["detail"] == "STAFF_SESSION_REVOKED", (
            session,
            denied.text,
        )
    fresh = await api_client.get("/api/v1/admin/products", headers=staff_auth("cutoff-after"))
    assert fresh.status_code == 200, fresh.text
    async with engine.connect() as db:
        state = (
            await db.execute(
                text(
                    "SELECT status,access_version,sessions_valid_after FROM portal_users WHERE id=:id"
                ),
                {"id": user_id},
            )
        ).one()
        assert (state.status, state.access_version, state.sessions_valid_after) == (
            "active",
            3,
            second_cutoff,
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM auth_sessions WHERE user_id=:subject"),
                {"subject": subject},
            )
            == 5
        )


@pytest.mark.parametrize("outcome", ["success", "cleanup_pending", "unknown", "timeout"])
async def test_existing_super_all_session_revoke_uses_owner_receipt_and_never_audits_unconfirmed_local_success(
    api_client, bearer, monkeypatch, outcome
):
    operation_id = str(uuid4())
    auth = await fresh_super_headers(bearer)
    async with engine.connect() as db:
        ids = dict(
            (
                await db.execute(
                    text(
                        "SELECT auth_user_id,id FROM portal_users WHERE auth_user_id IN ('integration-admin','integration-super')"
                    )
                )
            ).all()
        )
    forwarded = []

    async def receive(request):
        assert request.url.path == "/internal/auth/users/integration-admin/sessions/revoke"
        forwarded.append(json.loads(request.content))
        if outcome == "timeout":
            raise httpx.ReadTimeout("Synthetic revocation outcome unknown", request=request)
        return httpx.Response(
            200,
            json={
                "outcome": outcome,
                "revoked_count": 1 if outcome == "success" else 0,
                "current_session_revoked": False,
                "cutoff": datetime.now(timezone.utc).isoformat(),
                "operation_id": operation_id,
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(receive)) as client:

        async def transport(*args, **kwargs):
            return client

        monkeypatch.setattr(user_security_service, "get_http_client", transport)
        response = await api_client.post(
            f"/api/v1/super-admin/users/{ids['integration-admin']}/sessions/revoke",
            headers=auth,
            json={
                "reason": REASON,
                "confirmation": f"USER {ids['integration-admin']}",
                "operation_id": operation_id,
            },
        )
    assert len(forwarded) == 1
    assert forwarded[0] == {
        "actorId": ids["integration-super"],
        "actorSessionId": "integration-super-session",
        "currentSessionId": "integration-super-session",
        "scope": "super_admin",
        "mode": "all",
        "reason": REASON,
        "operationId": operation_id,
        "confirmation": f"USER {ids['integration-admin']}",
    }
    if outcome == "timeout":
        assert (
            response.status_code == 503
            and response.json()["detail"] == "AUTH_SESSION_OUTCOME_UNCONFIRMED"
        ), response.text
    else:
        assert response.status_code == 200, response.text
        assert response.json()["outcome"] == outcome
        assert response.json()["ok"] is (outcome == "success")
        assert response.json()["operation_id"] == operation_id
    async with engine.connect() as db:
        # Remote mutation/audit belong to auth-service. This mocked transport
        # proves backend forwarding/outcome semantics without claiming owner SQL.
        assert await db.scalar(text("SELECT count(*) FROM audit_events")) == 0
        assert await db.scalar(text("SELECT count(*) FROM auth_audit_logs")) == 0
        assert (
            await db.scalar(
                text("SELECT count(*) FROM auth_sessions WHERE id='integration-admin-session'")
            )
            == 1
        )


@pytest.mark.parametrize("wire_id", ["omitted", "null", "malformed"])
async def test_legacy_super_revoke_generates_missing_command_identity_but_rejects_invalid_ids(
    api_client, bearer, monkeypatch, wire_id
):
    forwarded = []
    async with engine.connect() as db:
        target_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )

    async def receive(request):
        payload = json.loads(request.content)
        assert request.url.path == "/internal/auth/users/integration-admin/sessions/revoke"
        assert payload["scope"] == "super_admin" and payload["mode"] == "all"
        assert UUID(payload["operationId"]).version == 4
        forwarded.append(payload)
        return httpx.Response(
            200,
            json={
                "outcome": "success",
                "revoked_count": 1,
                "current_session_revoked": False,
                "cutoff": datetime.now(timezone.utc).isoformat(),
                "operation_id": payload["operationId"],
            },
        )

    body = {"reason": REASON, "confirmation": f"USER {target_id}"}
    if wire_id != "omitted":
        body["operation_id"] = None if wire_id == "null" else "invalid-command-id"
    async with httpx.AsyncClient(transport=httpx.MockTransport(receive)) as client:

        async def transport(*args, **kwargs):
            return client

        monkeypatch.setattr(user_security_service, "get_http_client", transport)
        response = await api_client.post(
            f"/api/v1/super-admin/users/{target_id}/sessions/revoke",
            headers=await fresh_super_headers(bearer),
            json=body,
        )
    if wire_id == "omitted":
        assert response.status_code == 200 and response.json()["ok"] is True, response.text
        assert (
            len(forwarded) == 1 and response.json()["operation_id"] == forwarded[0]["operationId"]
        )
    else:
        assert response.status_code == 422 and not forwarded, response.text
        assert any(error["field"] == "operation_id" for error in response.json()["errors"])
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM audit_events")) == 0
        assert await db.scalar(text("SELECT count(*) FROM auth_audit_logs")) == 0


async def test_real_policy_query_failure_returns_safe_503_then_recovers_on_next_request(
    api_client, bearer, monkeypatch
):
    from app.platform.auth import policy

    calls = []

    async def failed_policy_query(user, db):
        calls.append(user.id)
        # PostgreSQL actually aborts the policy transaction; no authorization
        # dependency is replaced with a successful/allow-all result.
        await db.execute(text("SELECT 1 / 0"))
        raise AssertionError("PostgreSQL should reject division by zero")

    with monkeypatch.context() as failure:
        failure.setattr(policy, "_loader", failed_policy_query)
        response = await api_client.get("/api/v1/admin/products", headers=bearer())
    assert (
        response.status_code == 503 and response.json()["detail"] == "ACCESS_POLICY_UNAVAILABLE"
    ), response.text
    assert len(calls) == 1
    assert "division by zero" not in response.text and "SELECT" not in response.text
    recovered = await api_client.get("/api/v1/admin/products", headers=bearer())
    assert recovered.status_code == 200, recovered.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM audit_events")) == 0


@pytest.mark.parametrize("restriction", ["disable", "demote", "revoke_session"])
async def test_super_admin_product_write_waits_for_security_change_then_rejects_stale_authority(
    api_client, bearer, restriction
):
    auth = await fresh_super_headers(bearer)
    before = await product_snapshot()
    pending = None
    try:
        async with async_session() as writer:
            await policy_lock(writer, exclusive=True)
            if restriction == "disable":
                await writer.execute(
                    text(
                        "UPDATE portal_users SET status='disabled',sessions_valid_after=clock_timestamp(),"
                        "access_version=access_version+1 WHERE auth_user_id='integration-super'"
                    )
                )
                expected_status, expected_detail = 403, "ACCOUNT_DISABLED"
            elif restriction == "demote":
                await writer.execute(
                    text(
                        "UPDATE portal_users SET role='admin',access_role_id=(SELECT id FROM access_roles WHERE key='system_admin'),"
                        "sessions_valid_after=clock_timestamp(),access_version=access_version+1 WHERE auth_user_id='integration-super'"
                    )
                )
                expected_status, expected_detail = 403, "INSUFFICIENT_PERMISSION"
            else:
                await writer.execute(
                    text("DELETE FROM auth_sessions WHERE id='integration-super-session'")
                )
                expected_status, expected_detail = 401, "STAFF_SESSION_REVOKED"
            # Uncommitted restriction remains invisible to the initial JWT and
            # profile reads. The request must reach the SA business-write lock
            # with its previously valid elevated identity, then wait there.
            pending = asyncio.create_task(
                api_client.patch(
                    f"/api/v1/admin/products/{before['id']}",
                    headers=auth,
                    json={
                        "name": "Stale Super Admin must not write",
                        "expected_updated_at": before["updated_at"].isoformat(),
                    },
                )
            )
            await wait_for_advisory_waiter()
            async with engine.connect() as observer:
                assert (
                    await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted AND mode='ShareLock' "
                            "AND database=(SELECT oid FROM pg_database WHERE datname=current_database())"
                        )
                    )
                    == 1
                )
            assert not pending.done()
            await writer.commit()
        response = await asyncio.wait_for(pending, timeout=5)
        assert (
            response.status_code == expected_status and response.json()["detail"] == expected_detail
        ), response.text
        after = await product_snapshot()
        assert dict(after) == dict(before)
        async with engine.connect() as db:
            assert (
                await db.scalar(
                    text("SELECT count(*) FROM audit_events WHERE target_type='product'")
                )
                == 0
            )
    finally:
        if pending is not None and not pending.done():
            pending.cancel()
            await asyncio.gather(pending, return_exceptions=True)


async def test_super_admin_product_write_commits_before_waiting_fixed_plane_restriction_without_lock_upgrade(
    api_client, bearer, monkeypatch
):
    auth = await fresh_super_headers(bearer)
    _, operator_auth = await second_super_admin(bearer)
    before = await product_snapshot()
    async with engine.connect() as db:
        target_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
    authorized = asyncio.Event()
    release = asyncio.Event()
    original = products_router.authorize_product_changes
    cleanup = []

    async def pause_after_authorizing(*args, **kwargs):
        await original(*args, **kwargs)
        authorized.set()
        await asyncio.wait_for(release.wait(), timeout=8)

    async def observe_cleanup(auth_user_id, action, *, payload):
        assert auth_user_id == "integration-super" and action == "revoke-sessions"
        assert payload["cutoff"]
        async with engine.connect() as db:
            assert (
                await db.scalar(
                    text("SELECT status FROM portal_users WHERE id=:id"), {"id": target_id}
                )
                == "disabled"
            )
            assert (
                await db.scalar(
                    text("SELECT name FROM products WHERE id=:id"), {"id": before["id"]}
                )
                == "Super Admin committed before restriction"
            )
        cleanup.append(auth_user_id)

    monkeypatch.setattr(products_router, "authorize_product_changes", pause_after_authorizing)
    monkeypatch.setattr(super_admin_router, "auth_invoke", observe_cleanup)
    product_write = asyncio.create_task(
        api_client.patch(
            f"/api/v1/admin/products/{before['id']}",
            headers=auth,
            json={
                "name": "Super Admin committed before restriction",
                "expected_updated_at": before["updated_at"].isoformat(),
            },
        )
    )
    restriction = None
    try:
        await asyncio.wait_for(authorized.wait(), timeout=5)
        restriction = asyncio.create_task(
            api_client.patch(
                f"/api/v1/super-admin/users/{target_id}/status",
                headers=operator_auth,
                json={
                    "status": "disabled",
                    "reason": REASON,
                    "confirmation": f"USER {target_id}",
                },
            )
        )
        await wait_for_advisory_waiter()
        async with engine.connect() as db:
            assert (
                await db.scalar(
                    text(
                        "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted AND mode='ExclusiveLock' "
                        "AND database=(SELECT oid FROM pg_database WHERE datname=current_database())"
                    )
                )
                == 1
            )
        assert not restriction.done()
        release.set()
        written, restricted = await asyncio.wait_for(
            asyncio.gather(product_write, restriction), timeout=8
        )
        assert written.status_code == 200 and restricted.status_code == 200, (
            written.text,
            restricted.text,
        )
        assert cleanup == ["integration-super"]
        assert (await product_snapshot())["name"] == "Super Admin committed before restriction"
        stale = await api_client.get("/api/v1/admin/products", headers=auth)
        assert stale.status_code == 401 and stale.json()["detail"] == "STAFF_SESSION_REVOKED", (
            stale.text
        )
        async with engine.connect() as db:
            assert (
                await db.scalar(
                    text("SELECT count(*) FROM audit_events WHERE event_type='product_updated'")
                )
                == 1
            )
            assert (
                await db.scalar(
                    text(
                        "SELECT count(*) FROM audit_events WHERE event_type='super_admin_user_status_changed'"
                    )
                )
                == 1
            )
    finally:
        release.set()
        tasks = [task for task in [product_write, restriction] if task is not None]
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


async def target_security_snapshot(user_ids):
    async with engine.connect() as db:
        return {
            "users": list(
                (
                    await db.execute(
                        text(
                            "SELECT to_jsonb(u) FROM portal_users u WHERE id=ANY(:ids) ORDER BY id"
                        ),
                        {"ids": user_ids},
                    )
                ).scalars()
            ),
            "overrides": list(
                (
                    await db.execute(
                        text(
                            "SELECT to_jsonb(o) FROM user_permission_overrides o WHERE user_id=ANY(:ids) ORDER BY user_id,permission_code"
                        ),
                        {"ids": user_ids},
                    )
                ).scalars()
            ),
            "sessions": list(
                (
                    await db.execute(
                        text(
                            "SELECT to_jsonb(s) FROM auth_sessions s WHERE user_id IN (SELECT auth_user_id FROM portal_users WHERE id=ANY(:ids)) ORDER BY id"
                        ),
                        {"ids": user_ids},
                    )
                ).scalars()
            ),
            "business_audits": await db.scalar(text("SELECT count(*) FROM audit_events")),
            "auth_audits": await db.scalar(text("SELECT count(*) FROM auth_audit_logs")),
        }


@pytest.mark.parametrize("operation", ["status", "role", "bulk"])
async def test_optional_super_admin_versions_reject_stale_commands_atomically_then_accept_matching_versions(
    api_client, bearer, monkeypatch, operation
):
    auth = await fresh_super_headers(bearer)
    async with engine.connect() as db:
        target_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    targets = [target_id]
    if operation == "bulk":
        targets.append(await staff_target())
    # Simulate a prior dialog-independent security change. In the bulk case
    # only the LAST target is stale, so the first target must remain untouched.
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE portal_users SET access_version=2 WHERE id=:id"), {"id": targets[-1]}
        )
        await db.execute(
            text(
                "INSERT INTO user_permission_overrides(user_id,permission_code,effect,reason,changed_by) "
                "SELECT :target,'feedback.submit','deny','Preserve an explicit target restriction',id FROM portal_users WHERE auth_user_id='integration-super'"
            ),
            {"target": target_id},
        )
    before = await target_security_snapshot(targets)
    calls = []

    async def cleanup(auth_user_id, action, *, payload):
        assert action == "revoke-sessions" and payload["cutoff"]
        calls.append((auth_user_id, payload))

    async def batch(auth_user_ids, *, cutoffs):
        assert set(auth_user_ids) == set(cutoffs)
        calls.append((auth_user_ids, cutoffs))

    monkeypatch.setattr(super_admin_router, "auth_invoke", cleanup)
    monkeypatch.setattr(super_admin_router, "revoke_sessions_batch", batch)
    if operation == "bulk":
        path = "/api/v1/super-admin/users/bulk-status"
        body = {
            "status": "disabled",
            "user_ids": targets,
            "expected_versions": {str(user_id): 1 for user_id in targets},
            "reason": REASON,
            "confirmation": f"UPDATE {len(targets)} USERS",
        }
        method = "POST"
    else:
        path = f"/api/v1/super-admin/users/{target_id}/{operation}"
        body = {
            "expected_version": 1,
            "reason": REASON,
            "confirmation": f"USER {target_id}",
            operation: "disabled" if operation == "status" else "super_admin",
        }
        method = "PATCH"
    denied = await api_client.request(method, path, headers=auth, json=body)
    assert denied.status_code == 409 and denied.json()["detail"] == "ACCESS_VERSION_CONFLICT", (
        denied.text
    )
    assert await target_security_snapshot(targets) == before
    assert calls == [], "Stale commands must never reach remote cleanup"
    if operation == "bulk":
        body["expected_versions"] = {
            str(row["id"]): row["access_version"] for row in before["users"]
        }
    else:
        body["expected_version"] = 2
    accepted = await api_client.request(method, path, headers=auth, json=body)
    assert accepted.status_code == 200, accepted.text
    after = await target_security_snapshot(targets)
    versions = {row["id"]: row["access_version"] for row in before["users"]}
    assert all(
        row["access_version"] == versions[row["id"]] + 1 and row["sessions_valid_after"] is not None
        for row in after["users"]
    )
    assert after["business_audits"] == len(targets) and len(calls) == 1
    if operation == "role":
        assert (
            after["users"][0]["role"] == "super_admin"
            and after["users"][0]["access_role_id"] is None
        )
        assert after["overrides"] == []
    else:
        assert all(row["status"] == "disabled" for row in after["users"])
        assert after["overrides"] == before["overrides"]


@pytest.mark.parametrize("version_input", ["missing_target", "extra_target", "singular"])
async def test_bulk_super_admin_version_map_must_cover_exact_targets_before_any_effect(
    api_client, bearer, monkeypatch, version_input
):
    async with engine.connect() as db:
        target_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    targets = [target_id, await staff_target()]
    before = await target_security_snapshot(targets)
    calls = []

    async def unexpected_cleanup(*args, **kwargs):
        calls.append((args, kwargs))

    monkeypatch.setattr(super_admin_router, "auth_invoke", unexpected_cleanup)
    monkeypatch.setattr(super_admin_router, "revoke_sessions_batch", unexpected_cleanup)
    body = {
        "status": "disabled",
        "user_ids": targets,
        "reason": REASON,
        "confirmation": "UPDATE 2 USERS",
    }
    if version_input == "singular":
        body["expected_version"] = 1
    else:
        body["expected_versions"] = {
            str(user_id): 1
            for user_id in (
                targets[:1] if version_input == "missing_target" else [*targets, 999999]
            )
        }
    response = await api_client.post(
        "/api/v1/super-admin/users/bulk-status",
        headers=await fresh_super_headers(bearer),
        json=body,
    )
    assert (
        response.status_code == 422
        and response.json()["detail"] == "BULK_EXPECTED_VERSIONS_REQUIRED"
    ), response.text
    assert await target_security_snapshot(targets) == before and calls == []

"""Real PostgreSQL policy constraints, concurrency, and HTTP bearer enforcement."""

import asyncio
import time
from uuid import uuid4

import jwt
import pytest
from app.modules.administration import access_service
from app.modules.administration.access_schemas import RoleCreate, RolePatch
from app.modules.buyers import lifecycle as buyer_lifecycle
from app.modules.buyers.models import User
from app.platform.auth import jwt_verifier
from app.platform.auth.permissions import evaluate_permissions
from app.platform.database.database import async_session, engine
from app.platform.settings.config import settings
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

pytestmark = pytest.mark.integration
REAL_VERIFY = jwt_verifier.verify_access_token


async def assign_role(grants, subject="integration-admin", base="admin"):
    async with engine.begin() as db:
        role = await db.scalar(
            text(
                "INSERT INTO access_roles(key,name,normalized_name,base_role) VALUES (:key,:key,:key,:base) RETURNING id"
            ),
            {"key": "test_" + uuid4().hex, "base": base},
        )
        for key in grants:
            await db.execute(
                text(
                    "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:id,:key)"
                ),
                {"id": role, "key": key},
            )
        await db.execute(
            text("UPDATE portal_users SET access_role_id=:role WHERE auth_user_id=:subject"),
            {"role": role, "subject": subject},
        )
    return role


@pytest.mark.asyncio
async def test_buyer_status_feedback_reports_staleness_validation_and_committed_work(
    api_client, monkeypatch
):
    async def unavailable(*args, **kwargs):
        raise RuntimeError("synthetic offline cleanup")

    monkeypatch.setattr(buyer_lifecycle, "auth_invoke", unavailable)
    async with engine.connect() as db:
        buyer_id = await db.scalar(select(User.id).where(User.auth_user_id == "integration-buyer"))
    path = f"/api/v1/admin/buyers/{buyer_id}/status"
    headers = {"Authorization": "Bearer admin-token"}
    payload = {"id": buyer_id, "status": "suspended", "expected_status": "active"}

    stale = await api_client.patch(
        path,
        headers=headers,
        json={**payload, "expected_status": "pending_approval", "reason": "Reviewed account"},
    )
    assert stale.status_code == 409
    assert stale.json()["code"] == "BUYER_STATUS_CHANGED"
    missing = await api_client.patch(path, headers=headers, json={**payload, "reason": "   "})
    assert missing.status_code == 422
    assert missing.json()["code"] == "BUYER_STATUS_REASON_REQUIRED"
    long = await api_client.patch(path, headers=headers, json={**payload, "reason": "a" * 501})
    assert long.status_code == 422
    assert long.json()["errors"][0]["field"] == "reason"

    confirmed = await api_client.patch(
        path, headers=headers, json={**payload, "reason": " Reviewed account "}
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json() == {
        "ok": True,
        "cleanup_status": "cleanup_pending",
        "notification_queued": True,
    }
    await assign_role(["buyers.read"])
    forbidden = await api_client.patch(
        path,
        headers=headers,
        json={"id": buyer_id, "status": "active", "expected_status": "suspended"},
    )
    assert forbidden.status_code == 403
    async with engine.connect() as db:
        status, reason = (
            await db.execute(select(User.status, User.status_reason).where(User.id == buyer_id))
        ).one()
    assert (status, reason) == ("suspended", "Reviewed account")


def install_real_verifier(monkeypatch):
    key = Ed25519PrivateKey.generate()
    public = jwt.algorithms.OKPAlgorithm.to_jwk(key.public_key(), as_dict=True)
    public["kid"] = "group1-test"

    async def get_key(_kid):
        return public

    monkeypatch.setattr(jwt_verifier, "verify_access_token", REAL_VERIFY)
    monkeypatch.setattr(jwt_verifier.jwks_cache, "get", get_key)

    def token(subject, session_id, **claims):
        now = int(time.time())
        return jwt.encode(
            {
                "sub": subject,
                "session_id": session_id,
                "iat": now,
                "exp": now + 600,
                "iss": settings.auth_jwt_issuer,
                "aud": settings.auth_jwt_audience,
                **claims,
            },
            key,
            algorithm="EdDSA",
            headers={"kid": "group1-test"},
        )

    return token


@pytest.mark.asyncio
async def test_live_buyer_jwt_fails_after_session_deletion_or_wrong_owner(api_client, monkeypatch):
    token = install_real_verifier(monkeypatch)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('integration-buyer','Buyer','buyer@example.com',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('buyer-live','integration-buyer','synthetic-buyer-cookie',NOW()+INTERVAL '1 day',NOW())"
            )
        )
    auth = {"Authorization": "Bearer " + token("integration-buyer", "buyer-live", role="buyer")}
    assert (await api_client.get("/api/v1/users/me", headers=auth)).status_code == 200
    wrong = {
        "Authorization": "Bearer "
        + token("integration-buyer", "integration-admin-session", role="buyer")
    }
    assert (await api_client.get("/api/v1/users/me", headers=wrong)).status_code == 401
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='buyer-live'"))
    denied = await api_client.get("/api/v1/users/me", headers=auth)
    assert denied.status_code == 401 and denied.json()["detail"] == "SESSION_REVOKED"


@pytest.mark.asyncio
async def test_profileless_onboarding_requires_live_auth_session_without_portal_profile(
    api_client, monkeypatch
):
    token = install_real_verifier(monkeypatch)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('new-buyer','New','new@example.test',false)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('new-live','new-buyer','synthetic-new-cookie',NOW()+INTERVAL '1 day',NOW())"
            )
        )
    auth = {
        "Authorization": "Bearer "
        + token("new-buyer", "new-live", role="buyer", phone_number_verified=True)
    }
    response = await api_client.get("/api/v1/onboarding/status", headers=auth)
    assert response.status_code == 200 and response.json()["profile_required"] is True
    assert (await api_client.get("/api/v1/admin/products", headers=auth)).status_code == 403


@pytest.mark.asyncio
async def test_restriction_cutoff_rejects_an_unexpired_normal_session(api_client, monkeypatch):
    token = install_real_verifier(monkeypatch)
    auth = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    assert (await api_client.get("/api/v1/admin/buyers", headers=auth)).status_code == 200
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE portal_users SET sessions_valid_after=clock_timestamp() WHERE auth_user_id='integration-admin'"
            )
        )
    response = await api_client.get("/api/v1/admin/buyers", headers=auth)
    assert response.status_code == 401 and response.json()["detail"] == "STAFF_SESSION_REVOKED"


@pytest.mark.asyncio
async def test_reports_only_bootstrap_never_contains_raw_orders_or_buyer_directory(
    api_client, monkeypatch
):
    token = install_real_verifier(monkeypatch)
    await assign_role(["reports.read"])
    auth = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    response = await api_client.get("/api/v1/portal", headers=auth)
    assert response.status_code == 200
    body = response.json()
    assert body["orders"] == [] and body["categories"] == [] and body["stats"] is not None
    assert body["availability"] == {
        "catalog": "not_authorized",
        "orders": "not_authorized",
        "reports": "available",
    }
    assert (await api_client.get("/api/admin/orders", headers=auth)).status_code == 403
    assert (await api_client.get("/api/v1/admin/buyers", headers=auth)).status_code == 403
    assert (await api_client.get("/api/v1/admin/products", headers=auth)).status_code == 403


@pytest.mark.asyncio
async def test_template_revocation_affects_existing_jwt_at_next_request(api_client, monkeypatch):
    token = install_real_verifier(monkeypatch)
    role = await assign_role(["buyers.read"])
    auth = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    assert (await api_client.get("/api/v1/admin/buyers", headers=auth)).status_code == 200
    async with engine.begin() as db:
        await db.execute(
            text("DELETE FROM access_role_permissions WHERE access_role_id=:id"), {"id": role}
        )
    assert (await api_client.get("/api/v1/admin/buyers", headers=auth)).status_code == 403


@pytest.mark.asyncio
async def test_metadata_only_product_edit_cannot_change_price_or_initial_stock(
    api_client, monkeypatch
):
    token = install_real_verifier(monkeypatch)
    await assign_role(["inventory.read", "catalog.read", "catalog.write"])
    async with engine.connect() as db:
        row = (
            (
                await db.execute(
                    text("SELECT id,name,price,stock,updated_at FROM products WHERE sku='INT-TEA'")
                )
            )
            .mappings()
            .one()
        )
    auth = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    response = await api_client.patch(
        f"/api/v1/admin/products/{row['id']}",
        headers=auth,
        json={
            "expected_updated_at": row["updated_at"].isoformat(),
            "name": "Unauthorized mixed change",
            "price": "200.00",
        },
    )
    assert response.status_code == 403
    async with engine.connect() as db:
        after = (
            (
                await db.execute(
                    text("SELECT name,price,stock FROM products WHERE id=:id"), {"id": row["id"]}
                )
            )
            .mappings()
            .one()
        )
    assert (after["name"], after["price"], after["stock"]) == (
        row["name"],
        row["price"],
        row["stock"],
    )
    created = await api_client.post(
        "/api/v1/admin/products",
        headers=auth,
        json={
            "name": "No pricing grant",
            "description": "A useful description for a synthetic access-control test product.",
            "category": "GENERAL HOUSEHOLDS",
            "pack": "each",
            "price": "10.00",
            "stock": 0,
        },
    )
    assert created.status_code == 403


@pytest.mark.asyncio
async def test_database_and_python_evaluators_have_identical_grant_and_deny_semantics():
    role = await assign_role(["reports.read", "buyers.read"])
    async with engine.begin() as db:
        user = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        await db.execute(
            text(
                "INSERT INTO user_permission_overrides(user_id,permission_code,effect,reason,changed_by) VALUES (:id,'buyers.read','deny','Approved test restriction',:id)"
            ),
            {"id": user},
        )
        sql = await db.scalar(text("SELECT access_effective_permissions(:id)"), {"id": user})
        expected = evaluate_permissions(
            persona="admin",
            role_persona="admin",
            grants=["reports.read", "buyers.read"],
            overrides=[{"permission": "buyers.read", "effect": "deny"}],
        )
        assert frozenset(sql) == expected.permissions
        await db.execute(
            text(
                "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:id,'unknown.future')"
            ),
            {"id": role},
        )
        assert (
            await db.scalar(text("SELECT access_effective_permissions(:id)"), {"id": user}) is None
        )


@pytest.mark.asyncio
async def test_policy_constraints_reject_cross_persona_and_duplicate_grants():
    role = await assign_role(["reports.read"])
    with pytest.raises(IntegrityError):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:id,'reports.read')"
                ),
                {"id": role},
            )
    with pytest.raises(IntegrityError):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "INSERT INTO portal_users(business_name,contact_name,role,status,access_role_id) VALUES ('Test','Test','catalog_staff','active',:id)"
                ),
                {"id": role},
            )


@pytest.mark.asyncio
async def test_same_version_role_edits_serialize_to_one_success_and_one_conflict():
    async with async_session() as db:
        actor = (
            await db.execute(select(User).where(User.auth_user_id == "integration-super"))
        ).scalar_one()
        actor_id = actor.id
    identity = {
        "sub": "integration-super",
        "session_id": "integration-super-session",
        "super_admin_elevated": True,
        "super_admin_elevated_at": int(time.time()),
        "super_admin_elevated_until": int(time.time()) + 86400,
    }
    async with async_session() as db:
        async with db.begin():
            role = await access_service.create_access_role(
                db,
                actor,
                identity,
                RoleCreate(
                    name="Concurrent role",
                    base_role="admin",
                    permissions=["reports.read"],
                    reason="Prepare a concurrent policy test",
                ),
                None,
            )
            role_id = role.id

    async def edit(name):
        async with async_session() as db:
            async with db.begin():
                current = await db.get(User, actor_id)
                role = await access_service.edit_access_role(
                    db,
                    current,
                    identity,
                    role_id,
                    RolePatch(
                        expected_version=1, name=name, reason="Rename the test role concurrently"
                    ),
                    None,
                )
                return role.version

    results = await asyncio.gather(
        edit("Concurrent A"), edit("Concurrent B"), return_exceptions=True
    )
    assert sum(result == 2 for result in results) == 1
    conflicts = [result for result in results if isinstance(result, HTTPException)]
    assert len(conflicts) == 1 and conflicts[0].detail == "ACCESS_VERSION_CONFLICT"
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM audit_events WHERE event_type='access_role_updated'")
            )
            == 1
        )


@pytest.mark.asyncio
async def test_audit_failure_rolls_back_new_role_and_grants(monkeypatch):
    async with async_session() as db:
        actor = (
            await db.execute(select(User).where(User.auth_user_id == "integration-super"))
        ).scalar_one()
    identity = {
        "sub": "integration-super",
        "session_id": "integration-super-session",
        "super_admin_elevated": True,
        "super_admin_elevated_at": int(time.time()),
        "super_admin_elevated_until": int(time.time()) + 86400,
    }

    async def fail(*args, **kwargs):
        raise RuntimeError("Injected audit failure")

    monkeypatch.setattr(access_service, "record_event", fail)
    with pytest.raises(RuntimeError, match="Injected audit failure"):
        async with async_session() as db:
            async with db.begin():
                await access_service.create_access_role(
                    db,
                    actor,
                    identity,
                    RoleCreate(
                        name="Must roll back",
                        base_role="admin",
                        permissions=["reports.read"],
                        reason="Verify transaction rollback behavior",
                    ),
                    None,
                )
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT count(*) FROM access_roles WHERE name='Must roll back'"))
            == 0
        )


@pytest.mark.asyncio
async def test_assignable_role_filtering_precedes_pagination_and_rejects_incoherent_templates(
    api_client,
):
    await assign_role(["staff.read", "staff.manage", "media.read"])
    async with engine.begin() as db:
        for name, grants in [
            ("a too powerful", ["media.read", "media.write"]),
            ("b missing prerequisite", ["media.write"]),
            ("c unknown", ["made.up.permission"]),
            ("d allowed", ["media.read"]),
            ("e allowed empty", []),
        ]:
            role_id = await db.scalar(
                text(
                    "INSERT INTO access_roles(key,name,normalized_name,base_role) "
                    "VALUES(:name,:name,:name,'catalog_staff') RETURNING id"
                ),
                {"name": name},
            )
            for key in grants:
                await db.execute(
                    text(
                        "INSERT INTO access_role_permissions(access_role_id,permission_code) VALUES (:id,:key)"
                    ),
                    {"id": role_id, "key": key},
                )
    headers = {"Authorization": "Bearer admin-token"}
    first = await api_client.get("/api/v1/admin/staff/access-roles?page=1&limit=1", headers=headers)
    assert first.status_code == 200, first.text
    assert first.json()["total"] == 2
    assert [r["name"] for r in first.json()["items"]] == ["d allowed"]
    second = await api_client.get(
        "/api/v1/admin/staff/access-roles?page=2&limit=1", headers=headers
    )
    assert [r["name"] for r in second.json()["items"]] == ["e allowed empty"]


@pytest.mark.asyncio
async def test_existing_super_status_mirrored_auth_audit_redacts_configured_and_inline_secrets(
    api_client, monkeypatch
):
    from app.modules.administration import router as administration
    from app.platform.auth.admin_client import AuthAdminServiceError

    token = install_real_verifier(monkeypatch)
    marker = "synthetic-audit-internal-secret"
    monkeypatch.setattr(settings, "internal_auth_admin_token", marker)

    async def unavailable(*args, **kwargs):
        raise AuthAdminServiceError("synthetic offline cleanup")

    monkeypatch.setattr(administration, "auth_invoke", unavailable)
    async with engine.connect() as db:
        target = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
    now = int(time.time())
    bearer = token(
        "integration-super",
        "integration-super-session",
        role="super_admin",
        super_admin_elevated=True,
        super_admin_elevated_at=now,
        super_admin_elevated_until=now + 3600,
    )
    response = await api_client.patch(
        f"/api/v1/super-admin/users/{target}/status",
        headers={"Authorization": "Bearer " + bearer},
        json={
            "status": "suspended",
            "reason": f"Reviewed secret {marker} and password=synthetic-private-value",
            "confirmation": "admin@example.com",
            "expected_version": 1,
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["cleanup_status"] == "cleanup_pending"
    async with engine.connect() as db:
        audit = await db.scalar(
            text(
                "SELECT metadata::text FROM auth_audit_logs WHERE event_type='super_admin_status_changed' AND portal_user_id=:id"
            ),
            {"id": target},
        )
        assert marker not in audit and "synthetic-private-value" not in audit
        assert "[redacted]" in audit

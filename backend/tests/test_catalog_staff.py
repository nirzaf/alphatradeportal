"""Restricted role boundary and immediate account lifecycle enforcement."""

from datetime import datetime, timezone
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from app.main import app
from app.modules.administration import business_content_router, staff_router
from app.modules.administration.access_models import UserPermissionOverride
from app.modules.administration.content_schemas import BusinessContentPatch
from app.modules.reporting.portal_router import get_portal_data
from app.platform.auth.access import require_catalog_manager, require_role
from app.platform.auth.dependencies import get_current_portal_user
from app.platform.auth.jwt_verifier import get_current_identity
from fastapi import HTTPException
from pydantic import ValidationError
from starlette.requests import Request

from .conftest import FakeResult, FakeSession, make_user, queue_session


@pytest.mark.asyncio
async def test_catalog_staff_requires_email_otp_and_never_becomes_admin():
    staff = make_user(role="catalog_staff")
    assert (
        await require_catalog_manager(
            staff,
            {"mfa": True, "session_id": "staff-session"},
            FakeSession([FakeResult("staff-session")]),
        )
        is staff
    )
    with pytest.raises(HTTPException) as no_otp:
        await require_catalog_manager(staff, {"mfa": False}, FakeSession([]))
    assert no_otp.value.detail == "ADMIN_MFA_REQUIRED"
    with pytest.raises(HTTPException) as no_admin:
        await require_role("admin")(staff, {"mfa": True}, FakeSession([]))
    assert no_admin.value.status_code == 403


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/admin/buyers",
        "/api/v1/admin/orders",
        "/api/v1/admin/staff",
        "/api/v1/super-admin/settings",
        "/api/v1/admin/reporting/retention",
    ],
)
def test_staff_cannot_read_admin_or_super_admin_data(client, path):
    app.dependency_overrides[get_current_portal_user] = lambda: make_user(role="catalog_staff")
    app.dependency_overrides[get_current_identity] = lambda: {"mfa": True, "sub": "staff"}
    queue_session(client)
    response = client.get(path)
    assert response.status_code == 403


@pytest.mark.parametrize("status", ["disabled", "suspended", "pending"])
def test_inactive_staff_denied_even_with_existing_valid_mfa_session(client, status):
    app.dependency_overrides[get_current_portal_user] = lambda: make_user(
        role="catalog_staff", status=status
    )
    app.dependency_overrides[get_current_identity] = lambda: {"mfa": True, "sub": "staff"}
    queue_session(client)
    assert client.get("/api/v1/admin/products").status_code == 403


@pytest.mark.asyncio
async def test_staff_banner_payload_excludes_other_business_settings(monkeypatch):
    actor = make_user(role="catalog_staff")
    from app.modules.administration.runtime_settings import SETTING_DEFAULTS

    monkeypatch.setattr(
        business_content_router, "get_values", AsyncMock(return_value=SETTING_DEFAULTS)
    )
    data = await business_content_router.get_admin_business_content(
        FakeSession([], users=[actor]), actor
    )
    assert set(data["values"]) == set(business_content_router.BANNER_KEYS)
    assert "finance_contact_message" not in data["values"]


@pytest.mark.asyncio
async def test_staff_cannot_change_business_policies():
    body = BusinessContentPatch(
        values={"delivery_enabled": False}, reason="Attempt to change delivery policy"
    )
    with pytest.raises(HTTPException) as error:
        await business_content_router.patch_admin_business_content(
            body,
            Request({"type": "http", "headers": []}),
            FakeSession([]),
            make_user(role="catalog_staff"),
        )
    assert error.value.status_code == 422


@pytest.mark.asyncio
async def test_staff_portal_bootstrap_contains_no_customer_or_financial_data():
    data = await get_portal_data(FakeSession([]), make_user(role="catalog_staff"))
    assert not data.orders and not data.userRetention and not data.retention
    assert data.stats is None


def test_staff_creation_and_update_refuse_role_escalation():
    with pytest.raises(ValidationError):
        staff_router.StaffCreate(
            name="Staff", email="staff@example.com", password="TestingPassword12!", role="admin"
        )
    with pytest.raises(ValidationError):
        staff_router.StaffPatch(role="super_admin")


@pytest.mark.asyncio
@pytest.mark.parametrize("change_status", [False, True])
async def test_staff_edit_cannot_target_an_administrator(change_status):
    actor = make_user(user_id=9, role="admin")
    target = make_user(user_id=1, role="admin")
    results = [FakeResult("admin-session")]
    if change_status:
        results.append(FakeResult(datetime.now(timezone.utc)))
    db = FakeSession(results, users=[actor, target])
    patch = (
        staff_router.StaffPatch(
            status="disabled", expected_version=1, reason="Attempted administrator restriction"
        )
        if change_status
        else staff_router.StaffPatch(name="Attempted administrator edit")
    )
    with pytest.raises(HTTPException) as error:
        await staff_router.update_staff(
            1,
            patch,
            Request({"type": "http", "headers": []}),
            actor,
            {"sub": actor.auth_user_id, "mfa": True, "session_id": "admin-session"},
            db,
        )
    assert error.value.status_code == 404
    assert error.value.detail == "STAFF_NOT_FOUND"
    assert target.contact_name == "Test Buyer"
    assert target.status == "active"
    assert target.access_version == 1
    assert db.added == []


@pytest.mark.asyncio
async def test_staff_can_publish_banner_with_audit(monkeypatch):
    actor = make_user(role="catalog_staff")
    from app.modules.administration.runtime_settings import SETTING_DEFAULTS

    monkeypatch.setattr(
        business_content_router, "get_values", AsyncMock(return_value=SETTING_DEFAULTS)
    )
    monkeypatch.setattr(business_content_router, "invalidate_settings_cache", Mock())
    db = FakeSession([FakeResult(rows=[])], users=[actor])
    result = await business_content_router.patch_admin_business_content(
        BusinessContentPatch(
            values={"promo_banner_active": False}, reason="Staff banner publication test"
        ),
        Request({"type": "http", "headers": []}),
        db,
        actor,
    )
    assert set(result["values"]) == set(business_content_router.BANNER_KEYS)
    assert any(
        getattr(item, "event_type", None) == "admin_business_content_changed" for item in db.added
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("policy_fault", "detail"),
    [
        ("missing_profile", "ACCESS_POLICY_INVALID"),
        ("missing_assignment", "ACCESS_POLICY_INVALID"),
        ("missing_role", "ACCESS_POLICY_INVALID"),
        ("archived_role", "ACCESS_POLICY_INVALID"),
        ("mismatched_persona", "ACCESS_POLICY_INVALID"),
        ("unknown_grant", "ACCESS_POLICY_INVALID"),
        ("unknown_override", "ACCESS_POLICY_INVALID"),
        ("explicit_deny", "INSUFFICIENT_PERMISSION"),
        ("empty_grants", "INSUFFICIENT_PERMISSION"),
    ],
)
async def test_banner_mutation_fails_closed_with_missing_invalid_or_restricted_policy(
    policy_fault, detail
):
    actor = make_user(role="catalog_staff")
    business_result = FakeResult(rows=[])
    db = FakeSession([business_result], users=[actor])
    role_id = actor.access_role_id
    if policy_fault == "missing_profile":
        db.users.clear()
    elif policy_fault == "missing_assignment":
        actor.access_role_id = None
    elif policy_fault == "missing_role":
        db.access_roles.pop(role_id)
    elif policy_fault == "archived_role":
        db.access_roles[role_id].archived_at = db.clock_timestamp
    elif policy_fault == "mismatched_persona":
        db.access_roles[role_id].base_role = "admin"
    elif policy_fault == "unknown_grant":
        db.role_grants[role_id].append("unknown.permission")
    elif policy_fault == "empty_grants":
        db.role_grants[role_id] = []
    else:
        db.permission_overrides[actor.id] = [
            UserPermissionOverride(
                user_id=actor.id,
                permission_code=(
                    "unknown.permission" if policy_fault == "unknown_override" else "banners.write"
                ),
                effect="deny",
                reason="Explicit test restriction",
                changed_by=9,
            )
        ]

    with pytest.raises(HTTPException) as denied:
        await business_content_router.patch_admin_business_content(
            BusinessContentPatch(
                values={"promo_banner_active": False}, reason="Attempt restricted banner update"
            ),
            Request({"type": "http", "headers": []}),
            db,
            actor,
        )

    assert denied.value.status_code == 403
    assert denied.value.detail == detail
    assert db.added == []
    assert db.results == [business_result]


@pytest.mark.asyncio
async def test_support_session_cannot_manage_staff_security():
    with pytest.raises(HTTPException) as error:
        await staff_router.require_staff_administrator(
            make_user(role="admin"), {"support_session_id": "support"}
        )
    assert error.value.status_code == 403


def test_initial_password_preserves_whitespace_and_name_is_trimmed():
    body = staff_router.StaffCreate(
        name="  Staff  ", email="staff@example.com", password="  Password12! "
    )
    assert body.name == "Staff"
    assert body.password == "  Password12! "


@pytest.mark.asyncio
async def test_temporary_password_blocks_catalog_even_after_email_otp():
    staff = make_user(role="catalog_staff")
    staff.password_change_required = True
    with pytest.raises(HTTPException) as error:
        await require_catalog_manager(staff, {"mfa": True}, FakeSession([]))
    assert error.value.detail == "PASSWORD_CHANGE_REQUIRED"


@pytest.mark.asyncio
async def test_staff_token_is_denied_after_its_session_is_revoked():
    with pytest.raises(HTTPException) as error:
        await require_catalog_manager(
            make_user(role="catalog_staff"),
            {"mfa": True, "session_id": "revoked"},
            FakeSession([FakeResult(None)]),
        )
    assert error.value.detail == "STAFF_SESSION_REVOKED"


@pytest.mark.asyncio
async def test_verified_support_grant_replaces_only_staff_own_otp_session_proof():
    from uuid import uuid4

    staff = make_user(user_id=2, role="catalog_staff")
    identity = {
        "mfa": True,
        "sub": staff.auth_user_id,
        "support_session_id": str(uuid4()),
        "support_actor_id": 1,
        "support_target_id": staff.id,
        "support_role": "catalog_staff",
        "super_admin_elevated": False,
    }
    db = FakeSession([])
    assert await require_catalog_manager(staff, identity, db) is staff
    assert not db.statements

    identity["support_role"] = "admin"
    with pytest.raises(HTTPException) as mismatch:
        await require_catalog_manager(staff, identity, FakeSession([]))
    assert mismatch.value.detail == "STAFF_SESSION_REQUIRED"

    identity["support_role"] = "catalog_staff"
    staff.password_change_required = True
    with pytest.raises(HTTPException) as onboarding:
        await require_catalog_manager(staff, identity, FakeSession([]))
    assert onboarding.value.detail == "PASSWORD_CHANGE_REQUIRED"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "credential_rotated", "invitation_sent"),
    [(200, True, True), (503, True, False), (503, False, False)],
)
async def test_admin_resends_invitation_and_provider_failure_is_reported(
    monkeypatch, status, credential_rotated, invitation_sent
):
    actor = make_user(user_id=9, role="admin")
    staff = make_user(role="catalog_staff")
    identity = {"sub": actor.auth_user_id, "mfa": True, "session_id": "admin-session"}
    db = FakeSession(
        [FakeResult("admin-session"), FakeResult(datetime.now(timezone.utc)), FakeResult(staff)],
        users=[actor, staff],
    )
    client = Mock(
        post=AsyncMock(
            return_value=httpx.Response(
                status,
                json={"credentialRotated": credential_rotated, "invitationSent": invitation_sent},
            )
        )
    )
    audit = AsyncMock()
    monkeypatch.setattr(staff_router, "get_http_client", AsyncMock(return_value=client))
    monkeypatch.setattr(staff_router, "record_event", audit)
    if credential_rotated:
        result = await staff_router.resend_staff_invitation(staff.id, actor, identity, db)
        assert result == {
            "ok": invitation_sent,
            "credential_rotated": True,
            "invitation_sent": invitation_sent,
        }
        audit.assert_awaited_once()
        assert audit.await_args.kwargs["actor_id"] == actor.id
        assert audit.await_args.kwargs["target_id"] == staff.id
        assert audit.await_args.kwargs["new"] == {
            "credential_rotated": True,
            "invitation_sent": invitation_sent,
        }
    else:
        with pytest.raises(HTTPException) as error:
            await staff_router.resend_staff_invitation(staff.id, actor, identity, db)
        assert error.value.status_code == 503
        assert error.value.detail == "STAFF_INVITATION_OUTCOME_UNCONFIRMED"
        audit.assert_not_awaited()
    client.post.assert_awaited_once()
    assert client.post.await_args.kwargs["json"] == {
        "actorId": actor.id,
        "actorSessionId": identity["session_id"],
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("notification_sent", [True, False])
async def test_staff_password_reset_forwards_identity_and_auth_owned_receipt(
    monkeypatch, notification_sent
):
    actor = make_user(user_id=9, role="admin")
    staff = make_user(role="catalog_staff")
    identity = {"sub": actor.auth_user_id, "mfa": True, "session_id": "admin-session"}
    db = FakeSession([FakeResult(staff)])
    receipt = {
        "ok": notification_sent,
        "security_committed": True,
        "notification_sent": notification_sent,
        "cutoff": db.clock_timestamp.isoformat(),
        "revoked_count": 2,
    }
    bridge = AsyncMock(return_value=receipt)
    audit = AsyncMock()
    monkeypatch.setattr(staff_router, "credential_security_bridge", bridge)
    monkeypatch.setattr(staff_router, "record_event", audit)

    result = await staff_router.reset_staff_password(staff.id, actor, identity, db)

    assert result == receipt
    bridge.assert_awaited_once_with(
        db,
        identity=identity,
        actor=actor,
        target=staff,
        scope="staff",
        action="password-reset",
        reason="Admin requested staff password recovery",
    )
    query = db.statements[0].compile(compile_kwargs={"literal_binds": True})
    assert "portal_users.role = 'catalog_staff'" in str(query)
    audit.assert_not_awaited()
    assert db.added == []

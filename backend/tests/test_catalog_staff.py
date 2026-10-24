"""Restricted role boundary and immediate account lifecycle enforcement."""

from unittest.mock import AsyncMock, Mock

import pytest
from app.main import app
from app.modules.administration import business_content_router, staff_router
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
    from app.modules.administration.runtime_settings import SETTING_DEFAULTS

    monkeypatch.setattr(
        business_content_router, "get_values", AsyncMock(return_value=SETTING_DEFAULTS)
    )
    data = await business_content_router.get_admin_business_content(
        FakeSession([]), make_user(role="catalog_staff")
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
async def test_staff_edit_cannot_target_an_administrator():
    db = FakeSession([FakeResult(value=None)])
    with pytest.raises(HTTPException) as error:
        await staff_router.update_staff(
            1,
            staff_router.StaffPatch(status="disabled"),
            Request({"type": "http", "headers": []}),
            make_user(role="admin"),
            db,
        )
    assert error.value.status_code == 404
    assert "catalog_staff" in str(db.statements[0].compile(compile_kwargs={"literal_binds": True}))


@pytest.mark.asyncio
async def test_staff_can_publish_banner_with_audit(monkeypatch):
    from app.modules.administration.runtime_settings import SETTING_DEFAULTS

    monkeypatch.setattr(
        business_content_router, "get_values", AsyncMock(return_value=SETTING_DEFAULTS)
    )
    monkeypatch.setattr(business_content_router, "invalidate_settings_cache", Mock())
    db = FakeSession([FakeResult(rows=[])])
    result = await business_content_router.patch_admin_business_content(
        BusinessContentPatch(
            values={"promo_banner_active": False}, reason="Staff banner publication test"
        ),
        Request({"type": "http", "headers": []}),
        db,
        make_user(role="catalog_staff"),
    )
    assert set(result["values"]) == set(business_content_router.BANNER_KEYS)
    assert any(
        getattr(item, "event_type", None) == "admin_business_content_changed" for item in db.added
    )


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
@pytest.mark.parametrize("status", [200, 503])
async def test_admin_resends_invitation_and_provider_failure_is_reported(monkeypatch, status):
    staff = make_user(role="catalog_staff")
    client = Mock(post=AsyncMock(return_value=Mock(status_code=status)))
    monkeypatch.setattr(staff_router, "get_http_client", AsyncMock(return_value=client))
    monkeypatch.setattr(staff_router, "record_event", AsyncMock())
    if status == 200:
        assert await staff_router.resend_staff_invitation(
            staff.id, make_user(role="admin"), FakeSession([FakeResult(staff)])
        ) == {"ok": True}
    else:
        with pytest.raises(HTTPException) as error:
            await staff_router.resend_staff_invitation(
                staff.id, make_user(role="admin"), FakeSession([FakeResult(staff)])
            )
        assert error.value.detail == "STAFF_INVITATION_UNAVAILABLE"

from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from app.platform.auth.access import (
    require_active_user,
    require_catalog_manager,
    require_role,
    require_super_admin,
)
from app.platform.auth.dependencies import resolve_current_portal_user
from app.platform.auth.support import validate_support_grant
from app.platform.observability.audit import record_event
from fastapi import HTTPException

from .conftest import make_user


def grant(**overrides):
    return {
        "sub": "auth-2",
        "support_session_id": str(uuid4()),
        "support_actor_id": 1,
        "support_target_id": 2,
        "support_role": "buyer",
        "super_admin_elevated": False,
        **overrides,
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "overrides",
    [
        {"support_actor_id": "1"},
        {"support_target_id": True},
        {"support_role": "super_admin"},
        {"super_admin_elevated": True},
        {"support_session_id": "invalid"},
    ],
)
async def test_malformed_support_claims_fail_before_database_access(overrides):
    db = AsyncMock()
    with pytest.raises(HTTPException) as error:
        await validate_support_grant(grant(**overrides), db)
    assert error.value.status_code == 401
    db.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_missing_or_revoked_grant_is_rejected():
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one_or_none=lambda: None)
    with pytest.raises(HTTPException) as error:
        await validate_support_grant(grant(), db)
    assert error.value.detail == "SUPPORT_SESSION_EXPIRED"


@pytest.mark.asyncio
async def test_catalog_staff_support_role_is_live_grant_validated():
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one_or_none=lambda: 1)
    identity = grant(support_role="catalog_staff", mfa=True)
    await validate_support_grant(identity, db)
    parameters = db.execute.await_args.args[1]
    assert parameters["role"] == "catalog_staff"

    staff = make_user(user_id=2, role="catalog_staff")
    support_db = AsyncMock()
    assert await require_catalog_manager(staff, identity, support_db) is staff
    support_db.execute.assert_not_awaited()

    identity["support_target_id"] = 3
    with pytest.raises(HTTPException) as error:
        await require_catalog_manager(staff, identity, AsyncMock())
    assert error.value.detail == "STAFF_SESSION_REQUIRED"


@pytest.mark.asyncio
async def test_support_uses_target_permissions_and_never_super_admin():
    buyer = make_user(user_id=2)
    admin = make_user(user_id=3, role="admin")
    admin_grant = grant(support_role="admin", support_target_id=admin.id, mfa=True)
    assert await require_role("buyer")(buyer, grant(), AsyncMock()) is buyer
    support_db = AsyncMock()
    # The live support grant replaces the target Admin's own session proof.
    assert await require_role("admin")(admin, admin_grant, support_db) is admin
    support_db.execute.assert_not_awaited()
    with pytest.raises(HTTPException):
        await require_role("admin")(buyer, grant(), AsyncMock())
    with pytest.raises(HTTPException):
        await require_super_admin(admin, grant(support_role="admin", mfa=True), AsyncMock())
    buyer.status = "suspended"
    with pytest.raises(HTTPException) as error:
        await require_active_user(buyer)
    assert error.value.detail == "ACCOUNT_SUSPENDED"


@pytest.mark.asyncio
async def test_support_activity_does_not_forge_target_last_active_and_audit_keeps_actor(
    monkeypatch,
):
    user = make_user(user_id=2)
    loader = AsyncMock(return_value=user)
    monkeypatch.setattr("app.platform.auth.dependencies._user_loader", loader)
    db = AsyncMock()
    db.info = {}
    db.add = MagicMock()
    claims = grant()
    assert await resolve_current_portal_user(claims, db) is user
    assert user.last_active_at is None
    db.flush.assert_not_awaited()
    await record_event(db, event_type="order.created", actor_id=2, new={"order_number": "TEST-123"})
    event = db.add.call_args.args[0]
    assert event.actor_id == 1
    assert event.new_values["order_number"] == "TEST-123"
    assert event.new_values["support"]["target_id"] == 2


@pytest.mark.asyncio
async def test_role_change_between_verification_and_profile_load_fails_closed(monkeypatch):
    monkeypatch.setattr(
        "app.platform.auth.dependencies._user_loader",
        AsyncMock(return_value=make_user(user_id=2, role="super_admin")),
    )
    with pytest.raises(HTTPException) as error:
        await resolve_current_portal_user(grant(), AsyncMock())
    assert error.value.detail == "SUPPORT_TARGET_CHANGED"

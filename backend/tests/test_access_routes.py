"""Access route projections and workflows with production service authorization."""

from uuid import uuid4

import httpx
import pytest
from app.modules.administration import access_router as routes
from app.modules.administration import staff_router as staff_routes
from app.modules.administration import user_security_router as security_routes
from app.modules.administration.access_models import UserPermissionOverride
from app.modules.administration.access_schemas import (
    OverrideIn,
    RevokeSessionCommand,
    RoleCreate,
    RolePatch,
    VersionedCommand,
)
from fastapi import HTTPException
from starlette.requests import Request

from .conftest import FakeResult, FakeSession, make_user
from .test_access_services import (
    REASON,
    AccessStore,
    audits,
    custom_role,
    identity,
    install_client,
    replacement,
    session_list_payload,
    store_for,
)


def request():
    return Request({"type": "http", "headers": [(b"x-request-id", b"route-request")]})


@pytest.mark.asyncio
async def test_role_route_roundtrip_carries_request_id_and_returns_current_grants():
    db, actor, _ = store_for()
    created = await routes.new_access_role(
        RoleCreate(
            name="Banner team",
            base_role="catalog_staff",
            permissions=["banners.write"],
            reason=REASON,
        ),
        request(),
        actor,
        identity(actor),
        db,
    )
    edited = await routes.patch_access_role(
        created.id,
        RolePatch(
            expected_version=1,
            description="Reviewed description",
            permissions=["media.read"],
            reason=REASON,
        ),
        request(),
        actor,
        identity(actor),
        db,
    )
    fetched = await routes.get_access_role(created.id, actor, db)
    assert fetched == edited and fetched.permissions == ["media.read"]
    assert fetched.description == "Reviewed description" and fetched.version == 2
    archived = await routes.archive_access_role(
        created.id,
        VersionedCommand(expected_version=2, reason=REASON),
        request(),
        actor,
        identity(actor),
        db,
    )
    assert archived.archived_at == db.clock_timestamp and archived.version == 3
    assert [e.event_type for e in audits(db)] == [
        "access_role_created",
        "access_role_updated",
        "access_role_archived",
    ]
    assert all(e.actor_id == actor.id and e.request_id == "route-request" for e in audits(db))


@pytest.mark.asyncio
async def test_ordinary_admin_cannot_create_global_role_through_route():
    db, actor, _ = store_for(actor_role="admin")
    with pytest.raises(HTTPException) as denied:
        await routes.new_access_role(
            RoleCreate(name="Unauthorized", base_role="admin", permissions=[], reason=REASON),
            request(),
            actor,
            identity(actor),
            db,
        )
    assert denied.value.detail == "INSUFFICIENT_PERMISSION"
    assert not db.added


@pytest.mark.asyncio
async def test_role_detail_missing_is_not_an_empty_success():
    db, actor, _ = store_for()
    with pytest.raises(HTTPException) as missing:
        await routes.get_access_role(9999, actor, db)
    assert missing.value.status_code == 404 and missing.value.detail == "ACCESS_ROLE_NOT_FOUND"


@pytest.mark.asyncio
@pytest.mark.parametrize("scope", ["staff", "super_admin"])
async def test_assignment_routes_return_updated_access_and_keep_target_scope(scope):
    db, actor, target = store_for(actor_role="admin" if scope == "staff" else "super_admin")
    role = custom_role(db)
    body = replacement(
        role, overrides=[OverrideIn(permission="banners.write", effect="deny", reason=REASON)]
    )
    if scope == "staff":
        result = await routes.put_staff_access(
            target.id, body, request(), actor, identity(actor), db
        )
        fetched = await routes.get_staff_access(target.id, actor, identity(actor), db)
    else:
        result = await routes.put_user_access(
            target.id, body, request(), actor, identity(actor), db
        )
        fetched = await routes.get_user_access(target.id, actor, db)
    assert result.access_version == fetched.access_version == 2
    assert fetched.access_role.id == role.id and fetched.effective_permissions == []
    assert [(o.permission, o.effect) for o in fetched.overrides] == [("banners.write", "deny")]
    assert audits(db)[0].request_id == "route-request"


@pytest.mark.asyncio
@pytest.mark.parametrize("scope", ["staff", "super_admin"])
async def test_access_read_missing_target_is_explicit(scope):
    db, actor, _ = store_for(actor_role="admin" if scope == "staff" else "super_admin")
    with pytest.raises(HTTPException) as missing:
        if scope == "staff":
            await routes.get_staff_access(9999, actor, identity(actor), db)
        else:
            await routes.get_user_access(9999, actor, db)
    assert missing.value.status_code == 404
    assert missing.value.detail == ("STAFF_NOT_FOUND" if scope == "staff" else "USER_NOT_FOUND")


@pytest.mark.asyncio
async def test_support_access_exposes_target_business_access_without_security_overrides():
    target = make_user(role="admin")
    db = AccessStore(target)
    db.permission_overrides[target.id] = [
        UserPermissionOverride(
            user_id=target.id,
            permission_code="staff.sessions.read",
            effect="allow",
            reason=REASON,
            changed_by=9,
        )
    ]
    result = await routes.my_access(target, {"support_session_id": str(uuid4())}, db)
    assert result.portal_role == "admin" and "banners.write" in result.effective_permissions
    assert not any(key.startswith("staff.") for key in result.effective_permissions)
    assert result.overrides == []
    assert "SUPPORT_SECURITY_ACTION_FORBIDDEN" in result.restrictions


@pytest.mark.asyncio
@pytest.mark.parametrize("empty", [True, False])
async def test_role_directory_projects_batched_grants_and_assignment_counts(empty):
    actor = make_user(role="super_admin")
    role = custom_role(AccessStore())
    results = [FakeResult(0 if empty else 7), FakeResult(rows=[] if empty else [(role, 4)])]
    if not empty:
        results.append(FakeResult(rows=[(role.id, "banners.write")]))
    db = FakeSession(results)
    result = await routes.list_access_roles(
        actor, db, page=2, limit=1, search="Banner", base_role="catalog_staff", archived=False
    )
    assert (result.total, result.page, result.limit) == (0 if empty else 7, 2, 1)
    if empty:
        assert result.items == []
    else:
        (item,) = result.items
        assert item.permissions == ["banners.write"] and item.assigned_user_count == 4
        assert item.id == role.id and item.version == 3
    assert db.results == []


@pytest.mark.asyncio
async def test_assignable_directory_requires_real_management_grant_and_preserves_counts():
    db, actor, _ = store_for(actor_role="admin")
    role = custom_role(db)
    db.results = [
        FakeResult("actor-session"),
        FakeResult(1),
        FakeResult(rows=[role]),
        FakeResult(rows=[(role.id, "banners.write")]),
        FakeResult(rows=[(role.id, 2)]),
    ]
    result = await routes.assignable_roles(actor, identity(actor), db, page=1, limit=25)
    (item,) = result.items
    assert result.total == 1 and item.assigned_user_count == 2
    assert item.permissions == ["banners.write"]
    db.role_grants[actor.access_role_id].remove("staff.manage")
    with pytest.raises(HTTPException) as denied:
        await routes.assignable_roles(actor, identity(actor), db, page=1, limit=25)
    assert denied.value.detail == "INSUFFICIENT_PERMISSION"


@pytest.mark.asyncio
async def test_own_session_routes_preserve_normal_subject_current_session_and_command_id(
    monkeypatch,
):
    user = make_user(user_id=2)
    db = AccessStore(user)
    claims = identity(user)
    calls, _ = install_client(monkeypatch, db, payload=session_list_payload())
    listing = await security_routes.own_sessions(claims, db, page=1, limit=25)
    assert listing.active_session_count == 0
    command = RevokeSessionCommand(operation_id=uuid4())
    receipt = {
        "outcome": "success",
        "revoked_count": 1,
        "current_session_revoked": False,
        "cutoff": db.clock_timestamp.isoformat(),
        "operation_id": str(command.operation_id),
    }
    revoke_calls, _ = install_client(monkeypatch, db, payload=receipt)
    result = await security_routes.revoke_own_other_sessions(command, claims, db)
    assert result.operation_id == str(command.operation_id) and result.revoked_count == 1
    assert calls[0][1]["scope"] == "self" and calls[0][1]["actorId"] == user.id
    assert revoke_calls[0][1]["mode"] == "others"
    assert revoke_calls[0][1]["currentSessionId"] == claims["session_id"]
    assert revoke_calls[0][0].endswith(f"/{user.auth_user_id}/sessions/revoke")


@pytest.mark.asyncio
async def test_profileless_activity_is_denied_and_support_cannot_list_own_sessions():
    db = AccessStore()
    with pytest.raises(HTTPException) as missing:
        await security_routes.own_security_activity({"sub": "unlinked"}, db, page=1, limit=25)
    assert missing.value.detail == "PORTAL_PROFILE_REQUIRED"
    with pytest.raises(HTTPException) as denied:
        await security_routes.own_sessions(
            {"sub": "unlinked", "support_session_id": str(uuid4())}, db, page=1, limit=25
        )
    assert denied.value.detail == "SUPPORT_SECURITY_ACTION_FORBIDDEN"
    assert db.commits == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("invitation_sent", [True, False, None])
async def test_staff_creation_uses_authorized_role_and_preserves_unknown_invitation_delivery(
    monkeypatch, invitation_sent
):
    db, actor, target = store_for(actor_role="admin")
    target.contact_name = "New staff"
    target.email = "staff@example.com"
    payload = {"id": target.id}
    if invitation_sent is not None:
        payload["invitationSent"] = invitation_sent
    calls, factory = install_client(monkeypatch, db, payload=payload)
    monkeypatch.setattr(staff_routes, "get_http_client", factory)
    body = staff_routes.StaffCreate(
        name=target.contact_name, email=target.email, password="TestingPassword12!"
    )
    result = await staff_routes.create_staff(body, actor, identity(actor), db)
    assert result.id == target.id and result.access_role_id == target.access_role_id
    assert result.invitation_sent is invitation_sent
    assert calls[0][1]["accessRoleId"] == target.access_role_id
    assert calls[0][1]["actorId"] == actor.id
    assert calls[0][1]["actorSessionId"] == identity(actor)["session_id"]
    assert db.added == [], "Auth owner persists identity, profile, assignment and audit together"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("fault", "status", "expected"),
    [
        ("email_conflict", 409, "EMAIL_ALREADY_EXISTS"),
        ("step_up", 403, "ADMIN_STEP_UP_REQUIRED"),
        ("delegation", 403, "DELEGATION_NOT_ALLOWED"),
        ("structured_error", 403, "STAFF_CREATION_OUTCOME_UNCONFIRMED"),
        ("generic_conflict", 409, "STAFF_CREATION_OUTCOME_UNCONFIRMED"),
        ("transport", 200, "STAFF_CREATION_OUTCOME_UNCONFIRMED"),
        ("invalid_json", 200, "STAFF_CREATION_OUTCOME_UNCONFIRMED"),
        ("boolean_id", 200, "STAFF_CREATION_OUTCOME_UNCONFIRMED"),
        ("string_id", 200, "STAFF_CREATION_OUTCOME_UNCONFIRMED"),
        ("missing_profile", 200, "STAFF_CREATION_OUTCOME_UNCONFIRMED"),
    ],
)
async def test_staff_creation_preserves_known_denials_and_never_guesses_unknown_effect(
    monkeypatch, fault, status, expected
):
    db, actor, target = store_for(actor_role="admin")
    payload = {"id": target.id}
    codes = {
        "email_conflict": "EMAIL_ALREADY_EXISTS",
        "step_up": "ADMIN_STEP_UP_REQUIRED",
        "delegation": "DELEGATION_NOT_ALLOWED",
    }
    if fault in codes:
        payload = {"error": codes[fault]}
    if fault == "structured_error":
        payload = {"error": {"provider": "private-sentinel"}}
    if fault == "generic_conflict":
        payload = {"error": "private-sentinel"}
    if fault == "boolean_id":
        payload["id"] = True
    if fault == "string_id":
        payload["id"] = str(target.id)
    if fault == "missing_profile":
        db.users.pop(target.id)
    _, factory = install_client(
        monkeypatch,
        db,
        status=status,
        payload=payload,
        failure=httpx.ConnectError("private-sentinel") if fault == "transport" else None,
        raw_content=b"{" if fault == "invalid_json" else None,
    )
    monkeypatch.setattr(staff_routes, "get_http_client", factory)
    with pytest.raises(HTTPException) as denied:
        await staff_routes.create_staff(
            staff_routes.StaffCreate(
                name="Staff", email="staff@example.com", password="TestingPassword12!"
            ),
            actor,
            identity(actor),
            db,
        )
    assert denied.value.detail == expected
    assert denied.value.status_code == (status if fault in codes else 503)
    assert db.added == []

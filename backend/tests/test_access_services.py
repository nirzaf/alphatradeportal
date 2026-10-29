"""Behavioral policy-management tests; PostgreSQL owns locking/rollback proof."""

import time
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from app.modules.administration import access_service as access
from app.modules.administration import staff_service as staff
from app.modules.administration import user_security_service as security
from app.modules.administration.access_models import (
    AccessRole,
    AccessRolePermission,
    UserPermissionOverride,
)
from app.modules.administration.access_schemas import (
    AccessReplace,
    OverrideIn,
    RevokeSessionCommand,
    RoleCreate,
    RolePatch,
    VersionedCommand,
)
from app.modules.buyers.models import User
from app.platform.auth.admin_client import AuthAdminServiceError
from app.platform.observability.audit import AuditEvent
from fastapi import HTTPException
from sqlalchemy.sql.dml import Delete

from .conftest import FakeResult, FakeSession, make_user

REASON = "Reviewed operational access change"


class AccessStore(FakeSession):
    """Persist explicit role/grant rows while running production authorization.

    This adapter models isolated reads/writes, never database transactions or
    concurrent SQL evaluation. Unknown query shapes keep the base fake's failure.
    """

    def __init__(self, *users, results=()):
        super().__init__(results, users=users)
        self.commits = 0
        self.flushed = set()
        self.policy_deletes = []

    async def execute(self, statement, *args, **kwargs):
        params = statement.compile().params
        descriptions = getattr(statement, "column_descriptions", [])
        if len(descriptions) == 1 and descriptions[0].get("expr") is User:
            if set(params) <= {"id_1", "role_1"} and isinstance(params.get("id_1"), int):
                user = self.users.get(params["id_1"])
                if user is not None and "role_1" in params and user.role != params["role_1"]:
                    user = None
                return FakeResult(user)
            if set(params) == {"auth_user_id_1"}:
                return FakeResult(
                    next(
                        (
                            u
                            for u in self.users.values()
                            if u.auth_user_id == params["auth_user_id_1"]
                        ),
                        None,
                    )
                )
        if isinstance(statement, Delete):
            self.policy_deletes.append(statement.table.name)
            if statement.table.name == "access_role_permissions":
                self.role_grants[params["access_role_id_1"]] = []
            elif statement.table.name == "user_permission_overrides":
                self.permission_overrides[params["user_id_1"]] = []
            else:
                raise AssertionError("Unmodeled delete")
            return FakeResult()
        if len(descriptions) == 1 and descriptions[0].get("entity") is AccessRole:
            roles = list(self.access_roles.values())
            if set(params) == {"key_1"}:
                return FakeResult(next((r for r in roles if r.key == params["key_1"]), None))
            if "normalized_name_1" in params:
                matches = [
                    r
                    for r in roles
                    if r.normalized_name == params["normalized_name_1"]
                    and r.base_role == params["base_role_1"]
                    and r.id != params.get("id_1")
                ]
                return FakeResult(matches[0].id if matches else None)
            identifiers = params.get("id_1")
            if isinstance(identifiers, list):
                return FakeResult(rows=[r for r in roles if r.id in identifiers])
            if isinstance(identifiers, int):
                return FakeResult(self.access_roles.get(identifiers))
        if (
            len(descriptions) == 1
            and descriptions[0].get("entity") is UserPermissionOverride
            and "access_role_id_1" in params
        ):
            ids = {
                u.id for u in self.users.values() if u.access_role_id == params["access_role_id_1"]
            }
            return FakeResult(
                rows=[
                    o for uid, rows in self.permission_overrides.items() if uid in ids for o in rows
                ]
            )
        if (
            len(descriptions) == 1
            and descriptions[0].get("entity") is None
            and "access_role_id_1" in params
            and statement.get_final_froms() == [User.__table__]
        ):
            return FakeResult(
                sum(u.access_role_id == params["access_role_id_1"] for u in self.users.values())
            )
        return await super().execute(statement, *args, **kwargs)

    async def flush(self):
        for row in self.added:
            if id(row) in self.flushed:
                continue
            if isinstance(row, AccessRole):
                if row.id is None:
                    row.id = max(self.access_roles) + 1
                self.access_roles[row.id] = row
            elif isinstance(row, AccessRolePermission):
                grants = self.role_grants.setdefault(row.access_role_id, [])
                if row.permission_code not in grants:
                    grants.append(row.permission_code)
            elif isinstance(row, UserPermissionOverride):
                rows = self.permission_overrides.setdefault(row.user_id, [])
                if row not in rows:
                    rows.append(row)
            self.flushed.add(id(row))

    async def commit(self):
        self.commits += 1

    async def scalars(self, statement):
        return (await self.execute(statement)).scalars()


def identity(actor):
    now = int(time.time())
    return {
        "sub": actor.auth_user_id,
        "session_id": "actor-session",
        "mfa": True,
        "super_admin_elevated": actor.role == "super_admin",
        "super_admin_elevated_at": now,
        "super_admin_elevated_until": now + 3600,
    }


def store_for(*, actor_role="super_admin", target_role="catalog_staff"):
    actor = make_user(user_id=9, role=actor_role)
    target = make_user(user_id=2, role=target_role)
    db = AccessStore(
        actor, target, results=[FakeResult("actor-session"), FakeResult(datetime.now(timezone.utc))]
    )
    return db, actor, target


def custom_role(db, *, persona="catalog_staff", grants=("banners.write",)):
    role = AccessRole(
        id=100,
        key="custom_reviewed",
        name="Banner editors",
        normalized_name="banner editors",
        base_role=persona,
        description="Reviewed scope",
        version=3,
        is_system=False,
    )
    db.access_roles[role.id] = role
    db.role_grants[role.id] = list(grants)
    return role


def replacement(role, *, version=1, overrides=()):
    return AccessReplace(
        access_role_id=role.id, expected_version=version, reason=REASON, overrides=list(overrides)
    )


def audits(db):
    return [row for row in db.added if isinstance(row, AuditEvent)]


@pytest.mark.asyncio
async def test_create_role_persists_finite_grants_and_actor_attributed_audit():
    db, actor, _ = store_for()
    body = RoleCreate(
        name="  Banner editors  ",
        base_role="catalog_staff",
        permissions=["banners.write"],
        reason=REASON,
    )
    role = await access.create_access_role(db, actor, identity(actor), body, "request-create")
    await db.flush()
    dto = await access.role_out(db, role)
    assert dto.name == "Banner editors" and dto.permissions == ["banners.write"]
    assert dto.assigned_user_count == 0 and dto.version == 1 and not dto.is_system
    (event,) = audits(db)
    assert (event.actor_id, event.target_id, event.request_id, event.reason) == (
        actor.id,
        str(role.id),
        "request-create",
        REASON,
    )
    assert event.new_values == {
        "permissions": ["banners.write"],
        "version": 1,
        "base_role": "catalog_staff",
    }
    assert db.commits == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "fault,code",
    [
        ("ordinary_admin", "INSUFFICIENT_PERMISSION"),
        ("support", "SUPPORT_SECURITY_ACTION_FORBIDDEN"),
        ("stale_step_up", "SUPER_ADMIN_STEP_UP_REQUIRED"),
        ("invalid_grants", "INVALID_PERMISSION_SET"),
        ("duplicate_name", "ACCESS_ROLE_NAME_EXISTS"),
        ("unicode_name", "ACCESS_ROLE_NAME_INVALID"),
    ],
)
async def test_role_creation_rejects_ineligible_actor_or_invalid_policy_before_writes(fault, code):
    db, actor, _ = store_for(actor_role="admin" if fault == "ordinary_admin" else "super_admin")
    claims = identity(actor)
    if fault == "support":
        claims["support_session_id"] = str(uuid4())
    if fault == "stale_step_up":
        claims["super_admin_elevated_at"] -= 1800
    if fault == "duplicate_name":
        custom_role(db)
    body = RoleCreate(
        name="ß" * 80 if fault == "unicode_name" else "Banner editors",
        base_role="catalog_staff",
        permissions=["unknown.permission"] if fault == "invalid_grants" else ["banners.write"],
        reason=REASON,
    )
    with pytest.raises(HTTPException) as denied:
        await access.create_access_role(db, actor, claims, body, None)
    assert denied.value.detail == code
    assert not db.added and db.commits == 0


@pytest.mark.asyncio
async def test_role_metadata_edit_preserves_grants_and_explicit_null_clears_description():
    db, actor, _ = store_for()
    role = custom_role(db)
    result = await access.edit_access_role(
        db,
        actor,
        identity(actor),
        role.id,
        RolePatch(expected_version=3, reason=REASON, name="New name", description=None),
        "edit",
    )
    assert result.name == "New name" and result.normalized_name == "new name"
    assert result.description is None and result.version == 4 and result.updated_by == actor.id
    assert db.role_grants[role.id] == ["banners.write"]
    (event,) = audits(db)
    assert event.previous_values == {"permissions": ["banners.write"], "version": 3}
    assert event.new_values == {
        "permissions": ["banners.write"],
        "version": 4,
        "affected_user_count": 0,
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "fault,code",
    [
        ("missing", "ACCESS_ROLE_NOT_FOUND"),
        ("system", "SYSTEM_ACCESS_ROLE_IMMUTABLE"),
        ("version", "ACCESS_VERSION_CONFLICT"),
        ("archived", "ACCESS_ROLE_ARCHIVED"),
        ("invalid_grants", "INVALID_PERMISSION_SET"),
        ("invalid_existing_override", "INVALID_PERMISSION_SET"),
    ],
)
async def test_role_edit_failure_leaves_version_grants_and_audit_unchanged(fault, code):
    db, actor, target = store_for()
    role = custom_role(db)
    if fault == "missing":
        db.access_roles.pop(role.id)
    if fault == "system":
        role.is_system = True
    if fault == "archived":
        role.archived_at = db.clock_timestamp
    if fault == "invalid_existing_override":
        target.access_role_id = role.id
        db.permission_overrides[target.id] = [
            UserPermissionOverride(
                user_id=target.id,
                permission_code="catalog.write",
                effect="allow",
                reason=REASON,
                changed_by=actor.id,
            )
        ]
    body = RolePatch(
        expected_version=2 if fault == "version" else 3,
        reason=REASON,
        permissions=["catalog.write"]
        if fault == "invalid_grants"
        else ["media.read"]
        if fault == "invalid_existing_override"
        else ["banners.write"],
    )
    with pytest.raises(HTTPException) as denied:
        await access.edit_access_role(db, actor, identity(actor), role.id, body, None)
    assert denied.value.detail == code
    assert role.version == 3 and db.role_grants[role.id] == ["banners.write"]
    assert audits(db) == [] and db.commits == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("assigned", [False, True])
async def test_archive_unused_role_and_reject_assigned_role(assigned):
    db, actor, target = store_for()
    role = custom_role(db)
    if assigned:
        target.access_role_id = role.id
    command = VersionedCommand(expected_version=3, reason=REASON)
    if assigned:
        with pytest.raises(HTTPException) as denied:
            await access.edit_access_role(
                db, actor, identity(actor), role.id, command, None, archive=True
            )
        assert denied.value.detail == "ACCESS_ROLE_IN_USE"
        assert role.archived_at is None and not audits(db)
    else:
        await access.edit_access_role(
            db, actor, identity(actor), role.id, command, None, archive=True
        )
        assert role.archived_at == db.clock_timestamp and role.version == 4
        assert audits(db)[0].event_type == "access_role_archived"


@pytest.mark.asyncio
async def test_explicit_empty_role_grants_remove_permissions_without_deleting_role():
    db, actor, target = store_for()
    role = custom_role(db)
    target.access_role_id = role.id
    await access.edit_access_role(
        db,
        actor,
        identity(actor),
        role.id,
        RolePatch(expected_version=3, permissions=[], reason=REASON),
        None,
    )
    await db.flush()
    result = await access.effective_access_out(db, target, refresh=True)
    assert result.policy_state == "valid" and result.effective_permissions == []
    assert role.id in db.access_roles and role.version == 4
    assert audits(db)[0].new_values["affected_user_count"] == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("actor_role", ["admin", "super_admin"])
async def test_assignment_replaces_overrides_and_versions_target_with_one_audit(actor_role):
    db, actor, target = store_for(actor_role=actor_role)
    role = custom_role(db)
    db.permission_overrides[target.id] = [
        UserPermissionOverride(
            user_id=target.id,
            permission_code="media.read",
            effect="deny",
            reason=REASON,
            changed_by=actor.id,
        )
    ]
    body = replacement(
        role, overrides=[OverrideIn(permission="banners.write", effect="deny", reason=REASON)]
    )
    result = await access.replace_user_access(
        db, actor, identity(actor), target.id, body, "assignment", staff_only=actor_role == "admin"
    )
    dto = await access.effective_access_out(db, result, refresh=True)
    assert target.access_role_id == role.id and target.access_version == 2
    assert dto.policy_state == "valid" and dto.effective_permissions == []
    assert [(o.permission, o.effect) for o in dto.overrides] == [("banners.write", "deny")]
    (event,) = audits(db)
    assert (event.actor_id, event.target_id, event.request_id) == (
        actor.id,
        str(target.id),
        "assignment",
    )
    assert event.previous_values == {"access_role_id": 2, "access_version": 1}
    assert event.new_values == {
        "access_role_id": role.id,
        "access_version": 2,
        "effective_permissions": [],
    }
    assert db.commits == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "fault,code",
    [
        ("missing_target", "STAFF_NOT_FOUND"),
        ("buyer", "DELEGATION_NOT_ALLOWED"),
        ("self", "DELEGATION_NOT_ALLOWED"),
        ("version", "ACCESS_VERSION_CONFLICT"),
        ("missing_role", "INVALID_PERMISSION_SET"),
        ("archived_role", "INVALID_PERMISSION_SET"),
        ("wrong_persona", "INVALID_PERMISSION_SET"),
        ("invalid_override", "INVALID_PERMISSION_SET"),
        ("delegation", "DELEGATION_NOT_ALLOWED"),
    ],
)
async def test_assignment_denies_invalid_target_role_version_and_delegation(fault, code):
    db, actor, target = store_for(
        actor_role="admin" if fault == "delegation" else "super_admin",
        target_role="buyer" if fault == "buyer" else "catalog_staff",
    )
    role = custom_role(db)
    if fault == "missing_target":
        db.users.pop(target.id)
    if fault == "missing_role":
        db.access_roles.pop(role.id)
    if fault == "archived_role":
        role.archived_at = db.clock_timestamp
    if fault == "wrong_persona":
        role.base_role = "admin"
    if fault == "delegation":
        db.role_grants[actor.access_role_id].remove("banners.write")
    body = replacement(
        role,
        version=2 if fault == "version" else 1,
        overrides=[OverrideIn(permission="unknown.permission", effect="allow", reason=REASON)]
        if fault == "invalid_override"
        else [],
    )
    with pytest.raises(HTTPException) as denied:
        await access.replace_user_access(
            db,
            actor,
            identity(actor),
            actor.id if fault == "self" else target.id,
            body,
            None,
            staff_only=fault == "delegation",
        )
    assert denied.value.detail == code
    assert target.access_version == 1 and target.sessions_valid_after is None
    assert not db.added and db.commits == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "status,password_required,missing_policy",
    [
        ("active", False, False),
        ("disabled", False, False),
        ("active", True, False),
        ("active", False, True),
    ],
)
async def test_effective_access_hides_business_grants_for_restricted_or_invalid_staff(
    status, password_required, missing_policy
):
    db, _, target = store_for()
    target.status = status
    target.password_change_required = password_required
    if missing_policy:
        target.access_role_id = None
    dto = await access.effective_access_out(db, target)
    assert bool(dto.effective_permissions) is (
        status == "active" and not password_required and not missing_policy
    )
    assert dto.policy_state == ("invalid" if missing_policy else "valid")
    assert dto.restrictions == (
        ["ACCOUNT_NOT_ACTIVE"]
        if status != "active"
        else ["PASSWORD_CHANGE_REQUIRED"]
        if password_required
        else ["ACCESS_POLICY_INVALID"]
        if missing_policy
        else []
    )


@pytest.mark.asyncio
async def test_audit_failure_propagates_without_a_service_commit(monkeypatch):
    db, actor, _ = store_for()
    audit = AsyncMock(side_effect=RuntimeError("audit storage unavailable"))
    monkeypatch.setattr(access, "record_event", audit)
    with pytest.raises(RuntimeError, match="audit storage unavailable"):
        await access.create_access_role(
            db,
            actor,
            identity(actor),
            RoleCreate(
                name="No unaudited success", base_role="admin", permissions=[], reason=REASON
            ),
            None,
        )
    assert db.commits == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["disabled", "suspended", "active"])
async def test_staff_lifecycle_cutoff_version_reason_and_actor_audit(status):
    db, actor, target = store_for(actor_role="admin")
    target.status = "suspended" if status == "active" else "active"
    result = await staff.transition_staff_account(
        db,
        actor,
        identity(actor),
        target.id,
        status=status,
        expected_version=1,
        reason=REASON,
        request_id="lifecycle",
        name="New staff name",
    )
    assert result.status == status and result.access_version == 2
    assert (
        result.contact_name == "New staff name"
        and result.sessions_valid_after == db.clock_timestamp
    )
    assert result.status_reason == (None if status == "active" else REASON)
    (event,) = audits(db)
    assert event.actor_id == actor.id and event.target_id == str(target.id)
    assert event.new_values["sessions_valid_after"] == db.clock_timestamp.isoformat()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "fault,code",
    [
        ("version", "ACCESS_VERSION_CONFLICT"),
        ("noop", "INVALID_STAFF_TRANSITION"),
        ("reason", "INVALID_SECURITY_REASON"),
        ("restore_invalid_policy", "ACCESS_POLICY_INVALID"),
        ("stale_otp", "ADMIN_STEP_UP_REQUIRED"),
    ],
)
async def test_staff_lifecycle_validation_prevents_mutation(fault, code):
    db, actor, target = store_for(actor_role="admin")
    if fault == "restore_invalid_policy":
        target.status = "suspended"
        target.access_role_id = None
    if fault == "stale_otp":
        db.results[-1] = FakeResult(datetime.now(timezone.utc) - timedelta(minutes=16))
    previous = target.status
    with pytest.raises(HTTPException) as denied:
        await staff.transition_staff_account(
            db,
            actor,
            identity(actor),
            target.id,
            status="active" if fault in {"noop", "restore_invalid_policy"} else "disabled",
            expected_version=2 if fault == "version" else 1,
            reason="short" if fault == "reason" else REASON,
            request_id=None,
        )
    assert denied.value.detail == code
    assert target.status == previous and target.access_version == 1
    assert target.sessions_valid_after is None and not audits(db)


@pytest.mark.asyncio
@pytest.mark.parametrize("outcome", ["success", "pending", "not_required", "missing_cutoff"])
async def test_staff_cleanup_is_bounded_and_reports_partial_failure(monkeypatch, outcome):
    target = make_user(role="catalog_staff", status="disabled")
    target.sessions_valid_after = datetime.now(timezone.utc)
    invoke = AsyncMock(
        side_effect=AuthAdminServiceError("unavailable") if outcome == "pending" else None
    )
    monkeypatch.setattr(staff, "invoke", invoke)
    if outcome == "not_required":
        target.auth_user_id = None
    if outcome == "missing_cutoff":
        target.sessions_valid_after = None
        with pytest.raises(RuntimeError, match="captured session cutoff"):
            await staff.cleanup_sessions_after_commit(target, request_id=None)
        invoke.assert_not_awaited()
    else:
        assert await staff.cleanup_sessions_after_commit(target, request_id=None) == outcome
        if outcome == "not_required":
            invoke.assert_not_awaited()
        else:
            invoke.assert_awaited_once_with(
                target.auth_user_id,
                "revoke-sessions",
                payload={"cutoff": target.sessions_valid_after.isoformat()},
            )
    assert target.status == "disabled"


@pytest.mark.asyncio
async def test_template_grant_change_preserves_valid_existing_exceptions():
    db, actor, target = store_for()
    role = custom_role(db)
    target.access_role_id = role.id
    exception = UserPermissionOverride(
        user_id=target.id,
        permission_code="banners.write",
        effect="deny",
        reason=REASON,
        changed_by=actor.id,
    )
    db.permission_overrides[target.id] = [exception]
    await access.edit_access_role(
        db,
        actor,
        identity(actor),
        role.id,
        RolePatch(expected_version=3, permissions=["media.read"], reason=REASON),
        None,
    )
    await db.flush()
    result = await access.effective_access_out(db, target, refresh=True)
    assert result.effective_permissions == ["media.read"]
    assert [(o.permission, o.effect) for o in result.overrides] == [("banners.write", "deny")]
    assert audits(db)[0].new_values["permissions"] == ["media.read"]


@pytest.mark.asyncio
async def test_empty_override_replacement_removes_old_denials():
    db, actor, target = store_for(actor_role="admin")
    role = custom_role(db)
    db.permission_overrides[target.id] = [
        UserPermissionOverride(
            user_id=target.id,
            permission_code="banners.write",
            effect="deny",
            reason=REASON,
            changed_by=actor.id,
        )
    ]
    await access.replace_user_access(
        db, actor, identity(actor), target.id, replacement(role), None, staff_only=True
    )
    dto = await access.effective_access_out(db, target, refresh=True)
    assert dto.overrides == [] and dto.effective_permissions == ["banners.write"]
    assert target.access_version == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("persona", ["buyer", "super_admin"])
async def test_nonstaff_access_has_no_delegated_permissions_or_role(persona):
    user = make_user(role=persona, status="disabled")
    user.password_change_required = True
    dto = await access.effective_access_out(AccessStore(user), user)
    assert dto.policy_state == "not_applicable" and dto.access_role is None
    assert dto.effective_permissions == [] and dto.overrides == []
    assert dto.restrictions == ["ACCOUNT_NOT_ACTIVE", "PASSWORD_CHANGE_REQUIRED"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "fault,code",
    [
        ("support", "SUPPORT_SECURITY_ACTION_FORBIDDEN"),
        ("ordinary_admin_global", "INSUFFICIENT_PERMISSION"),
        ("missing_target", "STAFF_NOT_FOUND"),
        ("wrong_target_class", "STAFF_NOT_FOUND"),
    ],
)
async def test_security_target_authorization_rejects_scope_and_target_violations(fault, code):
    db, actor, target = store_for(
        actor_role="admin",
        target_role="admin" if fault == "wrong_target_class" else "catalog_staff",
    )
    claims = identity(actor)
    if fault == "support":
        claims["support_session_id"] = str(uuid4())
    if fault == "missing_target":
        db.users.pop(target.id)
    with pytest.raises(HTTPException) as denied:
        await security.authorize_target(
            db,
            actor,
            claims,
            target.id,
            "staff.read",
            staff_only=fault != "ordinary_admin_global",
        )
    assert denied.value.detail == code
    assert db.commits == 0 and not db.added


def session_list_payload():
    return {
        "items": [],
        "total": 0,
        "active_session_count": 0,
        "as_of": datetime.now(timezone.utc).isoformat(),
        "page": 1,
        "limit": 25,
    }


def install_client(monkeypatch, db, *, status=200, payload=None, failure=None, raw_content=None):
    calls = []

    class Client:
        async def post(self, url, **kwargs):
            assert db.commits > 0, "Close the business transaction before remote security I/O"
            calls.append((url, kwargs["json"]))
            if failure:
                raise failure
            if raw_content is not None:
                return httpx.Response(status, content=raw_content)
            return httpx.Response(status, json=payload)

    factory = AsyncMock(return_value=Client())
    monkeypatch.setattr(security, "get_http_client", factory)
    return calls, factory


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["query", "single", "others", "all"])
async def test_session_bridge_preserves_server_command_identity_scope_and_receipt(
    monkeypatch, mode
):
    db, actor, target = store_for()
    claims = identity(actor)
    command = (
        None
        if mode == "query"
        else RevokeSessionCommand(operation_id=uuid4(), reason=REASON, confirmation="USER 2")
    )
    payload = (
        session_list_payload()
        if command is None
        else {
            "outcome": "success",
            "revoked_count": 2,
            "current_session_revoked": False,
            "cutoff": db.clock_timestamp.isoformat(),
            "operation_id": str(command.operation_id),
        }
    )
    calls, _ = install_client(monkeypatch, db, payload=payload)
    result = await security.session_bridge(
        db,
        identity=claims,
        actor=actor,
        target=target,
        scope="super_admin",
        command=command,
        mode=mode,
        session_id="target-session" if mode == "single" else None,
    )
    if command:
        assert result.cutoff == db.clock_timestamp
        assert result.operation_id == str(command.operation_id)
        assert result.outcome == "success" and result.revoked_count == 2
        assert result.current_session_revoked is False
    else:
        assert result.as_of == datetime.fromisoformat(payload["as_of"])
        assert result.items == [] and result.active_session_count == 0
    url, sent = calls[0]
    assert url.endswith(
        f"/{target.auth_user_id}/sessions/{'query' if command is None else 'revoke'}"
    )
    assert sent["actorId"] == actor.id and sent["scope"] == "super_admin"
    assert sent["actorSessionId"] == claims["session_id"] == sent["currentSessionId"]
    if command:
        assert sent["operationId"] == str(command.operation_id)
        assert sent["reason"] == REASON and sent["confirmation"] == "USER 2"
        assert sent["mode"] == mode
        if mode == "single":
            assert sent["sessionId"] == "target-session"
    else:
        assert (sent["page"], sent["limit"]) == (1, 25)
    assert db.added == []


@pytest.mark.asyncio
@pytest.mark.parametrize("write", [False, True])
@pytest.mark.parametrize(
    "fault",
    [
        "transport",
        "denied",
        "unsafe_error",
        "invalid_receipt",
        "extra_secret",
        "structured_error",
        "nonmapping_error",
    ],
)
async def test_session_bridge_errors_never_fabricate_success_or_leak_provider_data(
    monkeypatch, write, fault
):
    db, actor, target = store_for()
    command = RevokeSessionCommand(operation_id=uuid4()) if write else None
    payload = (
        {"error": "INSUFFICIENT_PERMISSION"}
        if fault == "denied"
        else {"error": "private-provider-sentinel"}
    )
    if fault == "extra_secret":
        payload = session_list_payload() | {"token": "private-provider-sentinel"}
    if fault == "structured_error":
        payload = {"error": ["private-provider-sentinel"]}
    if fault == "nonmapping_error":
        payload = []
    status = (
        403
        if fault in {"denied", "structured_error", "nonmapping_error"}
        else 502
        if fault == "unsafe_error"
        else 200
    )
    install_client(
        monkeypatch,
        db,
        status=status,
        payload=payload,
        failure=httpx.ConnectError("private-provider-sentinel") if fault == "transport" else None,
    )
    with pytest.raises(HTTPException) as denied:
        await security.session_bridge(
            db, identity=identity(actor), actor=actor, target=target, scope="staff", command=command
        )
    assert denied.value.status_code == (403 if fault == "denied" else 503)
    assert denied.value.detail == (
        "INSUFFICIENT_PERMISSION"
        if fault == "denied"
        else "AUTH_SESSION_OUTCOME_UNCONFIRMED"
        if write
        else "AUTH_SESSION_UNAVAILABLE"
    )
    assert "private-provider-sentinel" not in str(denied.value.detail)
    assert db.added == []


@pytest.mark.asyncio
async def test_support_session_cannot_reach_auth_bridge_even_with_matching_target(monkeypatch):
    db, actor, target = store_for()
    _, factory = install_client(monkeypatch, db, payload=session_list_payload())
    with pytest.raises(HTTPException) as denied:
        await security.session_bridge(
            db,
            identity=identity(actor) | {"support_session_id": str(uuid4())},
            actor=actor,
            target=target,
            scope="self",
        )
    assert denied.value.detail == "SUPPORT_SECURITY_ACTION_FORBIDDEN"
    factory.assert_not_awaited()
    assert db.commits == 0


@pytest.mark.asyncio
async def test_staff_summary_does_not_query_ungranted_sessions_or_activity(monkeypatch):
    db, actor, target = store_for(actor_role="admin")
    bridge = AsyncMock(side_effect=AssertionError("Unpermitted remote inventory"))
    monkeypatch.setattr(security, "session_bridge", bridge)
    dto = await security.security_summary(
        db, identity=identity(actor), actor=actor, target=target, scope="staff"
    )
    assert dto.sessions_availability == dto.activity_availability == "not_authorized"
    assert dto.active_session_count is None and dto.audited_actions_30d is None
    assert dto.access.portal_role == "catalog_staff"
    bridge.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("available", [True, False])
async def test_profileless_self_summary_preserves_unknown_activity_and_session_availability(
    monkeypatch, available
):
    db = AccessStore()
    install_client(
        monkeypatch,
        db,
        payload=session_list_payload(),
        failure=None if available else httpx.ConnectError("unavailable"),
    )
    dto = await security.security_summary(
        db,
        identity={"sub": "profileless", "session_id": "normal-session"},
        actor=None,
        target=None,
        scope="self",
    )
    assert dto.id is None and dto.access is None and dto.audited_actions_30d is None
    assert dto.activity_availability == "unavailable"
    assert dto.sessions_availability == ("available" if available else "unavailable")
    assert dto.active_session_count == (0 if available else None)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "fault",
    [
        "transport",
        "not_a_mapping",
        "naive_cutoff",
        "negative_count",
        "boolean_count",
        "missing_count",
        "structured_error",
    ],
)
async def test_credential_receipt_failure_is_unknown_without_local_audit(monkeypatch, fault):
    db, actor, target = store_for(actor_role="admin")
    payload = {
        "securityCommitted": True,
        "notificationSent": True,
        "cutoff": db.clock_timestamp.isoformat(),
        "revoked_count": 2,
    }
    if fault == "not_a_mapping":
        payload = []
    if fault == "naive_cutoff":
        payload["cutoff"] = "2026-10-29T12:00:00"
    if fault == "negative_count":
        payload["revoked_count"] = -1
    if fault == "boolean_count":
        payload["revoked_count"] = True
    if fault == "missing_count":
        payload.pop("revoked_count")
    if fault == "structured_error":
        payload = {"securityCommitted": False, "error": []}
    install_client(
        monkeypatch,
        db,
        payload=payload,
        failure=httpx.ConnectError("unavailable") if fault == "transport" else None,
    )
    with pytest.raises(HTTPException) as denied:
        await security.credential_security_bridge(
            db,
            identity=identity(actor),
            actor=actor,
            target=target,
            scope="staff",
            action="password-reset",
            reason=REASON,
        )
    assert denied.value.detail == "AUTH_SECURITY_OUTCOME_UNCONFIRMED"
    assert denied.value.status_code == 503 and not db.added


@pytest.mark.asyncio
@pytest.mark.parametrize("existing", [True, False])
async def test_own_profile_requires_identity_mapping_but_allows_profileless_onboarding(existing):
    user = make_user(status="suspended")
    db = AccessStore(*([user] if existing else []))
    assert await security.own_profile(db, {"sub": user.auth_user_id}) is (
        user if existing else None
    )


@pytest.mark.asyncio
async def test_authorized_target_lookup_returns_only_selected_staff():
    db, actor, target = store_for(actor_role="admin")
    assert (
        await security.authorize_target(
            db, actor, identity(actor), target.id, "staff.read", staff_only=True
        )
        is target
    )


@pytest.mark.asyncio
async def test_staff_missing_target_denies_without_rotating_cutoff():
    db, actor, target = store_for(actor_role="admin")
    db.users.pop(target.id)
    with pytest.raises(HTTPException) as denied:
        await staff.transition_staff_account(
            db,
            actor,
            identity(actor),
            target.id,
            status="disabled",
            expected_version=1,
            reason=REASON,
            request_id=None,
        )
    assert denied.value.detail == "STAFF_NOT_FOUND"
    assert not db.added and target.sessions_valid_after is None


@pytest.mark.asyncio
async def test_missing_auth_identity_prevents_remote_session_call(monkeypatch):
    db, actor, target = store_for()
    target.auth_user_id = None
    _, factory = install_client(monkeypatch, db, payload=session_list_payload())
    with pytest.raises(HTTPException) as denied:
        await security.session_bridge(
            db, identity=identity(actor), actor=actor, target=target, scope="staff"
        )
    assert denied.value.detail == "AUTH_IDENTITY_REQUIRED"
    factory.assert_not_awaited()
    assert db.commits == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [200, 403])
async def test_summary_distinguishes_reported_counts_from_permission_denial(monkeypatch, status):
    user = make_user(user_id=2)
    db = AccessStore(user, results=[FakeResult(3)])
    payload = session_list_payload() if status == 200 else {"error": "INSUFFICIENT_PERMISSION"}
    install_client(monkeypatch, db, status=status, payload=payload)
    if status == 403:
        with pytest.raises(HTTPException) as denied:
            await security.security_summary(
                db, identity=identity(user), actor=user, target=user, scope="self"
            )
        assert denied.value.detail == "INSUFFICIENT_PERMISSION"
    else:
        dto = await security.security_summary(
            db, identity=identity(user), actor=user, target=user, scope="self"
        )
        assert dto.audited_actions_30d == 3 and dto.activity_availability == "available"
        assert dto.active_session_count == 0 and dto.sessions_availability == "available"


@pytest.mark.asyncio
async def test_security_activity_preserves_provenance_pagination_and_redacts_reasons():
    class MappingResult(FakeResult):
        def mappings(self):
            return self

    target = make_user(user_id=2)
    now = datetime.now(timezone.utc)
    rows = [
        {
            "id": 8,
            "event_type": "catalog_staff_lifecycle_changed",
            "source": "business",
            "outcome": "success",
            "created_at": now,
            "actor_id": 9,
            "target_id": target.id,
            "reason": "Reviewed token=private-sentinel for buyer@example.test",
        },
        {
            "id": 7,
            "event_type": "password_reset",
            "source": "auth",
            "outcome": "success",
            "created_at": now,
            "actor_id": 9,
            "target_id": target.id,
            "reason": None,
        },
    ]
    db = FakeSession([FakeResult(12), MappingResult(rows=rows)])
    result = await security.security_activity(db, target, page=2, limit=2)
    assert (result.total, result.page, result.limit) == (12, 2, 2)
    assert [(r.source, r.actor_id, r.target_id) for r in result.items] == [
        ("business", 9, 2),
        ("auth", 9, 2),
    ]
    assert "private-sentinel" not in result.model_dump_json()
    assert "buyer@example.test" not in result.model_dump_json()
    assert result.items[1].reason is None


@pytest.mark.asyncio
@pytest.mark.parametrize("fields", ["name", "description", "permissions", "all"])
async def test_identical_role_patch_has_no_version_grant_or_audit_effect(fields):
    db, actor, _ = store_for()
    role = custom_role(db, grants=("banners.write", "media.read"))
    changes = {
        "name": role.name,
        "description": role.description,
        "permissions": ["banners.write", "media.read"],
    }
    body = RolePatch(
        expected_version=role.version,
        reason=REASON,
        **(changes if fields == "all" else {fields: changes[fields]}),
    )
    with pytest.raises(HTTPException) as denied:
        await access.edit_access_role(db, actor, identity(actor), role.id, body, None)
    assert denied.value.detail == "EMPTY_SECURITY_UPDATE" and denied.value.status_code == 422
    assert (
        role.version == 3 and role.name == "Banner editors" and role.description == "Reviewed scope"
    )
    assert db.role_grants[role.id] == ["banners.write", "media.read"]
    assert db.policy_deletes == [] and db.added == [] and db.commits == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("variant", ["empty", "identical", "reordered", "redacted_reason"])
async def test_identical_assignment_is_rejected_before_override_delete_version_or_audit(variant):
    db, actor, target = store_for(actor_role="admin")
    role = custom_role(db, grants=("banners.write", "media.read"))
    target.access_role_id = role.id
    old = (
        []
        if variant == "empty"
        else [
            UserPermissionOverride(
                user_id=target.id,
                permission_code="banners.write",
                effect="deny",
                reason="Reviewed token=[redacted]" if variant == "redacted_reason" else REASON,
                changed_by=actor.id,
            ),
            UserPermissionOverride(
                user_id=target.id,
                permission_code="media.read",
                effect="allow",
                reason=REASON,
                changed_by=actor.id,
            ),
        ]
    )
    db.permission_overrides[target.id] = old
    overrides = [
        OverrideIn(
            permission=o.permission_code,
            effect=o.effect,
            reason="Reviewed token=private-sentinel"
            if variant == "redacted_reason" and o.permission_code == "banners.write"
            else o.reason,
        )
        for o in old
    ]
    if variant == "reordered":
        overrides.reverse()
    with pytest.raises(HTTPException) as denied:
        await access.replace_user_access(
            db,
            actor,
            identity(actor),
            target.id,
            replacement(role, overrides=overrides),
            None,
            staff_only=True,
        )
    assert denied.value.detail == "EMPTY_SECURITY_UPDATE" and denied.value.status_code == 422
    assert target.access_version == 1 and target.access_role_id == role.id
    assert db.permission_overrides[target.id] == old
    assert db.policy_deletes == [] and db.added == [] and db.commits == 0


@pytest.mark.asyncio
async def test_changed_override_reason_is_audited_without_broadening_access():
    db, actor, target = store_for(actor_role="admin")
    role = custom_role(db)
    target.access_role_id = role.id
    db.permission_overrides[target.id] = [
        UserPermissionOverride(
            user_id=target.id,
            permission_code="banners.write",
            effect="deny",
            reason=REASON,
            changed_by=actor.id,
        )
    ]
    new_reason = "Restriction reviewed after security incident"
    await access.replace_user_access(
        db,
        actor,
        identity(actor),
        target.id,
        replacement(
            role,
            overrides=[OverrideIn(permission="banners.write", effect="deny", reason=new_reason)],
        ),
        None,
        staff_only=True,
    )
    result = await access.effective_access_out(db, target, refresh=True)
    assert target.access_version == 2 and result.effective_permissions == []
    assert result.overrides[0].reason == new_reason
    assert len(audits(db)) == 1

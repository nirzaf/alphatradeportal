"""Transactional business policy management; never performs remote I/O under locks."""

from datetime import datetime, timezone
from typing import Any, NoReturn
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.access_models import (
    AccessRole,
    AccessRolePermission,
    UserPermissionOverride,
)
from app.modules.administration.access_schemas import (
    AccessReplace,
    AccessRoleOut,
    EffectiveAccessOut,
    OverrideOut,
    RoleCreate,
    RolePatch,
    RoleSummary,
)
from app.modules.buyers.public import User
from app.platform.auth.permissions import STAFF_PERSONAS, evaluate_permissions, validate_permissions
from app.platform.auth.policy import current_policy, lock_security_users
from app.platform.auth.security import authorize_security_actor
from app.platform.observability.audit import record_event
from app.platform.observability.redaction import redact_text


def security_error(code: str, status: int = 422) -> NoReturn:
    raise HTTPException(status_code=status, detail=code)


def ensure_version(actual: int, expected: int) -> None:
    if actual != expected:
        security_error("ACCESS_VERSION_CONFLICT", 409)


async def grants_for_role(db: AsyncSession, role_id: int) -> list[str]:
    return list(
        (
            await db.execute(
                select(AccessRolePermission.permission_code)
                .where(AccessRolePermission.access_role_id == role_id)
                .order_by(AccessRolePermission.permission_code)
            )
        ).scalars()
    )


async def role_out(
    db: AsyncSession, role: AccessRole, *, grants: list[str] | None = None, count: int | None = None
) -> AccessRoleOut:
    return AccessRoleOut(
        id=role.id,
        key=role.key,
        name=role.name,
        version=role.version,
        base_role=role.base_role,
        description=role.description,
        is_system=role.is_system,
        archived_at=role.archived_at,
        permissions=grants if grants is not None else await grants_for_role(db, role.id),
        assigned_user_count=count
        if count is not None
        else int(
            (
                await db.scalar(
                    select(func.count()).select_from(User).where(User.access_role_id == role.id)
                )
            )
            or 0
        ),
    )


async def effective_access_out(
    db: AsyncSession, user: User, *, refresh: bool = False
) -> EffectiveAccessOut:
    restrictions = []
    if user.status != "active":
        restrictions.append("ACCOUNT_NOT_ACTIVE")
    if user.password_change_required:
        restrictions.append("PASSWORD_CHANGE_REQUIRED")
    if user.role not in STAFF_PERSONAS:
        return EffectiveAccessOut(
            portal_role=user.role,
            access_role=None,
            overrides=[],
            effective_permissions=[],
            access_version=user.access_version,
            policy_state="not_applicable",
            restrictions=restrictions,
            as_of=datetime.now(timezone.utc),
        )
    policy = await current_policy(user, db, refresh=refresh)
    role = policy["role"]
    result = policy["result"]
    if not result.valid:
        restrictions.append("ACCESS_POLICY_INVALID")
    return EffectiveAccessOut(
        portal_role=user.role,
        access_role=RoleSummary(id=role.id, key=role.key, name=role.name, version=role.version)
        if role
        else None,
        overrides=[
            OverrideOut(permission=o.permission_code, effect=o.effect, reason=redact_text(o.reason))
            for o in policy["overrides"]
        ],
        effective_permissions=sorted(result.permissions)
        if result.valid and not restrictions
        else [],
        access_version=user.access_version,
        policy_state="valid" if result.valid else "invalid",
        restrictions=restrictions,
        as_of=datetime.now(timezone.utc),
    )


def check_set(keys: list[str], persona: str) -> frozenset[str]:
    try:
        return validate_permissions(keys, persona)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="INVALID_PERMISSION_SET") from exc


async def assert_name_free(
    db: AsyncSession, name: str, persona: str, *, exclude_id: int | None = None
) -> None:
    if len(name.casefold()) > 80:
        security_error("ACCESS_ROLE_NAME_INVALID")
    q = select(AccessRole.id).where(
        AccessRole.base_role == persona, AccessRole.normalized_name == name.casefold()
    )
    if exclude_id is not None:
        q = q.where(AccessRole.id != exclude_id)
    if await db.scalar(q):
        security_error("ACCESS_ROLE_NAME_EXISTS", 409)


async def create_access_role(
    db: AsyncSession, actor: User, identity: dict, body: RoleCreate, request_id: str | None
) -> AccessRole:
    users = await lock_security_users(db, actor.id)
    actor = await authorize_security_actor(
        users.get(actor.id), identity, db, recent=True, super_only=True
    )
    check_set(body.permissions, body.base_role)
    await assert_name_free(db, body.name, body.base_role)
    role = AccessRole(
        key="custom_" + uuid4().hex,
        name=body.name,
        normalized_name=body.name.casefold(),
        description=body.description,
        base_role=body.base_role,
        is_system=False,
        version=1,
        created_by=actor.id,
        updated_by=actor.id,
    )
    db.add(role)
    await db.flush()
    db.add_all(
        [
            AccessRolePermission(access_role_id=role.id, permission_code=key)
            for key in sorted(body.permissions)
        ]
    )
    await record_event(
        db,
        event_type="access_role_created",
        actor_id=actor.id,
        target_type="access_role",
        target_id=role.id,
        new={"permissions": sorted(body.permissions), "version": 1, "base_role": body.base_role},
        reason=body.reason,
        request_id=request_id,
    )
    return role


async def edit_access_role(
    db: AsyncSession,
    actor: User,
    identity: dict,
    role_id: int,
    body: RolePatch | Any,
    request_id: str | None,
    *,
    archive: bool = False,
) -> AccessRole:
    users = await lock_security_users(db, actor.id)
    actor = await authorize_security_actor(
        users.get(actor.id), identity, db, recent=True, super_only=True
    )
    role = (
        await db.execute(select(AccessRole).where(AccessRole.id == role_id).with_for_update())
    ).scalar_one_or_none()
    if role is None:
        security_error("ACCESS_ROLE_NOT_FOUND", 404)
    if role.is_system:
        security_error("SYSTEM_ACCESS_ROLE_IMMUTABLE")
    ensure_version(role.version, body.expected_version)
    if role.archived_at is not None:
        security_error("ACCESS_ROLE_ARCHIVED", 409)
    before = await grants_for_role(db, role.id)
    if not archive and all(
        key not in body.model_fields_set or getattr(body, key) == actual
        for key, actual in (
            ("name", role.name),
            ("description", role.description),
            ("permissions", before),
        )
    ):
        security_error("EMPTY_SECURITY_UPDATE")
    count = int(
        (
            await db.scalar(
                select(func.count()).select_from(User).where(User.access_role_id == role.id)
            )
        )
        or 0
    )
    if archive:
        if count:
            security_error("ACCESS_ROLE_IN_USE", 409)
        role.archived_at = await db.scalar(select(func.clock_timestamp()))
    else:
        if body.name is not None:
            await assert_name_free(db, body.name, role.base_role, exclude_id=role.id)
            role.name = body.name
            role.normalized_name = body.name.casefold()
        if "description" in body.model_fields_set:
            role.description = body.description
        if body.permissions is not None:
            check_set(body.permissions, role.base_role)
            # Existing exceptions must remain coherent under a template edit.
            rows = (
                (
                    await db.execute(
                        select(UserPermissionOverride)
                        .join(User, User.id == UserPermissionOverride.user_id)
                        .where(User.access_role_id == role.id)
                    )
                )
                .scalars()
                .all()
            )
            grouped: dict[int, list[dict]] = {}
            for row in rows:
                grouped.setdefault(row.user_id, []).append(
                    {"permission": row.permission_code, "effect": row.effect}
                )
            if any(
                not evaluate_permissions(
                    persona=role.base_role,
                    role_persona=role.base_role,
                    grants=body.permissions,
                    overrides=values,
                ).valid
                for values in grouped.values()
            ):
                security_error("INVALID_PERMISSION_SET")
            await db.execute(
                delete(AccessRolePermission).where(AccessRolePermission.access_role_id == role.id)
            )
            db.add_all(
                [
                    AccessRolePermission(access_role_id=role.id, permission_code=key)
                    for key in sorted(body.permissions)
                ]
            )
    role.version += 1
    role.updated_by = actor.id
    role.updated_at = func.clock_timestamp()
    await record_event(
        db,
        event_type="access_role_archived" if archive else "access_role_updated",
        actor_id=actor.id,
        target_type="access_role",
        target_id=role.id,
        previous={"permissions": before, "version": body.expected_version},
        new={
            "permissions": sorted(body.permissions)
            if not archive and body.permissions is not None
            else before,
            "version": role.version,
            "affected_user_count": count,
        },
        reason=body.reason,
        request_id=request_id,
    )
    return role


async def replace_user_access(
    db: AsyncSession,
    actor: User,
    identity: dict,
    target_id: int,
    body: AccessReplace,
    request_id: str | None,
    *,
    staff_only: bool,
) -> User:
    users = await lock_security_users(db, actor.id, target_id)
    actor = await authorize_security_actor(
        users.get(actor.id), identity, db, "staff.manage", recent=True, super_only=not staff_only
    )
    target = users.get(target_id)
    if target is None or staff_only and target.role != "catalog_staff":
        security_error("STAFF_NOT_FOUND", 404)
    if target.id == actor.id or target.role not in STAFF_PERSONAS:
        security_error("DELEGATION_NOT_ALLOWED", 403)
    ensure_version(target.access_version, body.expected_version)
    roles = list(
        (
            await db.execute(
                select(AccessRole)
                .where(
                    AccessRole.id.in_(
                        sorted(
                            {body.access_role_id, actor.access_role_id, target.access_role_id}
                            - {None}
                        )
                    )
                )
                .order_by(AccessRole.id)
                .with_for_update()
            )
        ).scalars()
    )
    role = next((r for r in roles if r.id == body.access_role_id), None)
    if role is None or role.archived_at is not None or role.base_role != target.role:
        security_error("INVALID_PERMISSION_SET")
    grants = await grants_for_role(db, role.id)
    overrides = [o.model_dump() for o in body.overrides]
    result = evaluate_permissions(
        persona=target.role, role_persona=role.base_role, grants=grants, overrides=overrides
    )
    if not result.valid:
        security_error("INVALID_PERMISSION_SET")
    if actor.role != "super_admin":
        policy = await current_policy(actor, db, refresh=True)
        if not result.permissions <= policy["result"].permissions:
            security_error("DELEGATION_NOT_ALLOWED", 403)
    existing_overrides = list(
        (
            await db.scalars(
                select(UserPermissionOverride).where(UserPermissionOverride.user_id == target.id)
            )
        ).all()
    )
    previous_exceptions = sorted(
        (o.permission_code, o.effect, o.reason) for o in existing_overrides
    )
    next_exceptions = sorted(
        (o.permission, o.effect, redact_text(o.reason)) for o in body.overrides
    )
    if target.access_role_id == role.id and previous_exceptions == next_exceptions:
        security_error("EMPTY_SECURITY_UPDATE")
    before = {"access_role_id": target.access_role_id, "access_version": target.access_version}
    await db.execute(
        delete(UserPermissionOverride).where(UserPermissionOverride.user_id == target.id)
    )
    db.add_all(
        [
            UserPermissionOverride(
                user_id=target.id,
                permission_code=o.permission,
                effect=o.effect,
                reason=redact_text(o.reason),
                changed_by=actor.id,
            )
            for o in body.overrides
        ]
    )
    target.access_role_id = role.id
    target.access_version += 1
    await record_event(
        db,
        event_type="user_access_replaced",
        actor_id=actor.id,
        target_type="portal_user",
        target_id=target.id,
        previous=before,
        new={
            "access_role_id": role.id,
            "access_version": target.access_version,
            "effective_permissions": sorted(result.permissions),
        },
        reason=body.reason,
        request_id=request_id,
    )
    await db.flush()
    await current_policy(target, db, refresh=True)
    return target

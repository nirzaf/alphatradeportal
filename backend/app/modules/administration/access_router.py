"""Versioned role and assignment administration on the existing security plane."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.modules.administration.access_models import AccessRole, AccessRolePermission
from app.modules.administration.access_schemas import (
    AccessReplace,
    AccessRoleList,
    AccessRoleOut,
    EffectiveAccessOut,
    PermissionCatalogOut,
    RoleCreate,
    RolePatch,
    VersionedCommand,
)
from app.modules.administration.access_service import (
    authorize_security_actor,
    create_access_role,
    edit_access_role,
    effective_access_out,
    replace_user_access,
    role_out,
)
from app.modules.buyers.public import User
from app.platform.auth.access import SuperAdmin
from app.platform.auth.dependencies import CurrentUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.permissions import PERMISSIONS, PERSONA_CEILINGS, REGISTRY_VERSION
from app.platform.auth.policy import current_policy
from app.platform.database.database import get_commit_before_response_db, get_db

router = APIRouter(prefix="/api/v1", tags=["access-control"])
DB = Annotated[AsyncSession, Depends(get_db)]
WriteDB = Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")]


@router.get("/users/me/access", response_model=EffectiveAccessOut)
async def my_access(user: CurrentUser, identity: CurrentIdentity, db: DB):
    result = await effective_access_out(db, user)
    # Support exposes target business access only, never security administration.
    if identity.get("support_session_id"):
        result.overrides = []
        result.effective_permissions = [
            key for key in result.effective_permissions if not key.startswith("staff.")
        ]
        result.restrictions.append("SUPPORT_SECURITY_ACTION_FORBIDDEN")
    return result


@router.get("/super-admin/access/permissions", response_model=PermissionCatalogOut)
async def permission_catalog(_actor: SuperAdmin):
    return {
        "version": REGISTRY_VERSION,
        "items": [
            {
                "key": p.key,
                "description": p.description,
                "personas": sorted(p.personas),
                "prerequisites": list(p.prerequisites),
                "new_capability": p.new_capability,
            }
            for p in PERMISSIONS.values()
        ],
    }


async def _role_list(
    db: AsyncSession, page: int, limit: int, search: str, base_role: str | None, archived: bool
) -> AccessRoleList:
    filters: list[ColumnElement[bool]] = [
        AccessRole.archived_at.is_not(None) if archived else AccessRole.archived_at.is_(None)
    ]
    if base_role:
        filters.append(AccessRole.base_role == base_role)
    if search:
        escaped = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        filters.append(AccessRole.name.ilike("%" + escaped + "%", escape="\\"))
    count = int(
        (await db.scalar(select(func.count()).select_from(AccessRole).where(*filters))) or 0
    )
    assigned = (
        select(User.access_role_id, func.count().label("assigned"))
        .where(User.access_role_id.is_not(None))
        .group_by(User.access_role_id)
        .subquery()
    )
    rows = (
        await db.execute(
            select(AccessRole, func.coalesce(assigned.c.assigned, 0))
            .outerjoin(assigned, assigned.c.access_role_id == AccessRole.id)
            .where(*filters)
            .order_by(AccessRole.normalized_name, AccessRole.id)
            .offset((page - 1) * limit)
            .limit(limit)
        )
    ).all()
    identifiers = [role.id for role, _ in rows]
    grants: dict[int, list[str]] = {}
    if identifiers:
        for role_id, key in (
            await db.execute(
                select(AccessRolePermission.access_role_id, AccessRolePermission.permission_code)
                .where(AccessRolePermission.access_role_id.in_(identifiers))
                .order_by(AccessRolePermission.permission_code)
            )
        ).all():
            grants.setdefault(role_id, []).append(key)
    return AccessRoleList(
        items=[
            await role_out(db, role, grants=grants.get(role.id, []), count=n) for role, n in rows
        ],
        total=count,
        page=page,
        limit=limit,
    )


@router.get("/super-admin/access/roles", response_model=AccessRoleList)
async def list_access_roles(
    _actor: SuperAdmin,
    db: DB,
    page: Annotated[int, Query(ge=1)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    search: Annotated[str, Query(max_length=80)] = "",
    base_role: Annotated[str | None, Query(pattern="^(admin|catalog_staff)$")] = None,
    archived: bool = False,
):
    return await _role_list(db, page, limit, search, base_role, archived)


@router.get("/super-admin/access/roles/{role_id}", response_model=AccessRoleOut)
async def get_access_role(role_id: int, _actor: SuperAdmin, db: DB):
    role = await db.get(AccessRole, role_id)
    if role is None:
        raise HTTPException(404, "ACCESS_ROLE_NOT_FOUND")
    return await role_out(db, role)


@router.post("/super-admin/access/roles", response_model=AccessRoleOut, status_code=201)
async def new_access_role(
    body: RoleCreate, request: Request, actor: CurrentUser, identity: CurrentIdentity, db: WriteDB
):
    role = await create_access_role(db, actor, identity, body, request.headers.get("x-request-id"))
    await db.flush()
    return await role_out(db, role)


@router.patch("/super-admin/access/roles/{role_id}", response_model=AccessRoleOut)
async def patch_access_role(
    role_id: int,
    body: RolePatch,
    request: Request,
    actor: CurrentUser,
    identity: CurrentIdentity,
    db: WriteDB,
):
    role = await edit_access_role(
        db, actor, identity, role_id, body, request.headers.get("x-request-id")
    )
    await db.flush()
    return await role_out(db, role)


@router.post("/super-admin/access/roles/{role_id}/archive", response_model=AccessRoleOut)
async def archive_access_role(
    role_id: int,
    body: VersionedCommand,
    request: Request,
    actor: CurrentUser,
    identity: CurrentIdentity,
    db: WriteDB,
):
    role = await edit_access_role(
        db, actor, identity, role_id, body, request.headers.get("x-request-id"), archive=True
    )
    await db.flush()
    return await role_out(db, role)


async def _target(db: AsyncSession, target_id: int, *, staff_only: bool) -> User:
    q = select(User).where(User.id == target_id)
    if staff_only:
        q = q.where(User.role == "catalog_staff")
    user = (await db.execute(q)).scalar_one_or_none()
    if user is None:
        raise HTTPException(404, "STAFF_NOT_FOUND" if staff_only else "USER_NOT_FOUND")
    return user


@router.get("/super-admin/users/{user_id}/access", response_model=EffectiveAccessOut)
async def get_user_access(user_id: int, _actor: SuperAdmin, db: DB):
    return await effective_access_out(db, await _target(db, user_id, staff_only=False))


@router.put("/super-admin/users/{user_id}/access", response_model=EffectiveAccessOut)
async def put_user_access(
    user_id: int,
    body: AccessReplace,
    request: Request,
    actor: CurrentUser,
    identity: CurrentIdentity,
    db: WriteDB,
):
    target = await replace_user_access(
        db, actor, identity, user_id, body, request.headers.get("x-request-id"), staff_only=False
    )
    return await effective_access_out(db, target, refresh=True)


@router.get("/admin/staff/access-roles", response_model=AccessRoleList)
async def assignable_roles(
    actor: CurrentUser,
    identity: CurrentIdentity,
    db: DB,
    page: Annotated[int, Query(ge=1)] = 1,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
):
    await authorize_security_actor(actor, identity, db, "staff.manage")
    actor_grants = (
        (await current_policy(actor, db))["result"].permissions
        if actor.role != "super_admin"
        else None
    )

    # Reject invalid or above-ceiling templates in SQL before the bounded page.
    # Correlated EXISTS retains exactly the pure evaluator's finite prerequisites.
    def has_grant(key: str):
        return (
            select(AccessRolePermission.access_role_id)
            .where(
                AccessRolePermission.access_role_id == AccessRole.id,
                AccessRolePermission.permission_code == key,
            )
            .exists()
        )

    ceiling = PERSONA_CEILINGS["catalog_staff"]
    permitted = ceiling if actor_grants is None else ceiling & actor_grants
    invalid_grant = (
        select(AccessRolePermission.access_role_id)
        .where(
            AccessRolePermission.access_role_id == AccessRole.id,
            AccessRolePermission.permission_code.not_in(sorted(permitted)),
        )
        .exists()
    )
    missing_dependencies = [
        and_(has_grant(key), ~has_grant(required))
        for key in ceiling
        for required in PERMISSIONS[key].prerequisites
    ]
    filters: list[ColumnElement[bool]] = [
        AccessRole.base_role == "catalog_staff",
        AccessRole.archived_at.is_(None),
        ~invalid_grant,
        ~or_(*missing_dependencies),
    ]
    total = int(await db.scalar(select(func.count()).select_from(AccessRole).where(*filters)) or 0)
    roles = list(
        (
            await db.scalars(
                select(AccessRole)
                .where(*filters)
                .order_by(AccessRole.normalized_name, AccessRole.id)
                .offset((page - 1) * limit)
                .limit(limit)
            )
        ).all()
    )
    grants: dict[int, list[str]] = {}
    counts: dict[int, int] = {}
    if roles:
        ids = [role.id for role in roles]
        for role_id, key in (
            await db.execute(
                select(
                    AccessRolePermission.access_role_id, AccessRolePermission.permission_code
                ).where(AccessRolePermission.access_role_id.in_(ids))
            )
        ).all():
            grants.setdefault(role_id, []).append(key)
        for role_id, count in (
            await db.execute(
                select(User.access_role_id, func.count())
                .where(User.access_role_id.in_(ids))
                .group_by(User.access_role_id)
            )
        ).all():
            if role_id is not None:
                counts[role_id] = count
    return AccessRoleList(
        items=[
            await role_out(db, role, grants=grants.get(role.id, []), count=counts.get(role.id, 0))
            for role in roles
        ],
        total=total,
        page=page,
        limit=limit,
    )


@router.get("/admin/staff/{staff_id}/access", response_model=EffectiveAccessOut)
async def get_staff_access(staff_id: int, actor: CurrentUser, identity: CurrentIdentity, db: DB):
    await authorize_security_actor(actor, identity, db, "staff.manage")
    return await effective_access_out(db, await _target(db, staff_id, staff_only=True))


@router.put("/admin/staff/{staff_id}/access", response_model=EffectiveAccessOut)
async def put_staff_access(
    staff_id: int,
    body: AccessReplace,
    request: Request,
    actor: CurrentUser,
    identity: CurrentIdentity,
    db: WriteDB,
):
    target = await replace_user_access(
        db, actor, identity, staff_id, body, request.headers.get("x-request-id"), staff_only=True
    )
    return await effective_access_out(db, target, refresh=True)

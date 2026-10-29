"""Current policy read model, registered with platform auth by main.py."""

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.access_models import (
    AccessRole,
    AccessRolePermission,
    UserPermissionOverride,
)
from app.modules.buyers.public import User
from app.platform.auth.permissions import EffectiveAccess, evaluate_permissions


async def load_effective_access(user: Any, db: AsyncSession) -> dict[str, Any]:
    profile = (
        await db.execute(
            select(User).where(User.id == user.id).execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if profile is None:
        return {
            "result": EffectiveAccess(False, fault="ACCESS_POLICY_INVALID"),
            "role": None,
            "overrides": [],
            "user": None,
        }
    role = (
        await db.get(AccessRole, profile.access_role_id)
        if profile.access_role_id is not None
        else None
    )
    grants = (
        list(
            (
                await db.execute(
                    select(AccessRolePermission.permission_code).where(
                        AccessRolePermission.access_role_id == profile.access_role_id
                    )
                )
            ).scalars()
        )
        if role
        else []
    )
    overrides = list(
        (
            await db.execute(
                select(UserPermissionOverride)
                .where(UserPermissionOverride.user_id == profile.id)
                .order_by(UserPermissionOverride.permission_code)
            )
        ).scalars()
    )
    result = evaluate_permissions(
        persona=profile.role,
        role_persona=role.base_role if role else None,
        grants=grants,
        overrides=[{"permission": row.permission_code, "effect": row.effect} for row in overrides],
        archived=bool(role and role.archived_at),
    )
    return {"result": result, "role": role, "overrides": overrides, "user": profile}


async def lock_security_profile_rows(db: AsyncSession, identifiers: list[int]) -> dict[int, User]:
    users = list(
        (
            await db.execute(
                select(User)
                .where(User.id.in_(identifiers))
                .order_by(User.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalars()
    )
    return {user.id: user for user in users}

"""Executable, closed route classification. New methods need an explicit entry."""

import json
from pathlib import Path
from typing import Any

from fastapi import HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.policy import current_policy, policy_lock, require_permissions

ROUTE_INVENTORY = json.loads(Path(__file__).with_name("route_inventory.json").read_text())
SAFE_KINDS = {"public", "self", "buyer", "signed_or_owned_invoice"}


def request_policy(request: Request) -> dict[str, Any]:
    route = request.scope.get("route")
    key = f"{request.method} {getattr(route, 'path', '')}"
    entry = ROUTE_INVENTORY.get(key)
    if entry is None:
        raise HTTPException(status_code=503, detail="ACCESS_ROUTE_UNCLASSIFIED")
    return entry


async def authorize_request_user(
    user: Any, identity: dict[str, Any], db: AsyncSession, request: Request
) -> None:
    db.info["request_identity"] = identity
    entry = request_policy(request)
    kind = entry["kind"]
    if identity.get("support_session_id") and entry.get("support_forbidden"):
        raise HTTPException(status_code=403, detail="SUPPORT_REPORTING_ACTION_FORBIDDEN")
    if identity.get("support_session_id") and kind in {"staff_security", "fixed_super_admin"}:
        raise HTTPException(status_code=403, detail="SUPPORT_SECURITY_ACTION_FORBIDDEN")
    if kind in SAFE_KINDS:
        return
    from app.platform.auth.access import (
        _ensure_active_user,
        _require_live_staff_session,
        _require_live_super_admin_session,
        _require_valid_super_admin_elevation,
    )

    _ensure_active_user(user)
    if user.role == "super_admin":
        if request.method not in {"GET", "HEAD", "OPTIONS"} and kind != "staff_security":
            # Fixed-plane writes may continue into an exclusive security service;
            # acquire that mode first rather than upgrading a shared lock later.
            await policy_lock(db, exclusive=kind == "fixed_super_admin")
            profile = (await current_policy(user, db, refresh=True))["user"]
            if profile is None or profile.role != "super_admin":
                raise HTTPException(status_code=403, detail="INSUFFICIENT_PERMISSION")
            _ensure_active_user(profile)
            user = profile
        _require_valid_super_admin_elevation(identity)
        await _require_live_super_admin_session(user, identity, db)
        return
    if kind == "fixed_super_admin":
        raise HTTPException(status_code=403, detail="INSUFFICIENT_PERMISSION")
    if user.role == "buyer" and kind in {"catalog", "aggregate", "notifications"}:
        return
    if user.role not in {"admin", "catalog_staff"}:
        raise HTTPException(status_code=403, detail="INSUFFICIENT_PERMISSION")
    if user.password_change_required:
        raise HTTPException(status_code=403, detail="PASSWORD_CHANGE_REQUIRED")
    if identity.get("mfa") is not True:
        raise HTTPException(status_code=403, detail="ADMIN_MFA_REQUIRED")
    if kind == "staff_security" and identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SECURITY_ACTION_FORBIDDEN")
    if request.method not in {"GET", "HEAD", "OPTIONS"} and kind != "staff_security":
        await policy_lock(db)
    policy = await current_policy(user, db)
    profile = policy["user"]
    if profile is None or profile.role != user.role or profile.status != "active":
        raise HTTPException(status_code=403, detail="ACCESS_POLICY_INVALID")
    await _require_live_staff_session(profile, identity, db)
    if not policy["result"].valid:
        raise HTTPException(status_code=403, detail="ACCESS_POLICY_INVALID")
    await require_permissions(user, db, *entry["permissions"])

"""Safe self-service and explicitly scoped cross-user security information."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.access_schemas import (
    RevokeSessionCommand,
    SecurityActivityOut,
    SessionActionOut,
    SessionListOut,
    SuperSessionCommand,
    TargetSessionCommand,
    UserSecurityOut,
)
from app.modules.administration.user_security_service import (
    authorize_target,
    own_profile,
    security_activity,
    security_summary,
    session_bridge,
)
from app.platform.auth.dependencies import CurrentUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.database.database import get_commit_before_response_db, get_db

router = APIRouter(prefix="/api/v1", tags=["user-security"])
DB = Annotated[AsyncSession, Depends(get_db)]
WriteDB = Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")]
Page = Annotated[int, Query(ge=1, le=1000000)]
Limit = Annotated[int, Query(ge=1, le=100)]
SessionId = Annotated[str, Path(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")]


@router.get("/users/me/security", response_model=UserSecurityOut)
async def own_security(identity: CurrentIdentity, db: DB):
    user = await own_profile(db, identity)
    return await security_summary(db, identity=identity, actor=user, target=user, scope="self")


@router.get("/users/me/sessions", response_model=SessionListOut)
async def own_sessions(identity: CurrentIdentity, db: DB, page: Page = 1, limit: Limit = 25):
    user = await own_profile(db, identity)
    return await session_bridge(
        db, identity=identity, actor=user, target=user, scope="self", page=page, limit=limit
    )


@router.post("/users/me/sessions/revoke-others", response_model=SessionActionOut)
async def revoke_own_other_sessions(
    body: RevokeSessionCommand, identity: CurrentIdentity, db: WriteDB
):
    user = await own_profile(db, identity)
    return await session_bridge(
        db, identity=identity, actor=user, target=user, scope="self", command=body, mode="others"
    )


@router.post("/users/me/sessions/{session_id}/revoke", response_model=SessionActionOut)
async def revoke_own_session(
    session_id: SessionId, body: RevokeSessionCommand, identity: CurrentIdentity, db: WriteDB
):
    user = await own_profile(db, identity)
    return await session_bridge(
        db,
        identity=identity,
        actor=user,
        target=user,
        scope="self",
        command=body,
        session_id=session_id,
    )


@router.get("/users/me/activity", response_model=SecurityActivityOut)
async def own_security_activity(
    identity: CurrentIdentity, db: DB, page: Page = 1, limit: Limit = 25
):
    user = await own_profile(db, identity)
    if user is None:
        raise HTTPException(status_code=403, detail="PORTAL_PROFILE_REQUIRED")
    return await security_activity(db, user, page, limit)


@router.get("/super-admin/users/{user_id}/security", response_model=UserSecurityOut)
async def super_user_security(user_id: int, actor: CurrentUser, identity: CurrentIdentity, db: DB):
    target = await authorize_target(db, actor, identity, user_id, "staff.read", staff_only=False)
    return await security_summary(
        db, identity=identity, actor=actor, target=target, scope="super_admin"
    )


@router.get("/super-admin/users/{user_id}/sessions", response_model=SessionListOut)
async def super_user_sessions(
    user_id: int,
    actor: CurrentUser,
    identity: CurrentIdentity,
    db: DB,
    page: Page = 1,
    limit: Limit = 25,
):
    target = await authorize_target(
        db, actor, identity, user_id, "staff.sessions.read", staff_only=False
    )
    return await session_bridge(
        db,
        identity=identity,
        actor=actor,
        target=target,
        scope="super_admin",
        page=page,
        limit=limit,
    )


@router.post(
    "/super-admin/users/{user_id}/sessions/{session_id}/revoke", response_model=SessionActionOut
)
async def super_revoke_user_session(
    user_id: int,
    session_id: SessionId,
    body: SuperSessionCommand,
    actor: CurrentUser,
    identity: CurrentIdentity,
    db: WriteDB,
):
    target = await authorize_target(
        db, actor, identity, user_id, "staff.sessions.revoke", staff_only=False, write=True
    )
    return await session_bridge(
        db,
        identity=identity,
        actor=actor,
        target=target,
        scope="super_admin",
        command=body,
        session_id=session_id,
    )


@router.get("/super-admin/users/{user_id}/activity", response_model=SecurityActivityOut)
async def super_user_activity(
    user_id: int,
    actor: CurrentUser,
    identity: CurrentIdentity,
    db: DB,
    page: Page = 1,
    limit: Limit = 25,
):
    target = await authorize_target(
        db, actor, identity, user_id, "staff.audit.read", staff_only=False
    )
    return await security_activity(db, target, page, limit)


@router.get("/admin/staff/{staff_id}/security", response_model=UserSecurityOut)
async def staff_security(staff_id: int, actor: CurrentUser, identity: CurrentIdentity, db: DB):
    target = await authorize_target(db, actor, identity, staff_id, "staff.read", staff_only=True)
    return await security_summary(db, identity=identity, actor=actor, target=target, scope="staff")


@router.get("/admin/staff/{staff_id}/sessions", response_model=SessionListOut)
async def staff_sessions(
    staff_id: int,
    actor: CurrentUser,
    identity: CurrentIdentity,
    db: DB,
    page: Page = 1,
    limit: Limit = 25,
):
    target = await authorize_target(
        db, actor, identity, staff_id, "staff.sessions.read", staff_only=True
    )
    return await session_bridge(
        db, identity=identity, actor=actor, target=target, scope="staff", page=page, limit=limit
    )


@router.post(
    "/admin/staff/{staff_id}/sessions/{session_id}/revoke", response_model=SessionActionOut
)
async def revoke_staff_session(
    staff_id: int,
    session_id: SessionId,
    body: TargetSessionCommand,
    actor: CurrentUser,
    identity: CurrentIdentity,
    db: WriteDB,
):
    target = await authorize_target(
        db, actor, identity, staff_id, "staff.sessions.revoke", staff_only=True, write=True
    )
    return await session_bridge(
        db,
        identity=identity,
        actor=actor,
        target=target,
        scope="staff",
        command=body,
        session_id=session_id,
    )


@router.get("/admin/staff/{staff_id}/activity", response_model=SecurityActivityOut)
async def staff_activity(
    staff_id: int,
    actor: CurrentUser,
    identity: CurrentIdentity,
    db: DB,
    page: Page = 1,
    limit: Limit = 25,
):
    target = await authorize_target(
        db, actor, identity, staff_id, "staff.audit.read", staff_only=True
    )
    return await security_activity(db, target, page, limit)

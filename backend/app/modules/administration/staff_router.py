"""Admin-owned Catalog Staff accounts with no role escalation surface."""

from typing import Annotated, Any, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.access_models import AccessRole
from app.modules.administration.access_schemas import LifecycleOut, StaffLifecycle
from app.modules.administration.access_service import authorize_security_actor, grants_for_role
from app.modules.administration.staff_service import (
    cleanup_sessions_after_commit,
    transition_staff_account,
)
from app.modules.administration.user_security_service import (
    auth_action_error,
    credential_security_bridge,
)
from app.modules.buyers.public import User
from app.platform.auth.access import Admin
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.policy import current_policy
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.http.client import get_http_client
from app.platform.observability.audit import record_event
from app.platform.observability.observability import request_headers
from app.platform.settings.config import settings

router = APIRouter(prefix="/api/v1/admin/staff", tags=["staff"])


async def require_staff_administrator(admin: Admin, identity: CurrentIdentity) -> AuthenticatedUser:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="SUPPORT_SECURITY_ACTION_FORBIDDEN")
    return admin


StaffAdministrator = Annotated[AuthenticatedUser, Depends(require_staff_administrator)]


class StaffCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr = Field(max_length=190)
    password: str = Field(min_length=8, max_length=20)
    access_role_id: int | None = Field(default=None, strict=True, gt=0)

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class StaffPatch(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    status: Literal["active", "disabled"] | None = None
    expected_version: int | None = Field(default=None, strict=True, ge=1)
    reason: str | None = Field(default=None, min_length=10, max_length=500)


class StaffOut(BaseModel):
    id: int
    name: str
    email: str | None
    role: Literal["catalog_staff"] = "catalog_staff"
    status: str
    invitation_sent: bool | None = None
    password_change_required: bool = False
    access_role_id: int | None = None
    access_version: int = 1
    cleanup_status: str | None = None


def staff_out(user: User) -> StaffOut:
    return StaffOut(
        id=user.id,
        name=user.contact_name or f"#{user.id}",
        email=user.email,
        status=user.status,
        password_change_required=bool(user.password_change_required),
        access_role_id=user.access_role_id,
        access_version=user.access_version or 1,
    )


@router.get("", response_model=list[StaffOut])
async def list_staff(
    admin: StaffAdministrator, db: Annotated[AsyncSession, Depends(get_db)]
) -> list[StaffOut]:
    users = (
        (await db.execute(select(User).where(User.role == "catalog_staff").order_by(User.id)))
        .scalars()
        .all()
    )
    return [staff_out(user) for user in users]


@router.post("", response_model=StaffOut, status_code=201)
async def create_staff(
    body: StaffCreate,
    admin: StaffAdministrator,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> StaffOut:
    await authorize_security_actor(admin, identity, db, "staff.manage", recent=True)
    role = (
        await db.execute(
            select(AccessRole).where(
                AccessRole.id == body.access_role_id
                if body.access_role_id is not None
                else AccessRole.key == "system_catalog_staff"
            )
        )
    ).scalar_one_or_none()
    if role is None or role.base_role != "catalog_staff" or role.archived_at is not None:
        raise HTTPException(status_code=403, detail="DELEGATION_NOT_ALLOWED")
    grants = set(await grants_for_role(db, role.id))
    if (
        admin.role != "super_admin"
        and not grants <= (await current_policy(admin, db))["result"].permissions
    ):
        raise HTTPException(status_code=403, detail="DELEGATION_NOT_ALLOWED")
    selected_role_id = role.id
    # Close the read-only preview transaction. Auth-service rechecks sponsor,
    # session and delegation inside its atomic provisioning transaction.
    await db.commit()
    client = await get_http_client("auth-admin", timeout=10.0)
    try:
        response = await client.post(
            f"{settings.auth_service_url}/internal/auth/catalog-staff",
            headers={
                "x-internal-auth-admin-token": settings.internal_auth_admin_token,
                **request_headers(),
            },
            json={
                "name": body.name,
                "email": str(body.email).lower(),
                "password": body.password,
                "actorId": admin.id,
                "actorSessionId": identity.get("session_id"),
                "accessRoleId": selected_role_id,
            },
        )
        data = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=503, detail="STAFF_CREATION_OUTCOME_UNCONFIRMED") from exc
    if response.status_code >= 400:
        auth_action_error(response.status_code, data, "STAFF_CREATION_OUTCOME_UNCONFIRMED")
    if not isinstance(data, dict) or type(data.get("id")) is not int:
        raise HTTPException(status_code=503, detail="STAFF_CREATION_OUTCOME_UNCONFIRMED")
    user = await db.get(User, data["id"])
    if user is None or user.role != "catalog_staff":
        raise HTTPException(status_code=503, detail="STAFF_CREATION_OUTCOME_UNCONFIRMED")
    result = staff_out(user)
    result.invitation_sent = (
        data.get("invitationSent") if type(data.get("invitationSent")) is bool else None
    )
    return result


@router.patch("/{staff_id}", response_model=StaffOut)
async def update_staff(
    staff_id: int,
    body: StaffPatch,
    request: Request,
    admin: StaffAdministrator,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> StaffOut:
    if body.status is not None:
        if body.expected_version is None or body.reason is None:
            raise HTTPException(status_code=428, detail="SECURITY_PRECONDITION_REQUIRED")
        user = await transition_staff_account(
            db,
            admin,
            identity,
            staff_id,
            status=body.status,
            expected_version=body.expected_version,
            reason=body.reason,
            request_id=request.headers.get("x-request-id"),
            name=body.name,
        )
        await db.commit()
        result = staff_out(user)
        result.cleanup_status = await cleanup_sessions_after_commit(
            user, request_id=request.headers.get("x-request-id")
        )
        return result
    if body.name is None:
        raise HTTPException(status_code=422, detail="EMPTY_SECURITY_UPDATE")
    from app.modules.administration.access_service import lock_security_users

    users = await lock_security_users(db, admin.id, staff_id)
    admin = await authorize_security_actor(users.get(admin.id), identity, db, "staff.manage")
    user = users.get(staff_id)
    if user is None or user.role != "catalog_staff":
        raise HTTPException(status_code=404, detail="STAFF_NOT_FOUND")
    if body.name == user.contact_name:
        return staff_out(user)
    previous_name = user.contact_name
    user.contact_name = body.name
    await record_event(
        db,
        event_type="catalog_staff_updated",
        actor_id=admin.id,
        target_type="portal_user",
        target_id=user.id,
        previous={"name": previous_name},
        new={"name": user.contact_name},
        request_id=request.headers.get("x-request-id"),
    )
    return staff_out(user)


@router.post("/{staff_id}/password-reset")
async def reset_staff_password(
    staff_id: int,
    admin: StaffAdministrator,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> dict[str, Any]:
    user = (
        await db.execute(select(User).where(User.id == staff_id, User.role == "catalog_staff"))
    ).scalar_one_or_none()
    if user is None or not user.auth_user_id:
        raise HTTPException(status_code=404, detail="STAFF_NOT_FOUND")
    return await credential_security_bridge(
        db,
        identity=identity,
        actor=admin,
        target=user,
        scope="staff",
        action="password-reset",
        reason="Admin requested staff password recovery",
    )


@router.post("/{staff_id}/invitation")
async def resend_staff_invitation(
    staff_id: int,
    admin: StaffAdministrator,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> dict[str, Any]:
    await authorize_security_actor(admin, identity, db, "staff.manage", recent=True)
    user = (
        await db.execute(
            select(User).where(
                User.id == staff_id, User.role == "catalog_staff", User.status == "active"
            )
        )
    ).scalar_one_or_none()
    if user is None or not user.auth_user_id:
        raise HTTPException(status_code=404, detail="STAFF_NOT_FOUND")
    await db.commit()
    client = await get_http_client("auth-admin", timeout=10.0)
    try:
        response = await client.post(
            f"{settings.auth_service_url}/internal/auth/users/{user.auth_user_id}/staff-invitation",
            headers={
                "x-internal-auth-admin-token": settings.internal_auth_admin_token,
                **request_headers(),
            },
            json={"actorId": admin.id, "actorSessionId": identity.get("session_id")},
        )
        data = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=503, detail="STAFF_INVITATION_OUTCOME_UNCONFIRMED") from exc
    if not isinstance(data, dict) or data.get("credentialRotated") is not True:
        auth_action_error(response.status_code, data, "STAFF_INVITATION_OUTCOME_UNCONFIRMED")
    sent = response.is_success and data.get("invitationSent") is True
    await record_event(
        db,
        event_type="catalog_staff_invitation_resent",
        actor_id=admin.id,
        target_type="portal_user",
        target_id=user.id,
        new={"credential_rotated": True, "invitation_sent": sent},
    )
    return {"ok": sent, "credential_rotated": True, "invitation_sent": sent}


@router.post("/{staff_id}/lifecycle", response_model=LifecycleOut)
async def staff_lifecycle(
    staff_id: int,
    body: StaffLifecycle,
    request: Request,
    admin: StaffAdministrator,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> LifecycleOut:
    user = await transition_staff_account(
        db,
        admin,
        identity,
        staff_id,
        status=body.status,
        expected_version=body.expected_version,
        reason=body.reason,
        request_id=request.headers.get("x-request-id"),
    )
    await db.commit()
    cleanup = await cleanup_sessions_after_commit(
        user, request_id=request.headers.get("x-request-id")
    )
    if user.sessions_valid_after is None:
        raise RuntimeError("Committed lifecycle cutoff is missing")
    return LifecycleOut(
        id=user.id,
        status=user.status,
        access_version=user.access_version,
        sessions_valid_after=user.sessions_valid_after,
        cleanup_status=cleanup,
    )

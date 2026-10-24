"""Admin-owned Catalog Staff accounts with no role escalation surface."""

from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.platform.auth.access import Admin
from app.platform.auth.admin_client import AuthAdminServiceError, invoke
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.http.client import get_http_client
from app.platform.observability.audit import record_event
from app.platform.observability.observability import log_event, request_headers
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

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class StaffPatch(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    status: Literal["active", "disabled"] | None = None


class StaffOut(BaseModel):
    id: int
    name: str
    email: str | None
    role: Literal["catalog_staff"] = "catalog_staff"
    status: str
    invitation_sent: bool | None = None
    password_change_required: bool = False


def staff_out(user: User) -> StaffOut:
    return StaffOut(
        id=user.id,
        name=user.contact_name,
        email=user.email,
        status=user.status,
        password_change_required=bool(user.password_change_required),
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
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> StaffOut:
    # Release the authentication heartbeat write before the auth service locks the sponsor.
    await db.commit()
    client = await get_http_client("auth-admin", timeout=10.0)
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
        },
    )
    if response.status_code == 409:
        raise HTTPException(status_code=409, detail="EMAIL_ALREADY_EXISTS")
    if response.status_code >= 400:
        raise HTTPException(status_code=503, detail="AUTH_SERVICE_UNAVAILABLE")
    user = await db.get(User, response.json()["id"])
    if user is None or user.role != "catalog_staff":
        raise HTTPException(status_code=503, detail="AUTH_SERVICE_UNAVAILABLE")
    result = staff_out(user)
    result.invitation_sent = response.json().get("invitationSent", False)
    return result


@router.patch("/{staff_id}", response_model=StaffOut)
async def update_staff(
    staff_id: int,
    body: StaffPatch,
    request: Request,
    admin: StaffAdministrator,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> StaffOut:
    user = (
        await db.execute(
            select(User).where(User.id == staff_id, User.role == "catalog_staff").with_for_update()
        )
    ).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="STAFF_NOT_FOUND")
    previous = {"name": user.contact_name, "status": user.status}
    if body.name is not None:
        user.contact_name = body.name
    if body.status is not None:
        user.status = body.status
        user.status_changed_at = datetime.now(timezone.utc)
    await record_event(
        db,
        event_type="catalog_staff_updated",
        actor_id=admin.id,
        target_type="portal_user",
        target_id=user.id,
        previous=previous,
        new={"name": user.contact_name, "status": user.status},
        request_id=request.headers.get("x-request-id"),
    )
    await db.commit()
    if body.status == "disabled" and user.auth_user_id:
        try:
            await invoke(user.auth_user_id, "revoke-sessions")
        except AuthAdminServiceError:
            # Every API authorization rechecks status; disabled access is already blocked.
            log_event(
                action="catalog_staff.sessions.revoke_failed",
                level="WARNING",
                outcome="failure",
                user_id=str(user.id),
            )
    return staff_out(user)


@router.post("/{staff_id}/password-reset")
async def reset_staff_password(
    staff_id: int,
    admin: StaffAdministrator,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> dict[str, bool]:
    user = (
        await db.execute(select(User).where(User.id == staff_id, User.role == "catalog_staff"))
    ).scalar_one_or_none()
    if user is None or not user.auth_user_id:
        raise HTTPException(status_code=404, detail="STAFF_NOT_FOUND")
    try:
        await invoke(user.auth_user_id, "password-reset")
    except AuthAdminServiceError as error:
        raise HTTPException(status_code=503, detail="AUTH_SERVICE_UNAVAILABLE") from error
    await record_event(
        db,
        event_type="catalog_staff_password_reset_requested",
        actor_id=admin.id,
        target_type="portal_user",
        target_id=user.id,
    )
    return {"ok": True}


@router.post("/{staff_id}/invitation")
async def resend_staff_invitation(
    staff_id: int,
    admin: StaffAdministrator,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> dict[str, bool]:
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
    response = await client.post(
        f"{settings.auth_service_url}/internal/auth/users/{user.auth_user_id}/staff-invitation",
        headers={
            "x-internal-auth-admin-token": settings.internal_auth_admin_token,
            **request_headers(),
        },
    )
    if response.status_code >= 400:
        raise HTTPException(status_code=503, detail="STAFF_INVITATION_UNAVAILABLE")
    await record_event(
        db,
        event_type="catalog_staff_invitation_resent",
        actor_id=admin.id,
        target_type="portal_user",
        target_id=user.id,
    )
    return {"ok": True}

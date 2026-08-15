from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import CurrentUser
from app.schemas.notification import ProfileUpdate
from app.schemas.users import EmailUpdate, UserOut
from app.models.user import User
from app.security.permissions import ActiveUser
from app.security.jwt_verifier import CurrentIdentity
from app.services import audit_service

router = APIRouter(prefix="/api/users", tags=["users"])


def to_user_out(user: object, phone_verified: bool = False, email_verified: bool = False) -> UserOut:
    return UserOut(
        id=user.id,
        email=user.email,
        name=user.contact_name,
        business_name=user.business_name,
        contact_name=user.contact_name,
        phone=user.phone,
        phone_verified=phone_verified,
        email_verified=email_verified,
        district=user.district,
        business_type=user.business_type,
        role=user.role,
        status=user.status,
        language_preference=getattr(user, "language_preference", None) or "en",
    )


@router.get("/me", response_model=UserOut)
async def me(current_user: CurrentUser, identity: CurrentIdentity) -> UserOut:
    return to_user_out(
        current_user,
        identity.get("phone_number_verified") is True,
        identity.get("email_verified") is True,
    )


@router.get("/active", response_model=UserOut)
async def active_me(current_user: ActiveUser, identity: CurrentIdentity) -> UserOut:
    return to_user_out(
        current_user,
        identity.get("phone_number_verified") is True,
        identity.get("email_verified") is True,
    )


@router.post("/me/email", response_model=UserOut)
async def update_email(
    body: EmailUpdate,
    current_user: ActiveUser,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserOut:
    """Copy an auth-service-confirmed email to the buyer portal profile."""
    normalized_email = str(body.email).strip().lower()
    verified_email = identity.get("contact_email")
    if identity.get("email_verified") is not True or not isinstance(verified_email, str):
        raise HTTPException(status_code=409, detail="EMAIL_VERIFICATION_REQUIRED")
    if verified_email.strip().lower() != normalized_email:
        raise HTTPException(status_code=409, detail="EMAIL_VERIFICATION_REQUIRED")
    existing = await db.execute(
        select(User).where(func.lower(User.email) == normalized_email, User.id != current_user.id),
    )
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(status_code=409, detail="EMAIL_ALREADY_IN_USE")
    current_user.email = normalized_email
    await db.flush()
    return to_user_out(current_user, identity.get("phone_number_verified") is True, True)


UPDATABLE_PROFILE_FIELDS = {
    "business_name",
    "contact_name",
    "district",
    "business_type",
    "language_preference",
}


@router.patch("/me/profile", response_model=UserOut)
async def update_profile(
    body: ProfileUpdate,
    request: Request,
    current_user: ActiveUser,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> UserOut:
    """Buyer self-service profile update (spec §13.1)."""
    updates = body.model_dump(exclude_unset=True)
    unknown = set(updates) - UPDATABLE_PROFILE_FIELDS
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unsupported fields: {sorted(unknown)}")
    if not updates:
        raise HTTPException(status_code=422, detail="No fields provided")
    if "language_preference" in updates and updates["language_preference"] is None:
        updates["language_preference"] = "en"
    previous = {field: getattr(current_user, field) for field in updates}
    for field, value in updates.items():
        setattr(current_user, field, value)
    await audit_service.record_event(
        db,
        event_type="profile_updated",
        actor_id=current_user.id,
        target_type="portal_user",
        target_id=current_user.id,
        previous=previous,
        new={k: str(v) for k, v in updates.items()},
        request_id=request.headers.get("x-request-id"),
    )
    return to_user_out(current_user, identity.get("phone_number_verified") is True)

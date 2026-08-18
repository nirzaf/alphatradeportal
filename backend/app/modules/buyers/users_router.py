from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.database.database import get_db
from app.modules.buyers.dependencies import CurrentUser
from app.modules.buyers.profile_schemas import ProfileUpdate
from app.modules.buyers.user_schemas import UserOut
from app.modules.buyers.models import User
from app.modules.buyers.access import ActiveUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.modules.administration.public import record_event as record_audit_event

router = APIRouter(prefix="/api/v1/users", tags=["users"])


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
        province=getattr(user, "province", None),
        district=user.district,
        city=getattr(user, "city", None),
        street_address=getattr(user, "street_address", None),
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
    await record_audit_event(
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

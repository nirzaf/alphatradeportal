from typing import Annotated, Literal, cast

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.dependencies import CurrentUser
from app.modules.buyers.locations import validate_sri_lankan_location
from app.modules.buyers.models import User
from app.modules.buyers.profile_schemas import ProfileUpdate
from app.modules.buyers.user_schemas import UserOut
from app.platform.auth.access import ActiveUser, require_active_user, require_buyer_owner
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.database.database import get_commit_before_response_db
from app.platform.observability.audit import record_event as record_audit_event

router = APIRouter(prefix="/api/v1/users", tags=["users"])


def to_user_out(
    user: AuthenticatedUser, phone_verified: bool = False, email_verified: bool = False
) -> UserOut:
    language_preference = user.language_preference
    if language_preference not in {"en", "ta", "si"}:
        language_preference = "en"
    email = (user.email or "").strip()
    # Legacy phone-only profiles can carry a blank address or an internal auth alias.
    contact_email = email if email and not email.lower().endswith("@phone.invalid") else None
    return UserOut(
        id=user.id,
        email=contact_email,
        name=user.contact_name or "",
        business_name=user.business_name or "",
        contact_name=user.contact_name or "",
        phone=user.phone,
        phone_verified=phone_verified,
        email_verified=email_verified and contact_email is not None,
        password_change_required=bool(user.password_change_required),
        province=user.province,
        district=user.district,
        city=user.city,
        street_address=user.street_address,
        business_type=user.business_type,
        role=user.role,
        status=user.status,
        status_reason=user.status_reason,
        status_changed_at=user.status_changed_at,
        language_preference=cast(Literal["en", "ta", "si"], language_preference or "en"),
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
    "province",
    "district",
    "city",
    "street_address",
    "business_type",
    "language_preference",
}


@router.patch("/me/profile", response_model=UserOut)
async def update_profile(
    body: ProfileUpdate,
    request: Request,
    current_user: CurrentUser,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> UserOut:
    """Buyer self-service profile update (spec §13.1)."""
    if current_user.role == "buyer":
        locked = await db.scalar(
            select(User)
            .where(User.id == current_user.id, User.auth_user_id == identity["sub"])
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if (
            not locked
            or locked.role != "buyer"
            or not (
                locked.status == "active"
                or (
                    locked.status in {"pending", "pending_approval"}
                    and identity.get("phone_number_verified") is True
                    and locked.phone == identity.get("phone_number")
                )
            )
        ):
            raise HTTPException(403, detail="ACCOUNT_NOT_ACTIVE")
        # Preserve the existing active-account support policy. Pending edits are owner-only.
        if locked.status != "active":
            await require_buyer_owner(current_user, identity)
        current_user = locked
    else:
        await require_active_user(current_user)
    updates = body.model_dump(exclude_unset=True)
    unknown = set(updates) - UPDATABLE_PROFILE_FIELDS
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unsupported fields: {sorted(unknown)}")
    if not updates:
        raise HTTPException(status_code=422, detail="No fields provided")
    if "language_preference" in updates and updates["language_preference"] is None:
        updates["language_preference"] = "en"

    if any(k in updates for k in ("province", "district", "city")):
        eff_province = updates.get("province", getattr(current_user, "province", None))
        eff_district = updates.get("district", getattr(current_user, "district", None))
        eff_city = updates.get("city", getattr(current_user, "city", None))
        try:
            norm_province, norm_district, norm_city = validate_sri_lankan_location(
                province=eff_province,
                district=eff_district,
                city=eff_city,
            )
            if "province" in updates:
                updates["province"] = norm_province
            if "district" in updates:
                updates["district"] = norm_district
            if "city" in updates:
                updates["city"] = norm_city
        except ValueError as err:
            raise HTTPException(status_code=422, detail=str(err)) from err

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
    return to_user_out(
        current_user,
        identity.get("phone_number_verified") is True,
        identity.get("email_verified") is True,
    )

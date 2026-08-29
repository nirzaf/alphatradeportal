from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.locations import validate_sri_lankan_location
from app.modules.buyers.models import User
from app.modules.buyers.user_schemas import OnboardingProfile, OnboardingStatus
from app.platform.auth.admin_client import AuthAuditLog
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.database.database import get_db
from app.platform.notification_hooks import publish_notification

router = APIRouter(prefix="/api/v1/onboarding", tags=["onboarding"])


@router.get("/status", response_model=OnboardingStatus)
async def onboarding_status(
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> OnboardingStatus:
    result = await db.execute(select(User).where(User.auth_user_id == identity["sub"]))
    user = result.scalar_one_or_none()
    if user is not None:
        return OnboardingStatus(
            status=user.status,
            profile_required=False,
            status_reason=user.status_reason,
            status_changed_at=user.status_changed_at,
        )
    phone_verified = identity.get("phone_number_verified") is True
    return OnboardingStatus(
        status="profile_required" if phone_verified else "phone_verification_required",
        profile_required=phone_verified,
    )


@router.post("/profile", response_model=OnboardingStatus, status_code=status.HTTP_201_CREATED)
async def create_profile(
    body: OnboardingProfile,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> OnboardingStatus:
    auth_user_id = identity.get("sub")
    email = identity.get("contact_email")
    phone = identity.get("phone_number")
    if (
        not isinstance(auth_user_id, str)
        or not isinstance(phone, str)
        or identity.get("phone_number_verified") is not True
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="PHONE_VERIFICATION_REQUIRED"
        )
    try:
        norm_province, norm_district, norm_city = validate_sri_lankan_location(
            province=body.province,
            district=body.district,
            city=body.city,
        )
    except ValueError as err:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(err)
        ) from err

    normalized_email = email.strip().lower() if isinstance(email, str) and "@" in email else None
    matching_identity = User.auth_user_id == auth_user_id
    if normalized_email:
        matching_identity = matching_identity | (func.lower(User.email) == normalized_email)
    existing = await db.execute(select(User).where(matching_identity))
    user = existing.scalar_one_or_none()
    if user is not None:
        if user.auth_user_id not in (None, auth_user_id):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail="Profile already linked"
            )
        user.auth_user_id = auth_user_id
        return OnboardingStatus(
            status=user.status,
            profile_required=False,
            status_reason=user.status_reason,
            status_changed_at=user.status_changed_at,
        )
    user = User(
        auth_user_id=auth_user_id,
        business_name=body.business_name,
        contact_name=body.contact_name,
        email=normalized_email,
        phone=phone,
        province=norm_province,
        district=norm_district,
        city=norm_city,
        street_address=body.street_address.strip() if body.street_address else None,
        business_type=body.business_type,
        language_preference=body.language_preference,
        role="buyer",
        status="pending_approval",
    )
    db.add(user)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        existing = await db.execute(select(User).where(matching_identity))
        existing_user = existing.scalar_one_or_none()
        if existing_user is not None:
            if existing_user.auth_user_id not in (None, auth_user_id):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT, detail="Profile already linked"
                )
            return OnboardingStatus(
                status=existing_user.status,
                profile_required=False,
                status_reason=existing_user.status_reason,
                status_changed_at=existing_user.status_changed_at,
            )
        raise

    db.add(
        AuthAuditLog(
            auth_user_id=auth_user_id,
            portal_user_id=user.id,
            event_type="buyer_application_received",
            outcome="success",
        )
    )
    admin_result = await db.execute(
        select(User).where(User.role.in_(["admin", "super_admin"]), User.status == "active")
    )
    for recipient in admin_result.scalars().all():
        await publish_notification(
            db,
            user_id=recipient.id,
            notification_type="buyer_application",
            title="New buyer application",
            body="A buyer application is awaiting review.",
            title_key="notificationBuyerApplicationTitle",
            body_key="notificationBuyerApplicationBody",
            variables={"businessName": user.business_name or "Buyer"},
            entity_type="buyer",
            entity_id=str(user.id),
        )
    return OnboardingStatus(
        status="pending_approval",
        profile_required=False,
        status_reason=user.status_reason,
        status_changed_at=user.status_changed_at,
    )

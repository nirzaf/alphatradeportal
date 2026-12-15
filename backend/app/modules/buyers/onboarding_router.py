from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.analytics.public import best_effort_conversion
from app.modules.buyers.locations import validate_sri_lankan_location
from app.modules.buyers.models import User
from app.modules.buyers.user_schemas import OnboardingProfile, OnboardingStatus
from app.platform.auth.admin_client import AuthAuditLog
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.database.database import get_commit_before_response_db, get_db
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
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> OnboardingStatus:
    auth_user_id = identity.get("sub")
    email = identity.get("contact_email")
    if identity.get("support_session_id"):
        raise HTTPException(403, detail="SUPPORT_SESSION_NOT_ALLOWED")
    phone = identity.get("phone_number")
    if (
        not isinstance(auth_user_id, str)
        or not isinstance(phone, str)
        or identity.get("phone_number_verified") is not True
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="PHONE_VERIFICATION_REQUIRED"
        )
    norm_province = norm_district = norm_city = None
    try:
        if body.district and body.city:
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
    if normalized_email and normalized_email.endswith("@phone.invalid"):
        normalized_email = None
    email_verified = identity.get("email_verified") is True
    existing = await db.execute(
        select(User).where(User.auth_user_id == auth_user_id).with_for_update()
    )
    user = existing.scalar_one_or_none()
    if user is not None:
        return OnboardingStatus(
            status=user.status,
            profile_required=False,
            status_reason=user.status_reason,
            status_changed_at=user.status_changed_at,
        )

    if normalized_email:
        email_result = await db.execute(
            select(User).where(func.lower(User.email) == normalized_email).with_for_update()
        )
        legacy_profile = email_result.scalar_one_or_none()
        if legacy_profile is not None:
            if (
                not email_verified
                or legacy_profile.role != "buyer"
                or legacy_profile.auth_user_id is not None
            ):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="PROFILE_IDENTITY_CONFLICT",
                )
            legacy_profile.auth_user_id = auth_user_id
            db.add(
                AuthAuditLog(
                    auth_user_id=auth_user_id,
                    portal_user_id=legacy_profile.id,
                    event_type="buyer_legacy_profile_linked",
                    outcome="success",
                )
            )
            return OnboardingStatus(
                status=legacy_profile.status,
                profile_required=False,
                status_reason=legacy_profile.status_reason,
                status_changed_at=legacy_profile.status_changed_at,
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
        existing = await db.execute(select(User).where(User.auth_user_id == auth_user_id))
        existing_user = existing.scalar_one_or_none()
        if existing_user is not None:
            return OnboardingStatus(
                status=existing_user.status,
                profile_required=False,
                status_reason=existing_user.status_reason,
                status_changed_at=existing_user.status_changed_at,
            )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="PROFILE_IDENTITY_CONFLICT",
        ) from None

    db.add(
        AuthAuditLog(
            auth_user_id=auth_user_id,
            portal_user_id=user.id,
            event_type="buyer_application_received",
            outcome="success",
        )
    )
    admin_result = await db.execute(
        select(User).where(User.role == "admin", User.status == "active")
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
    await best_effort_conversion(db, identity, "registration", user.id)
    return OnboardingStatus(
        status="pending_approval",
        profile_required=False,
        status_reason=user.status_reason,
        status_changed_at=user.status_changed_at,
    )

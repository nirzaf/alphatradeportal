from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.auth_audit_log import AuthAuditLog
from app.models.user import User
from app.schemas.users import OnboardingProfile, OnboardingStatus
from app.security.jwt_verifier import CurrentIdentity

router = APIRouter(prefix="/api/onboarding", tags=["onboarding"])


@router.get("/status", response_model=OnboardingStatus)
async def onboarding_status(
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> OnboardingStatus:
    result = await db.execute(select(User).where(User.auth_user_id == identity["sub"]))
    user = result.scalar_one_or_none()
    return OnboardingStatus(status=user.status if user else "email_unverified", profile_required=user is None)


@router.post("/profile", response_model=OnboardingStatus, status_code=status.HTTP_201_CREATED)
async def create_profile(
    body: OnboardingProfile,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> OnboardingStatus:
    auth_user_id = identity.get("sub")
    email = identity.get("email")
    if not isinstance(auth_user_id, str) or not isinstance(email, str) or "@" not in email:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Identity email is required")
    existing = await db.execute(select(User).where((User.auth_user_id == auth_user_id) | (User.email == email.lower())))
    user = existing.scalar_one_or_none()
    if user is not None:
        if user.auth_user_id not in (None, auth_user_id):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Profile already linked")
        user.auth_user_id = auth_user_id
        return OnboardingStatus(status=user.status, profile_required=False)
    user = User(
        auth_user_id=auth_user_id,
        business_name=body.business_name,
        contact_name=body.contact_name,
        email=email.lower(),
        phone=body.phone,
        district=body.district,
        business_type=body.business_type,
        language_preference=body.language_preference,
        role="buyer",
        status="pending_approval",
    )
    db.add(user)
    await db.flush()
    db.add(AuthAuditLog(
        auth_user_id=auth_user_id,
        portal_user_id=user.id,
        event_type="buyer_application_received",
        outcome="success",
    ))
    return OnboardingStatus(status="pending_approval", profile_required=False)

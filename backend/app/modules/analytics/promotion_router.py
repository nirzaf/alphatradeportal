"""Buyer-owned consent and privacy-preserving promotion totals."""

from collections.abc import Awaitable
from typing import Annotated, TypeVar
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.analytics.promotion_attribution import (
    discard_observation,
    issue_consent_state_proof,
    observe,
    prepare_consent_intent,
    prepare_observation_intent,
    record_referral_progress,
    set_consent,
)
from app.modules.analytics.promotion_intents import (
    INTENT_LIFETIME_SECONDS,
    InvalidPromotionIntent,
    PromotionIntentUnavailable,
)
from app.modules.analytics.promotion_schemas import (
    PromotionAggregate,
    PromotionConsent,
    PromotionConsentIntentRequest,
    PromotionConsentRead,
    PromotionConsentUpdate,
    PromotionIntentResult,
    PromotionObservation,
    PromotionObservationIntentRequest,
    PromotionObservationIntentResult,
    PromotionObservationResult,
    ReferralProgress,
)
from app.platform.auth.access import Admin, require_role
from app.platform.auth.jwt_verifier import CurrentIdentity
from app.platform.auth.normal_session import validate_normal_session
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.database.database import get_commit_before_response_db, get_db

router = APIRouter(tags=["promotion analytics"])
T = TypeVar("T")


async def _intent_request(operation: Awaitable[T]) -> T:
    try:
        return await operation
    except InvalidPromotionIntent as exc:
        raise HTTPException(
            status_code=409,
            detail="PROMOTION_INTENT_INVALID_OR_STALE",
            headers={"Cache-Control": "no-store"},
        ) from exc
    except PromotionIntentUnavailable as exc:
        raise HTTPException(
            status_code=503,
            detail="PROMOTION_INTENT_UNAVAILABLE",
            headers={"Cache-Control": "no-store"},
        ) from exc


async def buyer_identity(
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> tuple[str, bool]:
    if identity.get("support_session_id"):
        raise HTTPException(status_code=403, detail="BUYER_ONLY")
    subject = identity.get("sub")
    if not isinstance(subject, str) or not 0 < len(subject) <= 128:
        raise HTTPException(status_code=401, detail="SESSION_REQUIRED")
    # Security writers use the exclusive side of this fence. Recheck the live
    # session and actual persona while it is held, including for onboarding.
    await policy_lock(db)
    await validate_normal_session(identity, db)
    profile = (
        (
            await db.execute(
                text("SELECT role,status FROM portal_users WHERE auth_user_id=:subject"),
                {"subject": subject},
            )
        )
        .mappings()
        .one_or_none()
    )
    if profile is not None:
        if profile["role"] != "buyer":
            raise HTTPException(status_code=403, detail="BUYER_ONLY")
        return subject, profile["status"] in {
            "active",
            "pending",
            "pending_approval",
            "email_unverified",
        }
    if identity.get("phone_number_verified") is not True:
        raise HTTPException(status_code=403, detail="PHONE_VERIFICATION_REQUIRED")
    verified = await db.scalar(
        text("SELECT phone_number_verified FROM auth_users WHERE id=:subject"), {"subject": subject}
    )
    if verified is not True:
        raise HTTPException(status_code=403, detail="PHONE_VERIFICATION_REQUIRED")
    return subject, True


BuyerIdentity = Annotated[tuple[str, bool], Depends(buyer_identity)]
ConsentEpoch = Annotated[UUID, Header(alias="X-Promotion-Consent-Epoch")]


@router.post("/api/v1/analytics/referral-progress", status_code=204)
async def post_referral_progress(
    body: ReferralProgress,
    buyer: BuyerIdentity,
    epoch: ConsentEpoch,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> Response:
    if not buyer[1] or not await record_referral_progress(db, buyer[0], identity, epoch, body):
        raise HTTPException(
            status_code=409,
            detail="PROMOTION_INTENT_INVALID_OR_STALE",
            headers={"Cache-Control": "no-store"},
        )
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.get("/api/v1/analytics/promotion-consent", response_model=PromotionConsentRead)
async def get_promotion_consent(
    response: Response,
    buyer: BuyerIdentity,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PromotionConsentRead:
    response.headers["Cache-Control"] = "no-store"
    epoch, version, proof, remaining = await _intent_request(
        issue_consent_state_proof(db, buyer[0], identity)
    )
    return PromotionConsentRead(
        consented=epoch is not None,
        consent_epoch=epoch,
        withdrawal_version=version,
        state_proof=proof,
        state_proof_expires_in=remaining,
    )


@router.post("/api/v1/analytics/promotion-consent/intents", response_model=PromotionIntentResult)
async def post_promotion_consent_intent(
    body: PromotionConsentIntentRequest,
    response: Response,
    buyer: BuyerIdentity,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PromotionIntentResult:
    """Prepare an explicit consent choice without persisting an intent."""
    response.headers["Cache-Control"] = "no-store"
    if body.consented and not buyer[1]:
        raise HTTPException(status_code=403, detail="ACCOUNT_NOT_ACTIVE")
    token = await _intent_request(
        prepare_consent_intent(
            db,
            buyer[0],
            body.consented,
            body.expected_epoch,
            body.expected_withdrawal_version,
            body.state_proof,
            identity,
        )
    )
    return PromotionIntentResult(intent_token=token, expires_in=INTENT_LIFETIME_SECONDS)


@router.put("/api/v1/analytics/promotion-consent", response_model=PromotionConsent)
async def put_promotion_consent(
    body: PromotionConsentUpdate,
    response: Response,
    buyer: BuyerIdentity,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> PromotionConsent:
    response.headers["Cache-Control"] = "no-store"
    if body.consented and not buyer[1]:
        raise HTTPException(status_code=403, detail="ACCOUNT_NOT_ACTIVE")
    epoch, version = await _intent_request(
        set_consent(db, buyer[0], body.consented, body.intent_token, identity)
    )
    return PromotionConsent(
        consented=epoch is not None, consent_epoch=epoch, withdrawal_version=version
    )


@router.post(
    "/api/v1/analytics/promotion-observations/intents",
    response_model=PromotionObservationIntentResult,
)
async def post_promotion_observation_intent(
    body: PromotionObservationIntentRequest,
    response: Response,
    buyer: BuyerIdentity,
    epoch: ConsentEpoch,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PromotionObservationIntentResult:
    """Bind an approximate encounter to a bounded retry token after consent."""
    response.headers["Cache-Control"] = "no-store"
    if not buyer[1]:
        raise HTTPException(status_code=403, detail="ACCOUNT_NOT_ACTIVE")
    observation_id, token = await _intent_request(
        prepare_observation_intent(
            db, buyer[0], epoch, str(body.revision_id), body.age_ms, identity
        )
    )
    return PromotionObservationIntentResult(
        observation_id=observation_id, intent_token=token, expires_in=INTENT_LIFETIME_SECONDS
    )


@router.post("/api/v1/analytics/promotion-observations", response_model=PromotionObservationResult)
async def post_promotion_observation(
    body: PromotionObservation,
    response: Response,
    buyer: BuyerIdentity,
    epoch: ConsentEpoch,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> PromotionObservationResult:
    response.headers["Cache-Control"] = "no-store"
    if not buyer[1]:
        raise HTTPException(status_code=403, detail="ACCOUNT_NOT_ACTIVE")
    accepted = await _intent_request(
        observe(
            db,
            buyer[0],
            str(body.revision_id),
            str(body.observation_id),
            body.age_ms,
            epoch,
            body.intent_token,
            identity,
        )
    )
    return PromotionObservationResult(accepted=accepted)


@router.delete("/api/v1/analytics/promotion-observations/{observation_id}", status_code=204)
async def delete_promotion_observation(
    observation_id: UUID,
    response: Response,
    buyer: BuyerIdentity,
    epoch: ConsentEpoch,
    identity: CurrentIdentity,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
) -> None:
    """Discard this Buyer's observation without withdrawing prior consent."""
    response.headers["Cache-Control"] = "no-store"
    await discard_observation(db, buyer[0], str(observation_id), epoch, identity)


@router.get("/api/v1/admin/analytics/promotions/{revision_id}", response_model=PromotionAggregate)
async def get_promotion_aggregate(
    revision_id: UUID,
    response: Response,
    admin: Admin,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PromotionAggregate:
    response.headers["Cache-Control"] = "no-store"
    original_role = admin.role
    await policy_lock(db)
    profile = (await current_policy(admin, db, refresh=True)).get("user")
    if profile is None or profile.status != "active" or profile.role != original_role:
        raise HTTPException(status_code=403, detail="ACCESS_POLICY_INVALID")
    if profile.password_change_required:
        raise HTTPException(status_code=403, detail="PASSWORD_CHANGE_REQUIRED")
    # Repeat the live-session/OTP/elevation and permission checks after taking
    # the security fence, rather than trusting the route's earlier snapshot.
    await require_role("admin")(profile, db.info.get("request_identity", {}), db)
    if profile.role != "super_admin":
        await require_permissions(profile, db, "reports.read")
    result = (
        (
            await db.execute(
                text("""
        SELECT revision.id,
          (SELECT count(DISTINCT o.subject) FROM promotion_attribution_observations o
           WHERE o.revision_id=revision.id AND o.observed_at > clock_timestamp()-INTERVAL '30 days') AS observations,
          (SELECT count(*) FROM promotion_attribution_conversions c
           WHERE c.revision_id=revision.id AND c.kind='registration'
             AND c.occurred_at > clock_timestamp()-INTERVAL '30 days') AS registrations,
          (SELECT count(*) FROM promotion_attribution_conversions c
           WHERE c.revision_id=revision.id AND c.kind='order'
             AND c.occurred_at > clock_timestamp()-INTERVAL '30 days') AS orders
        FROM promotion_revisions revision WHERE revision.id=:revision_id
    """),
                {"revision_id": str(revision_id)},
            )
        )
        .mappings()
        .one_or_none()
    )
    if result is None:
        raise HTTPException(status_code=404, detail="PROMOTION_REVISION_NOT_FOUND")
    return PromotionAggregate(
        revision_id=revision_id,
        observations=result["observations"],
        registrations=result["registrations"],
        orders=result["orders"],
    )

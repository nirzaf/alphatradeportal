"""Small, revision-bound promotion authoring and banner publication service."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import case, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.content_schemas import CampaignAudience
from app.modules.administration.promotion_models import (
    PromotionBannerSchedule,
    PromotionDecision,
    PromotionDraft,
    PromotionRevision,
    PromotionScheduleEvent,
    PromotionWorkflowState,
)
from app.modules.administration.promotion_schemas import (
    PromotionActionIn,
    PromotionListOut,
    PromotionProductOption,
    PromotionReviewIn,
    PromotionRevisionCreate,
    PromotionRevisionOut,
    PromotionRevisionUpdate,
    PromotionScheduleCancelIn,
    PromotionScheduleIn,
    PromotionScheduleOut,
)
from app.modules.catalog.public import Product, ProductImage
from app.platform.auth.access import require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.auth.policy import current_policy, policy_lock, require_permissions
from app.platform.database.search import LIKE_ESCAPE, contains_pattern
from app.platform.observability.audit import record_event
from app.platform.settings.config import settings

PROMOTION_PERMISSION = "business.settings.manage"
PROMOTION_BATCH_SIZE = 50
PROMOTION_LOCK_NAMESPACE = "alphatrade:promotion-operation:"
PROMOTION_SCHEDULE_LOCK = 7382101467


def _digest(payload: dict[str, Any]) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(encoded.encode()).hexdigest()


async def _operation_lock(db: AsyncSession, operation_id: UUID) -> None:
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:operation_key, 0))"),
        {"operation_key": f"{PROMOTION_LOCK_NAMESPACE}{operation_id}"},
    )


async def _authorize(db: AsyncSession, actor: AuthenticatedUser) -> None:
    if actor.role == "super_admin":
        profile = (await current_policy(actor, db, refresh=True))["user"]
        if profile is None or profile.status != "active" or profile.role != actor.role:
            raise HTTPException(status_code=403, detail="ACCESS_POLICY_INVALID")
        await require_role("admin")(profile, db.info.get("request_identity", {}), db)
        return
    await require_permissions(actor, db, PROMOTION_PERMISSION)


async def _last_decision(db: AsyncSession, revision_id: str) -> PromotionDecision | None:
    return await db.scalar(
        select(PromotionDecision)
        .where(PromotionDecision.revision_id == revision_id)
        .order_by(PromotionDecision.id.desc())
        .limit(1)
    )


async def _revision_out(db: AsyncSession, revision: PromotionRevision) -> PromotionRevisionOut:
    decision = await _last_decision(db, revision.id)
    status_map: dict[str, Literal["submitted", "approved", "rejected", "revoked"]] = {
        "submitted": "submitted",
        "approved": "approved",
        "rejected": "rejected",
        "revoked": "revoked",
    }
    return PromotionRevisionOut(
        draftId=revision.draft_id,
        revisionId=revision.id,
        version=revision.version,
        createdBy=str(revision.created_by),
        createdAt=revision.created_at,
        productId=revision.product_id,
        productName=revision.product_name_snapshot,
        assetUrl=revision.asset_url_snapshot,
        destinationUrl=revision.destination_url,
        captionEn=revision.captions_json["en"],
        captionTa=revision.captions_json["ta"],
        captionSi=revision.captions_json["si"],
        campaignType=revision.campaign_type,
        audience=CampaignAudience.model_validate(revision.audience_criteria or {}),
        contentHash=revision.content_hash,
        status=status_map.get(decision.action if decision else "", "draft"),
        latestReason=decision.reason if decision else "",
    )


def _request_hash(actor_id: int, operation: str, payload: dict[str, Any]) -> str:
    return _digest({"actor_id": str(actor_id), "operation": operation, "payload": payload})


async def _product_snapshot(db: AsyncSession, product_id: int) -> tuple[str, str]:
    image = (
        select(ProductImage.url)
        .where(ProductImage.product_id == Product.id, ProductImage.deleted_at.is_(None))
        .order_by(ProductImage.position, ProductImage.id)
        .limit(1)
        .scalar_subquery()
    )
    row = (
        await db.execute(
            select(Product.name, func.coalesce(image, Product.image_url)).where(
                Product.id == product_id, Product.active.is_(True)
            )
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="PROMOTION_PRODUCT_NOT_FOUND")
    product_name, image_url = row
    safe_image_url = _public_product_asset_url(image_url)
    if safe_image_url is None:
        raise HTTPException(status_code=409, detail="PROMOTION_PRODUCT_IMAGE_REQUIRED")
    return str(product_name), safe_image_url


def _destination_url(product_id: int) -> str:
    return f"{settings.buyer_portal_url.rstrip('/')}?product={product_id}"


def facebook_product_link(revision: PromotionRevision) -> str:
    return f"{settings.buyer_portal_url.rstrip('/')}/p/{revision.id}?product={revision.product_id}&source=facebook"


def _public_product_asset_url(value: object) -> str | None:
    if not isinstance(value, str) or not value.strip() or any(ord(char) < 32 for char in value):
        return None
    candidate = urlsplit(value.strip())
    configured = urlsplit(settings.rustfs_public_url.rstrip("/"))
    if (
        candidate.scheme not in {"http", "https"}
        or not candidate.hostname
        or candidate.username is not None
        or candidate.password is not None
    ):
        return None
    if settings.environment.lower() != "test" and (
        candidate.hostname.lower() != (configured.hostname or "").lower()
        or candidate.port != configured.port
    ):
        return None
    if settings.environment.lower() == "production" and candidate.scheme != "https":
        return None
    return value.strip()


async def create_promotion_revision(
    db: AsyncSession,
    actor: AuthenticatedUser,
    body: PromotionRevisionCreate,
    *,
    request_id: str | None = None,
) -> PromotionRevisionOut:
    await policy_lock(db)
    await _operation_lock(db, body.operation_id)
    await _authorize(db, actor)
    captions = {"en": body.caption_en, "ta": body.caption_ta, "si": body.caption_si}
    audience = body.audience.model_dump(exclude_none=True)
    content_payload = {
        "product_id": body.product_id,
        "captions": captions,
        "campaign_type": body.campaign_type,
        "audience": audience,
    }
    request_hash = _request_hash(
        actor.id, "create_revision", {"content": content_payload, "reason": body.reason}
    )
    existing = await db.scalar(
        select(PromotionRevision).where(PromotionRevision.operation_id == body.operation_id)
    )
    if existing is not None:
        if existing.created_by != actor.id or existing.request_hash != request_hash:
            raise HTTPException(status_code=409, detail="PROMOTION_OPERATION_CONFLICT")
        return await _revision_out(db, existing)

    product_name, image_url = await _product_snapshot(db, body.product_id)
    draft_id = str(uuid4())
    draft = PromotionDraft(id=draft_id, created_by=actor.id, current_version=1)
    revision = PromotionRevision(
        id=str(uuid4()),
        draft_id=draft_id,
        version=1,
        operation_id=body.operation_id,
        request_hash=request_hash,
        created_by=actor.id,
        product_id=body.product_id,
        product_name_snapshot=product_name,
        asset_url_snapshot=image_url,
        destination_url=_destination_url(body.product_id),
        captions_json=captions,
        campaign_type=body.campaign_type,
        audience_criteria=audience,
        content_hash=_digest(content_payload),
    )
    db.add_all([draft, revision])
    await db.flush()
    await record_event(
        db,
        event_type="promotion_revision_created",
        actor_id=actor.id,
        target_type="promotion_revision",
        target_id=revision.id,
        new={"draft_id": draft_id, "version": 1, "product_id": body.product_id},
        reason=body.reason,
        request_id=request_id[:64] if request_id else None,
    )
    return await _revision_out(db, revision)


async def update_promotion_revision(
    db: AsyncSession,
    actor: AuthenticatedUser,
    draft_id: str,
    body: PromotionRevisionUpdate,
    *,
    request_id: str | None = None,
) -> PromotionRevisionOut:
    await policy_lock(db)
    await _operation_lock(db, body.operation_id)
    await _authorize(db, actor)
    draft = await db.scalar(
        select(PromotionDraft)
        .where(PromotionDraft.id == draft_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if draft is None:
        raise HTTPException(status_code=404, detail="PROMOTION_DRAFT_NOT_FOUND")
    if draft.created_by != actor.id:
        raise HTTPException(status_code=403, detail="PROMOTION_DRAFT_OWNER_REQUIRED")
    payload = {
        "draft_id": draft_id,
        "expected_version": body.expected_version,
        "product_id": body.product_id,
        "captions": {"en": body.caption_en, "ta": body.caption_ta, "si": body.caption_si},
        "campaign_type": body.campaign_type,
        "audience": body.audience.model_dump(exclude_none=True),
        "reason": body.reason,
    }
    request_hash = _request_hash(actor.id, "update_revision", payload)
    existing = await db.scalar(
        select(PromotionRevision).where(PromotionRevision.operation_id == body.operation_id)
    )
    if existing is not None:
        if existing.created_by != actor.id or existing.request_hash != request_hash:
            raise HTTPException(status_code=409, detail="PROMOTION_OPERATION_CONFLICT")
        return await _revision_out(db, existing)
    if draft.current_version != body.expected_version:
        raise HTTPException(
            status_code=409,
            detail={"code": "PROMOTION_VERSION_CONFLICT", "version": draft.current_version},
        )
    product_name, image_url = await _product_snapshot(db, body.product_id)
    version = draft.current_version + 1
    captions = payload["captions"]
    audience = payload["audience"]
    revision = PromotionRevision(
        id=str(uuid4()),
        draft_id=draft_id,
        version=version,
        operation_id=body.operation_id,
        request_hash=request_hash,
        created_by=actor.id,
        product_id=body.product_id,
        product_name_snapshot=product_name,
        asset_url_snapshot=image_url,
        destination_url=_destination_url(body.product_id),
        captions_json=captions,
        campaign_type=body.campaign_type,
        audience_criteria=audience,
        content_hash=_digest(
            {
                key: value
                for key, value in payload.items()
                if key not in {"expected_version", "reason"}
            }
        ),
    )
    draft.current_version = version
    db.add(revision)
    await db.flush()
    await record_event(
        db,
        event_type="promotion_revision_created",
        actor_id=actor.id,
        target_type="promotion_revision",
        target_id=revision.id,
        previous={"draft_id": draft_id, "version": body.expected_version},
        new={"draft_id": draft_id, "version": version, "product_id": body.product_id},
        reason=body.reason,
        request_id=request_id[:64] if request_id else None,
    )
    return await _revision_out(db, revision)


async def _record_decision(
    db: AsyncSession,
    actor: AuthenticatedUser,
    revision: PromotionRevision,
    operation_id: UUID,
    action: str,
    reason: str,
    request_id: str | None,
) -> PromotionRevisionOut:
    decision_hash = _request_hash(
        actor.id,
        action,
        {"draft_id": revision.draft_id, "revision_id": revision.id, "reason": reason},
    )
    prior = await db.scalar(
        select(PromotionDecision).where(PromotionDecision.operation_id == operation_id)
    )
    if prior is not None:
        if (
            prior.actor_id != actor.id
            or prior.revision_id != revision.id
            or prior.action != action
            or prior.request_hash != decision_hash
        ):
            raise HTTPException(status_code=409, detail="PROMOTION_OPERATION_CONFLICT")
        return await _revision_out(db, revision)
    decision = PromotionDecision(
        operation_id=operation_id,
        request_hash=decision_hash,
        draft_id=revision.draft_id,
        revision_id=revision.id,
        actor_id=actor.id,
        action=action,
        reason=reason,
    )
    db.add(decision)
    await db.flush()
    await record_event(
        db,
        event_type=f"promotion_{action}",
        actor_id=actor.id,
        target_type="promotion_revision",
        target_id=revision.id,
        new={"draft_id": revision.draft_id, "version": revision.version, "action": action},
        reason=reason,
        request_id=request_id[:64] if request_id else None,
    )
    return await _revision_out(db, revision)


async def _replay_decision(
    db: AsyncSession,
    actor: AuthenticatedUser,
    revision: PromotionRevision,
    operation_id: UUID,
    action: str,
    reason: str,
) -> PromotionRevisionOut | None:
    prior = await db.scalar(
        select(PromotionDecision).where(PromotionDecision.operation_id == operation_id)
    )
    if prior is None:
        return None
    expected_hash = _request_hash(
        actor.id,
        action,
        {"draft_id": revision.draft_id, "revision_id": revision.id, "reason": reason},
    )
    if (
        prior.actor_id != actor.id
        or prior.revision_id != revision.id
        or prior.action != action
        or prior.request_hash != expected_hash
    ):
        raise HTTPException(status_code=409, detail="PROMOTION_OPERATION_CONFLICT")
    return await _revision_out(db, revision)


async def submit_promotion_revision(
    db: AsyncSession,
    actor: AuthenticatedUser,
    body: PromotionActionIn,
    *,
    request_id: str | None = None,
) -> PromotionRevisionOut:
    await policy_lock(db)
    await _operation_lock(db, body.operation_id)
    await _authorize(db, actor)
    revision = await db.scalar(
        select(PromotionRevision)
        .where(PromotionRevision.id == body.revision_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if revision is None:
        raise HTTPException(status_code=404, detail="PROMOTION_REVISION_NOT_FOUND")
    replay = await _replay_decision(
        db, actor, revision, body.operation_id, "submitted", body.reason
    )
    if replay is not None:
        return replay
    draft = (
        await db.execute(
            select(PromotionDraft)
            .where(PromotionDraft.id == revision.draft_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if draft is None or draft.created_by != actor.id or revision.version != draft.current_version:
        raise HTTPException(status_code=404, detail="PROMOTION_REVISION_NOT_FOUND")
    if await _last_decision(db, revision.id) is not None:
        raise HTTPException(status_code=409, detail="PROMOTION_REVISION_NOT_DRAFT")
    return await _record_decision(
        db, actor, revision, body.operation_id, "submitted", body.reason, request_id
    )


async def review_promotion_revision(
    db: AsyncSession,
    actor: AuthenticatedUser,
    body: PromotionReviewIn,
    *,
    request_id: str | None = None,
) -> PromotionRevisionOut:
    await policy_lock(db)
    await _operation_lock(db, body.operation_id)
    await _authorize(db, actor)
    revision = await db.scalar(
        select(PromotionRevision)
        .where(PromotionRevision.id == body.revision_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if revision is None:
        raise HTTPException(status_code=404, detail="PROMOTION_REVISION_NOT_FOUND")
    decision_action = {
        "approve": "approved",
        "reject": "rejected",
        "revoke": "revoked",
    }[body.action]
    replay = await _replay_decision(
        db, actor, revision, body.operation_id, decision_action, body.reason
    )
    if replay is not None:
        return replay
    if revision.created_by == actor.id:
        raise HTTPException(status_code=403, detail="INDEPENDENT_REVIEW_REQUIRED")
    current = await _last_decision(db, revision.id)
    allowed = {
        "approve": current is not None and current.action == "submitted",
        "reject": current is not None and current.action == "submitted",
        "revoke": current is not None and current.action == "approved",
    }
    if not allowed[body.action]:
        raise HTTPException(status_code=409, detail="PROMOTION_REVIEW_STATE_CONFLICT")
    return await _record_decision(
        db,
        actor,
        revision,
        body.operation_id,
        decision_action,
        body.reason,
        request_id,
    )


async def schedule_promotion_banner(
    db: AsyncSession,
    actor: AuthenticatedUser,
    body: PromotionScheduleIn,
    *,
    request_id: str | None = None,
) -> PromotionScheduleOut:
    await policy_lock(db)
    await _operation_lock(db, body.operation_id)
    await _authorize(db, actor)
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": PROMOTION_SCHEDULE_LOCK})
    state = await db.scalar(
        select(PromotionWorkflowState)
        .where(PromotionWorkflowState.id == 1)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if state is None:
        raise HTTPException(status_code=503, detail="PROMOTION_WORKFLOW_UNAVAILABLE")
    existing_event = await db.scalar(
        select(PromotionScheduleEvent).where(
            PromotionScheduleEvent.operation_id == body.operation_id
        )
    )
    if existing_event is not None:
        expected_hash = _request_hash(
            actor.id,
            "schedule",
            {
                "revision_id": body.revision_id,
                "starts_at": body.starts_at.isoformat(),
                "ends_at": body.ends_at.isoformat(),
                "expected_version": body.expected_version,
                "reason": body.reason,
            },
        )
        if (
            existing_event.actor_id != actor.id
            or existing_event.action != "scheduled"
            or existing_event.request_hash != expected_hash
        ):
            raise HTTPException(status_code=409, detail="PROMOTION_OPERATION_CONFLICT")
        return await _schedule_out(db, existing_event.schedule_id)
    if state.schedule_version != body.expected_version:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "PROMOTION_SCHEDULE_VERSION_CONFLICT",
                "version": state.schedule_version,
            },
        )
    revision = await approved_promotion_revision(db, body.revision_id, lock=True)
    if body.starts_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=422, detail="PROMOTION_SCHEDULE_MUST_START_IN_FUTURE")
    latest_action = (
        select(PromotionDecision.action)
        .where(PromotionDecision.revision_id == PromotionRevision.id)
        .order_by(PromotionDecision.id.desc())
        .limit(1)
        .scalar_subquery()
    )
    overlap = await db.scalar(
        select(PromotionBannerSchedule.id)
        .join(PromotionRevision, PromotionRevision.id == PromotionBannerSchedule.revision_id)
        .join(Product, Product.id == PromotionRevision.product_id)
        .where(
            PromotionBannerSchedule.active.is_(True),
            PromotionBannerSchedule.starts_at < body.ends_at,
            PromotionBannerSchedule.ends_at > body.starts_at,
            Product.active.is_(True),
            latest_action == "approved",
        )
        .limit(1)
    )
    if overlap is not None:
        raise HTTPException(status_code=409, detail="PROMOTION_SCHEDULE_OVERLAP")
    version = state.schedule_version + 1
    schedule = PromotionBannerSchedule(
        revision_id=revision.id,
        operation_id=body.operation_id,
        request_hash=_request_hash(
            actor.id,
            "schedule",
            {
                "revision_id": revision.id,
                "starts_at": body.starts_at.isoformat(),
                "ends_at": body.ends_at.isoformat(),
                "expected_version": body.expected_version,
                "reason": body.reason,
            },
        ),
        version=version,
        starts_at=body.starts_at,
        ends_at=body.ends_at,
        active=True,
        created_by=actor.id,
    )
    state.schedule_version = version
    db.add(schedule)
    await db.flush()
    db.add(
        PromotionScheduleEvent(
            operation_id=body.operation_id,
            request_hash=schedule.request_hash,
            schedule_id=schedule.id,
            actor_id=actor.id,
            action="scheduled",
            reason=body.reason,
            snapshot_json={
                "revision_id": revision.id,
                "starts_at": body.starts_at.isoformat(),
                "ends_at": body.ends_at.isoformat(),
                "version": version,
            },
        )
    )
    await record_event(
        db,
        event_type="promotion_banner_scheduled",
        actor_id=actor.id,
        target_type="promotion_schedule",
        target_id=schedule.id,
        new={"revision_id": revision.id, "version": version},
        reason=body.reason,
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return PromotionScheduleOut(
        id=schedule.id,
        revisionId=revision.id,
        revisionVersion=revision.version,
        startsAt=schedule.starts_at,
        endsAt=schedule.ends_at,
        version=schedule.version,
        active=True,
    )


async def _schedule_out(db: AsyncSession, schedule_id: int) -> PromotionScheduleOut:
    row = (
        await db.execute(
            select(PromotionBannerSchedule, PromotionRevision.version)
            .join(PromotionRevision, PromotionRevision.id == PromotionBannerSchedule.revision_id)
            .where(PromotionBannerSchedule.id == schedule_id)
        )
    ).one()
    schedule, revision_version = row
    return PromotionScheduleOut(
        id=schedule.id,
        revisionId=schedule.revision_id,
        revisionVersion=revision_version,
        startsAt=schedule.starts_at,
        endsAt=schedule.ends_at,
        version=schedule.version,
        active=schedule.active,
    )


async def cancel_promotion_banner_schedule(
    db: AsyncSession,
    actor: AuthenticatedUser,
    schedule_id: int,
    body: PromotionScheduleCancelIn,
    *,
    request_id: str | None = None,
) -> PromotionScheduleOut:
    await policy_lock(db)
    await _operation_lock(db, body.operation_id)
    await _authorize(db, actor)
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": PROMOTION_SCHEDULE_LOCK})
    state = await db.scalar(
        select(PromotionWorkflowState)
        .where(PromotionWorkflowState.id == 1)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if state is None:
        raise HTTPException(status_code=503, detail="PROMOTION_WORKFLOW_UNAVAILABLE")
    event_hash = _request_hash(
        actor.id,
        "cancel_schedule",
        {
            "schedule_id": schedule_id,
            "expected_version": body.expected_version,
            "reason": body.reason,
        },
    )
    prior = await db.scalar(
        select(PromotionScheduleEvent).where(
            PromotionScheduleEvent.operation_id == body.operation_id
        )
    )
    if prior is not None:
        if (
            prior.actor_id != actor.id
            or prior.schedule_id != schedule_id
            or prior.action != "cancelled"
            or prior.request_hash != event_hash
        ):
            raise HTTPException(status_code=409, detail="PROMOTION_OPERATION_CONFLICT")
        return await _schedule_out(db, schedule_id)
    if state.schedule_version != body.expected_version:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "PROMOTION_SCHEDULE_VERSION_CONFLICT",
                "version": state.schedule_version,
            },
        )
    schedule = await db.scalar(
        select(PromotionBannerSchedule)
        .where(PromotionBannerSchedule.id == schedule_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if schedule is None:
        raise HTTPException(status_code=404, detail="PROMOTION_SCHEDULE_NOT_FOUND")
    if not schedule.active:
        raise HTTPException(status_code=409, detail="PROMOTION_SCHEDULE_ALREADY_CANCELLED")
    schedule.active = False
    state.schedule_version += 1
    db.add(
        PromotionScheduleEvent(
            operation_id=body.operation_id,
            request_hash=event_hash,
            schedule_id=schedule.id,
            actor_id=actor.id,
            action="cancelled",
            reason=body.reason,
            snapshot_json={
                "revision_id": schedule.revision_id,
                "starts_at": schedule.starts_at.isoformat(),
                "ends_at": schedule.ends_at.isoformat(),
                "version": schedule.version,
            },
        )
    )
    await record_event(
        db,
        event_type="promotion_banner_schedule_cancelled",
        actor_id=actor.id,
        target_type="promotion_schedule",
        target_id=schedule.id,
        previous={"active": True},
        new={"active": False, "version": state.schedule_version},
        reason=body.reason,
        request_id=request_id[:64] if request_id else None,
    )
    await db.flush()
    return await _schedule_out(db, schedule.id)


async def _list_schedules(db: AsyncSession) -> list[PromotionScheduleOut]:
    rows = (
        await db.execute(
            select(PromotionBannerSchedule, PromotionRevision.version)
            .join(PromotionRevision, PromotionRevision.id == PromotionBannerSchedule.revision_id)
            .where(PromotionBannerSchedule.active.is_(True))
            .order_by(PromotionBannerSchedule.starts_at, PromotionBannerSchedule.id)
            .limit(PROMOTION_BATCH_SIZE)
        )
    ).all()
    return [
        PromotionScheduleOut(
            id=schedule.id,
            revisionId=schedule.revision_id,
            revisionVersion=version,
            startsAt=schedule.starts_at,
            endsAt=schedule.ends_at,
            version=schedule.version,
            active=schedule.active,
        )
        for schedule, version in rows
    ]


async def list_promotions(db: AsyncSession, actor: AuthenticatedUser) -> PromotionListOut:
    await policy_lock(db)
    await _authorize(db, actor)
    revisions = (
        await db.scalars(
            select(PromotionRevision)
            .order_by(PromotionRevision.created_at.desc(), PromotionRevision.id.desc())
            .limit(PROMOTION_BATCH_SIZE)
        )
    ).all()
    state = await db.get(PromotionWorkflowState, 1)
    return PromotionListOut(
        revisions=[await _revision_out(db, revision) for revision in revisions],
        schedules=await _list_schedules(db),
        scheduleVersion=state.schedule_version if state else 0,
    )


async def list_promotion_products(
    db: AsyncSession,
    actor: AuthenticatedUser,
    *,
    product_id: int | None = None,
    product_search: str | None = None,
) -> list[PromotionProductOption]:
    await policy_lock(db)
    await _authorize(db, actor)
    if product_id is not None:
        name, asset_url = await _product_snapshot(db, product_id)
        return [PromotionProductOption(id=product_id, name=name, assetUrl=asset_url)]
    image = (
        select(ProductImage.url)
        .where(
            ProductImage.product_id == Product.id,
            ProductImage.deleted_at.is_(None),
        )
        .order_by(ProductImage.position, ProductImage.id)
        .limit(1)
        .scalar_subquery()
    )
    query = select(Product.id, Product.name, func.coalesce(image, Product.image_url)).where(
        Product.active.is_(True),
        func.nullif(func.btrim(func.coalesce(image, Product.image_url)), "").is_not(None),
    )
    if product_search is not None:
        pattern = contains_pattern(product_search)
        query = query.where(
            or_(
                Product.name.ilike(pattern, escape=LIKE_ESCAPE),
                Product.sku.ilike(pattern, escape=LIKE_ESCAPE),
            )
        ).order_by((func.lower(Product.sku) == func.lower(product_search)).desc())
    rows = (
        await db.execute(query.order_by(Product.name, Product.id).limit(PROMOTION_BATCH_SIZE * 4))
    ).all()
    options = []
    for product_id, name, asset_url in rows:
        if product_id is None:
            continue
        safe_url = _public_product_asset_url(asset_url)
        if safe_url is not None:
            options.append(PromotionProductOption(id=product_id, name=name, assetUrl=safe_url))
    return options


async def get_promotion_revision(
    db: AsyncSession, actor: AuthenticatedUser, revision_id: str
) -> PromotionRevisionOut:
    await policy_lock(db)
    await _authorize(db, actor)
    revision = await db.scalar(select(PromotionRevision).where(PromotionRevision.id == revision_id))
    if revision is None:
        raise HTTPException(status_code=404, detail="PROMOTION_REVISION_NOT_FOUND")
    return await _revision_out(db, revision)


async def approved_promotion_revision(
    db: AsyncSession, revision_id: str, *, lock: bool = False
) -> PromotionRevision:
    query = select(PromotionRevision).where(PromotionRevision.id == revision_id)
    if lock:
        query = query.with_for_update()
    revision = await db.scalar(query.execution_options(populate_existing=True))
    decision = await _last_decision(db, revision_id) if revision else None
    if revision is None:
        raise HTTPException(status_code=404, detail="PROMOTION_REVISION_NOT_FOUND")
    if decision is None or decision.action != "approved":
        raise HTTPException(status_code=409, detail="PROMOTION_APPROVAL_REQUIRED")
    await _require_active_promotion_product(db, revision)
    return revision


async def facebook_draft_revision(
    db: AsyncSession, revision_id: str, actor_id: int, *, lock: bool
) -> PromotionRevision:
    """Resolve an author's current, unsubmitted revision for Facebook only."""
    revision = await db.get(PromotionRevision, revision_id, with_for_update=lock)
    if revision is None or revision.created_by != actor_id:
        raise HTTPException(status_code=404, detail="PROMOTION_REVISION_NOT_FOUND")
    draft = await db.get(PromotionDraft, revision.draft_id, with_for_update=lock)
    if draft is None or draft.created_by != actor_id:
        raise HTTPException(status_code=404, detail="PROMOTION_REVISION_NOT_FOUND")
    if draft.current_version != revision.version or await _last_decision(db, revision_id):
        raise HTTPException(status_code=409, detail="FACEBOOK_PREVIEW_STALE")
    await _require_active_promotion_product(db, revision)
    return revision


async def _require_active_promotion_product(db: AsyncSession, revision: PromotionRevision) -> None:
    active = await db.scalar(
        select(Product.id).where(Product.id == revision.product_id, Product.active.is_(True))
    )
    if active is None:
        raise HTTPException(status_code=409, detail="PROMOTION_PRODUCT_NOT_ACTIVE")


async def promotion_revision_is_approved(db: AsyncSession, revision_id: str) -> bool:
    revision = await db.scalar(
        select(PromotionRevision.id).where(PromotionRevision.id == revision_id)
    )
    if revision is None:
        return False
    decision = await _last_decision(db, revision_id)
    if decision is None or decision.action != "approved":
        return False
    active_product = await db.scalar(
        select(Product.id)
        .join(PromotionRevision, PromotionRevision.product_id == Product.id)
        .where(PromotionRevision.id == revision_id, Product.active.is_(True))
    )
    return active_product is not None


async def effective_public_banner(db: AsyncSession) -> tuple[dict[str, Any], datetime | None]:
    now = datetime.now(timezone.utc)
    latest_action = (
        select(PromotionDecision.action)
        .where(PromotionDecision.revision_id == PromotionRevision.id)
        .order_by(PromotionDecision.id.desc())
        .limit(1)
        .scalar_subquery()
    )
    row = (
        await db.execute(
            select(PromotionRevision, PromotionBannerSchedule)
            .join(
                PromotionBannerSchedule,
                PromotionBannerSchedule.revision_id == PromotionRevision.id,
            )
            .join(Product, Product.id == PromotionRevision.product_id)
            .where(
                PromotionBannerSchedule.active.is_(True),
                PromotionBannerSchedule.starts_at <= now,
                PromotionBannerSchedule.ends_at > now,
                Product.active.is_(True),
                latest_action == "approved",
            )
            .order_by(PromotionBannerSchedule.starts_at.desc(), PromotionBannerSchedule.id.desc())
            .limit(1)
        )
    ).one_or_none()
    next_boundary = await db.scalar(
        select(
            func.min(
                case(
                    (PromotionBannerSchedule.starts_at > now, PromotionBannerSchedule.starts_at),
                    else_=PromotionBannerSchedule.ends_at,
                )
            )
        )
        .select_from(PromotionBannerSchedule)
        .join(PromotionRevision, PromotionRevision.id == PromotionBannerSchedule.revision_id)
        .join(Product, Product.id == PromotionRevision.product_id)
        .where(
            PromotionBannerSchedule.active.is_(True),
            PromotionBannerSchedule.ends_at > now,
            Product.active.is_(True),
            latest_action == "approved",
        )
    )
    if row is None:
        return {
            "promo_banner_url": "",
            "promo_banner_link_url": "",
            "promo_banner_active": False,
            "campaign_type": "promotional_offers",
        }, next_boundary
    revision, _schedule = row
    return {
        "promo_banner_url": revision.asset_url_snapshot,
        "promo_banner_link_url": revision.destination_url,
        "promo_banner_active": True,
        "campaign_type": revision.campaign_type,
    }, next_boundary


__all__ = [
    "approved_promotion_revision",
    "cancel_promotion_banner_schedule",
    "create_promotion_revision",
    "effective_public_banner",
    "get_promotion_revision",
    "list_promotions",
    "list_promotion_products",
    "promotion_revision_is_approved",
    "review_promotion_revision",
    "schedule_promotion_banner",
    "submit_promotion_revision",
    "update_promotion_revision",
]

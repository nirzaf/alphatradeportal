"""Durable, resumable promotional campaign fan-out."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import and_, func, insert, literal, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.modules.administration.campaign_models import CampaignJob, CampaignRecipient
from app.modules.buyers.public import BuyerNotificationPreference, User
from app.modules.catalog.public import Product
from app.modules.notifications.public import (
    EmailOutbox,
    SmsOutbox,
    campaign_sms,
    create_notification,
)
from app.modules.orders.public import Order, OrderItem
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.observability.redaction import redact_text
from app.platform.settings.config import settings

CAMPAIGN_TEMPLATES: dict[str, dict[str, str]] = {
    "new_products": {
        "email_template": "promo-new-products",
        "notification_title": "New products have arrived",
        "notification_body": "Explore the latest wholesale products now available at Alpha Trade Centre.",
    },
    "promotional_offers": {
        "email_template": "promo-promotional-offers",
        "notification_title": "New promotional offers are live",
        "notification_body": "Open the catalog to view the latest wholesale offers from Alpha Trade Centre.",
    },
}


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass(frozen=True, slots=True)
class CampaignLease:
    job_id: str
    lock_token: str


def serialize_campaign(job: CampaignJob) -> dict[str, Any]:
    return {
        "job_id": job.id,
        "campaign_type": job.campaign_type,
        "status": job.status,
        "processed_count": job.processed_count,
        "notifications_created": job.notifications_queued,
        "sms_queued": job.sms_queued,
        "emails_queued": job.emails_queued,
        "audience_count": getattr(job, "audience_count", 0) or 0,
        "audience_criteria": getattr(job, "audience_criteria", None),
        "last_error": job.last_error,
        "created_at": job.created_at.isoformat() if job.created_at else None,
        "completed_at": job.completed_at.isoformat() if job.completed_at else None,
    }


async def create_campaign_job(
    db,
    *,
    campaign_type: str,
    banner_url: str,
    link_url: str,
    created_by: int,
    idempotency_key: str,
    audience_criteria: dict[str, Any] | None = None,
    expected_audience_count: int | None = None,
    promotion_revision_id: str | None = None,
) -> CampaignJob:
    job_id = str(uuid4())
    await db.execute(
        pg_insert(CampaignJob)
        .values(
            id=job_id,
            idempotency_key=idempotency_key,
            campaign_type=campaign_type,
            banner_url=banner_url,
            link_url=link_url,
            created_by=created_by,
            promotion_revision_id=promotion_revision_id,
            status="queued",
            next_attempt_at=_utcnow(),
            audience_criteria=audience_criteria or {},
            audience_snapshot_at=None,
        )
        .on_conflict_do_nothing(index_elements=[CampaignJob.idempotency_key])
    )
    job = (
        await db.execute(
            select(CampaignJob)
            .where(CampaignJob.idempotency_key == idempotency_key)
            .with_for_update()
        )
    ).scalar_one()
    if job.id != job_id and (
        job.campaign_type != campaign_type
        or job.banner_url != banner_url
        or job.link_url != link_url
        or (job.audience_criteria or {}) != (audience_criteria or {})
        or job.created_by != created_by
        or job.promotion_revision_id != promotion_revision_id
    ):
        raise HTTPException(status_code=409, detail="IDEMPOTENCY_KEY_REUSED")
    if getattr(job, "audience_snapshot_at", None) is None:
        await db.execute(
            insert(CampaignRecipient).from_select(
                ["campaign_job_id", "buyer_id"],
                select(literal(job.id), User.id).where(
                    *_audience_predicates(audience_criteria or {})
                ),
            )
        )
        job.audience_count = int(
            (
                await db.execute(
                    select(func.count())
                    .select_from(CampaignRecipient)
                    .where(CampaignRecipient.campaign_job_id == job.id)
                )
            ).scalar_one()
        )
        if expected_audience_count is not None and job.audience_count != expected_audience_count:
            raise HTTPException(status_code=409, detail="CAMPAIGN_AUDIENCE_CHANGED")
        job.audience_snapshot_at = _utcnow()
        await db.flush()
    return job


def _audience_predicates(criteria: dict[str, Any]) -> list[Any]:
    predicates: list[Any] = [User.role == "buyer", User.status == "active"]
    if criteria.get("province"):
        predicates.append(User.province == criteria["province"])
    if criteria.get("district"):
        predicates.append(User.district == criteria["district"])
    if criteria.get("business_type"):
        predicates.append(User.business_type == criteria["business_type"])
    if criteria.get("inactive_days"):
        predicates.append(
            or_(
                User.last_active_at.is_(None),
                User.last_active_at < _utcnow() - timedelta(days=criteria["inactive_days"]),
            )
        )
    purchased = criteria.get("purchased_category")
    within_days = criteria.get("purchased_within_days")
    if purchased or within_days:
        purchase_predicates: list[Any] = [Order.buyer_id == User.id, Order.status == "delivered"]
        if within_days:
            purchase_predicates.append(Order.created_at >= _utcnow() - timedelta(days=within_days))
        if purchased:
            purchase_predicates.extend(
                [
                    OrderItem.order_id == Order.id,
                    Product.id == OrderItem.product_id,
                    Product.category == purchased,
                ]
            )
        predicates.append(
            select(Order.id)
            .join(OrderItem, OrderItem.order_id == Order.id)
            .join(Product, Product.id == OrderItem.product_id)
            .where(*purchase_predicates)
            .exists()
        )
    return predicates


def campaign_audience_query(criteria: dict[str, Any]):
    return select(User.id).where(*_audience_predicates(criteria))


async def snapshot_audience(db, criteria: dict[str, Any]) -> list[int]:
    return list(
        (
            await db.execute(
                select(User.id).where(and_(*_audience_predicates(criteria))).order_by(User.id)
            )
        )
        .scalars()
        .all()
    )


async def count_active_buyers(db) -> int:
    return int(
        (
            await db.execute(
                select(func.count(User.id)).where(User.role == "buyer", User.status == "active")
            )
        ).scalar_one()
    )


async def count_audience(db, criteria: dict[str, Any]) -> int:
    return int(
        (
            await db.execute(select(func.count(User.id)).where(*_audience_predicates(criteria)))
        ).scalar_one()
    )


async def get_campaign_job(db, job_id: str) -> CampaignJob | None:
    return (
        await db.execute(select(CampaignJob).where(CampaignJob.id == job_id))
    ).scalar_one_or_none()


async def _claim_campaign_job() -> CampaignLease | None:
    now = _utcnow()
    async with async_session() as session:
        job = (
            await session.execute(
                select(CampaignJob)
                .where(
                    CampaignJob.status.in_(("queued", "processing")),
                    CampaignJob.next_attempt_at <= now,
                    or_(CampaignJob.locked_until.is_(None), CampaignJob.locked_until < now),
                )
                .order_by(CampaignJob.created_at, CampaignJob.id)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
        ).scalar_one_or_none()
        if job is None:
            return None
        token = str(uuid4())
        job.status = "processing"
        job.lock_token = token
        job.locked_until = now + timedelta(seconds=settings.campaign_job_lease_seconds)
        await session.commit()
        return CampaignLease(job_id=job.id, lock_token=token)


async def _process_campaign_batch(lease: CampaignLease) -> str:
    now = _utcnow()
    async with async_session() as session:
        job = (
            await session.execute(
                select(CampaignJob)
                .where(
                    CampaignJob.id == lease.job_id,
                    CampaignJob.status == "processing",
                    CampaignJob.lock_token == lease.lock_token,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if job is None:
            return "claim_lost"
        from app.modules.administration.promotion_service import approved_promotion_revision

        try:
            if not job.promotion_revision_id:
                raise HTTPException(status_code=409, detail="PROMOTION_APPROVAL_REQUIRED")
            revision = await approved_promotion_revision(
                session, job.promotion_revision_id, lock=True
            )
            if (
                revision.asset_url_snapshot != job.banner_url
                or revision.destination_url != job.link_url
                or revision.campaign_type != job.campaign_type
            ):
                raise HTTPException(status_code=409, detail="PROMOTION_PAYLOAD_MISMATCH")
        except HTTPException as exc:
            job.status = "failed"
            job.completed_at = now
            job.locked_until = None
            job.lock_token = None
            job.last_error = str(exc.detail)
            await session.commit()
            return "rejected"
        if job.audience_criteria is not None:
            buyers = (
                (
                    await session.execute(
                        select(User)
                        .join(CampaignRecipient, CampaignRecipient.buyer_id == User.id)
                        .where(
                            CampaignRecipient.campaign_job_id == job.id,
                            CampaignRecipient.sent_at.is_(None),
                            User.role == "buyer",
                            User.status == "active",
                        )
                        .order_by(User.id)
                        .limit(settings.campaign_fanout_batch_size)
                    )
                )
                .scalars()
                .all()
            )
        else:
            buyers = (
                (
                    await session.execute(
                        select(User)
                        .where(
                            User.role == "buyer",
                            User.status == "active",
                            User.id > job.last_buyer_id,
                        )
                        .order_by(User.id)
                        .limit(settings.campaign_fanout_batch_size)
                    )
                )
                .scalars()
                .all()
            )
        if not buyers:
            job.status = "completed"
            job.completed_at = now
            job.locked_until = None
            job.lock_token = None
            job.last_error = None
            await session.commit()
            return "completed"

        buyer_ids = [buyer.id for buyer in buyers]
        existing_ids = set()
        if job.audience_criteria is None:
            existing_ids = set(
                (
                    await session.execute(
                        select(CampaignRecipient.buyer_id).where(
                            CampaignRecipient.campaign_job_id == job.id,
                            CampaignRecipient.buyer_id.in_(buyer_ids),
                            CampaignRecipient.sent_at.is_not(None),
                        )
                    )
                )
                .scalars()
                .all()
            )
        pending_buyers = [buyer for buyer in buyers if buyer.id not in existing_ids]
        template = CAMPAIGN_TEMPLATES.get(
            job.campaign_type, CAMPAIGN_TEMPLATES["promotional_offers"]
        )

        if pending_buyers:
            if job.audience_criteria is None:
                await session.execute(
                    insert(CampaignRecipient),
                    [{"campaign_job_id": job.id, "buyer_id": buyer.id} for buyer in pending_buyers],
                )
            preference_rows = (
                (
                    await session.execute(
                        select(BuyerNotificationPreference).where(
                            BuyerNotificationPreference.buyer_id.in_(
                                [buyer.id for buyer in pending_buyers]
                            )
                        )
                    )
                )
                .scalars()
                .all()
            )
            preferences = {preference.buyer_id: preference for preference in preference_rows}

            def opted_in(buyer_id: int, field: str) -> bool:
                preference = preferences.get(buyer_id)
                return preference is None or getattr(preference, field, None) is not False

            in_app_buyers = [
                buyer for buyer in pending_buyers if opted_in(buyer.id, "promotional_in_app")
            ]
            for buyer in in_app_buyers:
                await create_notification(
                    session,
                    user_id=buyer.id,
                    notification_type="campaign",
                    title=template["notification_title"],
                    body=template["notification_body"],
                    title_key="notificationCampaignTitle",
                    body_key="notificationCampaignBody",
                    variables={"campaignType": job.campaign_type},
                    entity_type="campaign",
                    entity_id=job.id,
                )
            sms_rows = [
                {
                    "recipient": buyer.phone.strip(),
                    "message": campaign_sms(
                        job.campaign_type, job.link_url, buyer.language_preference
                    ),
                    "purpose": "promo-broadcast",
                    "language": buyer.language_preference
                    if buyer.language_preference in {"en", "si", "ta"}
                    else None,
                    "status": "pending",
                    "retry_count": 0,
                    "next_attempt_at": now,
                    "correlation_id": job.id,
                    "request_id": job.id,
                    "entity_type": "campaign",
                    "entity_id": job.id,
                }
                for buyer in pending_buyers
                if buyer.phone and opted_in(buyer.id, "promotional_sms")
            ]
            email_rows = [
                {
                    "template": template["email_template"],
                    "recipient": buyer.email,
                    "data_json": {
                        "name": buyer.contact_name or buyer.business_name or "",
                        "buyerName": buyer.contact_name or buyer.business_name,
                        "businessName": buyer.business_name,
                        "campaignType": job.campaign_type,
                        "bannerUrl": job.banner_url,
                        "portalUrl": job.link_url,
                        "linkUrl": job.link_url,
                        "language": buyer.language_preference,
                    },
                    "status": "pending",
                    "retry_count": 0,
                    "next_attempt_at": now,
                    "correlation_id": job.id,
                    "request_id": job.id,
                    "entity_type": "campaign",
                    "entity_id": job.id,
                }
                for buyer in pending_buyers
                if buyer.email and opted_in(buyer.id, "promotional_email")
            ]
            if sms_rows:
                await session.execute(insert(SmsOutbox), sms_rows)
            if email_rows:
                await session.execute(insert(EmailOutbox), email_rows)
            if job.audience_criteria is not None:
                await session.execute(
                    update(CampaignRecipient)
                    .where(
                        CampaignRecipient.campaign_job_id == job.id,
                        CampaignRecipient.buyer_id.in_([buyer.id for buyer in pending_buyers]),
                    )
                    .values(sent_at=now)
                )
            job.notifications_queued += len(in_app_buyers)
            job.sms_queued += len(sms_rows)
            job.emails_queued += len(email_rows)
            job.processed_count += len(pending_buyers)

        job.last_buyer_id = buyer_ids[-1]
        job.locked_until = now + timedelta(seconds=settings.campaign_job_lease_seconds)
        job.last_error = None
        await session.commit()
        return "processing"


async def _record_campaign_failure(lease: CampaignLease, error: Exception) -> None:
    async with async_session() as session:
        job = (
            await session.execute(
                select(CampaignJob)
                .where(CampaignJob.id == lease.job_id, CampaignJob.lock_token == lease.lock_token)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if job is None:
            return
        job.attempts += 1
        job.last_error = redact_text(str(error))[:2000]
        job.lock_token = None
        job.locked_until = None
        if job.attempts >= settings.campaign_job_max_attempts:
            job.status = "failed"
        else:
            job.status = "queued"
            job.next_attempt_at = _utcnow() + timedelta(
                seconds=min(300, 15 * (2 ** (job.attempts - 1)))
            )
        await session.commit()


async def _release_campaign_claim(lease: CampaignLease) -> None:
    async with async_session() as session:
        job = (
            await session.execute(
                select(CampaignJob)
                .where(CampaignJob.id == lease.job_id, CampaignJob.lock_token == lease.lock_token)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if job is not None:
            job.status = "queued"
            job.lock_token = None
            job.locked_until = None
            job.next_attempt_at = _utcnow()
            await session.commit()


async def campaign_fanout_worker_loop() -> None:
    """Drain campaign jobs in resumable keyset batches."""
    while True:
        lease = await _claim_campaign_job()
        if lease is None:
            await asyncio.sleep(settings.campaign_worker_interval_seconds)
            continue
        try:
            while await _process_campaign_batch(lease) == "processing":
                await asyncio.sleep(0)
        except asyncio.CancelledError:
            await asyncio.shield(_release_campaign_claim(lease))
            raise
        except Exception as exc:  # noqa: BLE001 - durable job records bounded failure
            await _record_campaign_failure(lease, exc)
            log_event(
                action="campaign.fanout.failed",
                status=500,
                level="ERROR",
                message="Promotional campaign fan-out failed",
                job_id=lease.job_id,
                error=exc,
            )


__all__ = [
    "CAMPAIGN_TEMPLATES",
    "campaign_fanout_worker_loop",
    "create_campaign_job",
    "get_campaign_job",
    "serialize_campaign",
]

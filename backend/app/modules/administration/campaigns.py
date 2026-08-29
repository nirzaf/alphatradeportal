"""Durable, resumable promotional campaign fan-out."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

from sqlalchemy import insert, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.modules.administration.campaign_models import CampaignJob, CampaignRecipient
from app.modules.buyers.public import User
from app.modules.notifications.public import EmailOutbox, Notification, SmsOutbox, campaign_sms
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
            status="queued",
            next_attempt_at=_utcnow(),
        )
        .on_conflict_do_nothing(index_elements=[CampaignJob.idempotency_key])
    )
    job = (
        await db.execute(select(CampaignJob).where(CampaignJob.idempotency_key == idempotency_key))
    ).scalar_one()
    return job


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
        existing_ids = set(
            (
                await session.execute(
                    select(CampaignRecipient.buyer_id).where(
                        CampaignRecipient.campaign_job_id == job.id,
                        CampaignRecipient.buyer_id.in_(buyer_ids),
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
            await session.execute(
                insert(CampaignRecipient),
                [{"campaign_job_id": job.id, "buyer_id": buyer.id} for buyer in pending_buyers],
            )
            await session.execute(
                insert(Notification),
                [
                    {
                        "user_id": buyer.id,
                        "type": "campaign",
                        "title": template["notification_title"],
                        "body": template["notification_body"],
                        "title_key": "notificationCampaignTitle",
                        "body_key": "notificationCampaignBody",
                        "variables_json": {"campaignType": job.campaign_type},
                        "entity_type": "campaign",
                        "entity_id": job.id,
                    }
                    for buyer in pending_buyers
                ],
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
                if buyer.phone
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
                if buyer.email
            ]
            if sms_rows:
                await session.execute(insert(SmsOutbox), sms_rows)
            if email_rows:
                await session.execute(insert(EmailOutbox), email_rows)
            job.notifications_queued += len(pending_buyers)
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

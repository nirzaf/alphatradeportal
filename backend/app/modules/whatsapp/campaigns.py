"""Persist an exact reviewed campaign and its consent snapshots atomically."""

import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta
from typing import Annotated
from uuid import NAMESPACE_URL, UUID, uuid5

from fastapi import HTTPException
from pydantic import Field, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.http.action_reason import OptionalActionReason
from app.platform.settings.config import Settings, settings
from app.platform.settings.secrets import encrypt_secret

from .campaign_review import ReviewedRecipient, verify_review
from .control import current as current_config
from .control import order_config
from .models import WhatsAppCampaign, WhatsAppCampaignRecipient, WhatsAppOutbox
from .receipts import finish_outbox
from .schemas import Payload
from .templates import TemplateSelection


class CampaignCommit(Payload):
    operation_id: UUID
    revision_id: UUID
    preview: Annotated[str, StringConstraints(min_length=1, max_length=4096)]
    reason: OptionalActionReason = Field(default_factory=str)


async def lock_campaign_operation(db: AsyncSession, operation_id: UUID) -> None:
    # Serialize commits even before the campaign row exists. Row uniqueness is
    # still enforced by the primary key.
    await db.execute(select(func.pg_advisory_xact_lock(18719, func.hashtext(str(operation_id)))))


def commit_digest(config: Settings, body: CampaignCommit) -> str:
    return hmac.new(
        config.runtime_settings_encryption_key.encode(),
        b"whatsapp-campaign/commit/v1\0" + body.model_dump_json().encode(),
        hashlib.sha256,
    ).hexdigest()


async def existing_campaign(
    db: AsyncSession, config: Settings, actor_id: int, body: CampaignCommit
) -> WhatsAppCampaign | None:
    row = await db.get(WhatsAppCampaign, body.operation_id)
    if row is not None and (
        row.operator_id != actor_id
        or not hmac.compare_digest(row.preview_digest, commit_digest(config, body))
    ):
        raise HTTPException(409, detail="IDEMPOTENCY_KEY_CONFLICT")
    return row


async def persist_campaign(
    db: AsyncSession,
    config: Settings,
    *,
    actor_id: int,
    session_id: str,
    body: CampaignCommit,
    content_hash: str,
    criteria: dict,
    templates: dict[str, TemplateSelection],
    members: list[ReviewedRecipient],
) -> WhatsAppCampaign:
    """Write within the caller's current authorization and audience locks."""
    if not config.whatsapp_marketing_enabled or config.whatsapp_configuration_issue:
        raise HTTPException(409, detail="WA_CAMPAIGN_UNAVAILABLE")
    snapshots = {locale: value.model_dump(mode="json") for locale, value in templates.items()}
    review = verify_review(
        config,
        body.preview,
        actor_id=actor_id,
        session_id=session_id,
        operation_id=body.operation_id,
        revision_id=body.revision_id,
        content_hash=content_hash,
        criteria=criteria,
        templates=snapshots,
        members=members,
    )
    locales = {member.locale for member in members}
    if locales != templates.keys():
        raise HTTPException(409, detail="WA_CAMPAIGN_PREVIEW_STALE")
    primary = next(templates[locale] for locale in ("en", "ta", "si") if locale in locales)
    row = WhatsAppCampaign(
        id=body.operation_id,
        revision_id=str(body.revision_id),
        revision_hash=content_hash,
        template_name=primary.name,
        template_locale=primary.language,
        operator_id=actor_id,
        preview_digest=commit_digest(config, body),
        review_ciphertext=encrypt_secret(
            json.dumps(
                {
                    "review": review.model_dump(mode="json"),
                    "criteria": criteria,
                    "templates": snapshots,
                    "reason": body.reason,
                },
                separators=(",", ":"),
                ensure_ascii=False,
            )
        ),
        status="queued",
    )
    db.add(row)
    await db.flush()
    db.add_all(
        [
            WhatsAppCampaignRecipient(
                campaign_id=row.id,
                buyer_id=member.buyer_id,
                link_id=member.link_id,
                link_version=member.link_version,
                consent_version=member.consent_version,
                locale=member.locale,
                status="queued",
            )
            for member in members
        ]
    )
    return row


async def cancel_campaign(db: AsyncSession, campaign_id: UUID) -> tuple[WhatsAppCampaign, bool]:
    """Cancel the snapshot and jobs whose provider attempt has not started."""
    row = await db.get(WhatsAppCampaign, campaign_id, with_for_update=True)
    if row is None:
        raise HTTPException(404, detail="WA_CAMPAIGN_NOT_FOUND")
    if row.status == "cancelled":
        return row, False
    if row.status != "queued" and row.status != "processing":
        raise HTTPException(409, detail="WA_CAMPAIGN_UNAVAILABLE")
    recipients = (
        await db.scalars(
            select(WhatsAppCampaignRecipient)
            .where(
                WhatsAppCampaignRecipient.campaign_id == row.id,
                WhatsAppCampaignRecipient.status.in_(("queued", "enqueued")),
            )
            .order_by(WhatsAppCampaignRecipient.buyer_id)
            .limit(501)
        )
    ).all()
    if len(recipients) > 500 or row.review_ciphertext is None:
        raise HTTPException(409, detail="WA_CAMPAIGN_UNAVAILABLE")
    for recipient in recipients:
        if recipient.outbox_id is None:
            recipient.status = "cancelled"
            continue
        job = await db.get(
            WhatsAppOutbox, recipient.outbox_id, with_for_update=True, populate_existing=True
        )
        if job is not None and job.status in ("queued", "claimed") and job.send_attempt_id is None:
            await finish_outbox(db, job, "cancelled", "campaign_cancelled")
    row.status = "cancelled"
    row.cancelled_at = datetime.now(UTC)
    return row, True


async def campaign_audience(db, config, eligible_buyers, *, lock: bool):
    """Intersect the promotion audience with live linked buyers and marketing consent."""
    from app.platform.settings.secrets import decrypt_secret

    from .authority import linked_buyer_authority, sender_digest
    from .models import WhatsAppBuyerLink, WhatsAppConsent, WhatsAppConversation
    from .qualification import current_evidence
    from .templates import current_inventory, select_template

    # The shared policy lock also fences changes to encrypted owner controls.
    # Resolve those controls before consulting the deployment's template cache.
    config = await order_config(db, config)
    evidence = current_evidence(config)
    inventory = current_inventory(config)
    if (
        not config.whatsapp_enabled
        or not config.whatsapp_marketing_enabled
        or config.whatsapp_configuration_issue
        or not evidence
        or not evidence.member
        or inventory is None
    ):
        raise HTTPException(409, detail="WA_CAMPAIGN_UNAVAILABLE")
    digests = [
        sender_digest(number.strip(), config=config)
        for number in config.whatsapp_pilot_recipients.get_secret_value().split(",")
        if config.whatsapp_recipient_allowed(number.strip())
    ]
    query = (
        select(WhatsAppBuyerLink, WhatsAppConversation, WhatsAppConsent)
        .join(WhatsAppConversation, WhatsAppConversation.id == WhatsAppBuyerLink.conversation_id)
        .join(
            WhatsAppConsent,
            (WhatsAppConsent.buyer_id == WhatsAppBuyerLink.buyer_id)
            & (WhatsAppConsent.sender_digest == WhatsAppBuyerLink.sender_digest),
        )
        .where(
            WhatsAppBuyerLink.buyer_id.in_(eligible_buyers),
            WhatsAppBuyerLink.revoked_at.is_(None),
            WhatsAppBuyerLink.expires_at > func.clock_timestamp(),
            WhatsAppConversation.phone_number_id == config.whatsapp_phone_number_id,
            WhatsAppConversation.sender_digest == WhatsAppBuyerLink.sender_digest,
            WhatsAppConversation.sender_digest.in_(digests),
            WhatsAppConsent.purpose == "marketing",
            WhatsAppConsent.granted_at.is_not(None),
            WhatsAppConsent.revoked_at.is_(None),
        )
        .order_by(WhatsAppBuyerLink.buyer_id)
        .limit(501)
    )
    if lock:
        query = query.with_for_update(of=WhatsAppConversation)
    rows = (await db.execute(query.execution_options(populate_existing=True))).all()
    if len(rows) > 500:
        raise HTTPException(409, detail="WA_CAMPAIGN_AUDIENCE_TOO_LARGE")
    members = []
    missing_template = 0
    templates = {}
    for link, conversation, consent in rows:
        if conversation.human_mode:
            continue
        try:
            grant = await linked_buyer_authority(
                db,
                conversation,
                decrypt_secret(conversation.sender_ciphertext) or "",
                lock=lock,
                expected_link_id=link.id,
            )
            await grant.require_current(db)
        except HTTPException as error:
            if error.status_code != 404:
                raise
            continue
        try:
            selected = select_template(
                config, inventory, purpose="marketing_promotion", locale=conversation.locale
            )
        except ValueError:
            missing_template += 1
            continue
        members.append(
            ReviewedRecipient(
                buyer_id=link.buyer_id,
                link_id=link.id,
                link_version=link.version,
                consent_version=consent.version,
                locale=conversation.locale,
            )
        )
        templates[conversation.locale] = selected
    return members, templates, missing_template


async def list_campaigns(db: AsyncSession, *, offset: int, limit: int):
    return (
        await db.scalars(
            select(WhatsAppCampaign)
            .order_by(WhatsAppCampaign.created_at.desc(), WhatsAppCampaign.id.desc())
            .offset(offset)
            .limit(limit)
        )
    ).all()


async def campaign_detail(db: AsyncSession, campaign_id: UUID):
    row = await db.get(WhatsAppCampaign, campaign_id)
    if row is None:
        raise HTTPException(404, detail="WA_CAMPAIGN_NOT_FOUND")
    counts = await db.execute(
        select(WhatsAppCampaignRecipient.status, func.count())
        .where(WhatsAppCampaignRecipient.campaign_id == campaign_id)
        .group_by(WhatsAppCampaignRecipient.status)
    )
    return row, {status: count for status, count in counts}


async def _reviewed_delivery(db, campaign, recipient, conversation, sender, inventory):
    from pydantic import ValidationError

    config = current_config(settings)

    from app.platform.settings.secrets import decrypt_secret

    from .authority import consent_enabled, consent_rows, linked_buyer_authority
    from .models import WhatsAppBuyerLink
    from .templates import select_template

    if (
        not config.whatsapp_marketing_enabled
        or _read_promotion is None
        or inventory is None
        or campaign.status == "cancelled"
        or recipient.locale != conversation.locale
        or conversation.human_mode
    ):
        raise HTTPException(409, detail="WA_CAMPAIGN_UNAVAILABLE")
    revision = await _read_promotion(db, campaign.revision_id, lock=False)
    if revision.content_hash != campaign.revision_hash:
        raise HTTPException(409, detail="WA_CAMPAIGN_PREVIEW_STALE")
    link = await db.get(WhatsAppBuyerLink, recipient.link_id, populate_existing=True)
    if link is None or link.version != recipient.link_version:
        raise HTTPException(409, detail="WA_CAMPAIGN_PREVIEW_STALE")
    grant = await linked_buyer_authority(
        db, conversation, sender, lock=True, expected_link_id=recipient.link_id
    )
    consent = (
        await consent_rows(db, recipient.buyer_id, conversation.sender_digest, lock=True)
    ).get("marketing")
    if (
        grant.buyer.id != recipient.buyer_id
        or not consent_enabled(consent)
        or (consent is not None and consent.version != recipient.consent_version)
    ):
        raise HTTPException(409, detail="WA_CAMPAIGN_PREVIEW_STALE")
    try:
        evidence = json.loads(decrypt_secret(campaign.review_ciphertext) or "")
        reviewed = TemplateSelection.model_validate(evidence["templates"][recipient.locale])
        current = select_template(
            config, inventory, purpose="marketing_promotion", locale=conversation.locale
        )
        if reviewed != current:
            raise ValueError
        result = current.render(
            {
                "promotion_caption": revision.captions_json[conversation.locale],
                "promotion_link": revision.destination_url,
            }
        )
    except (ValueError, ValidationError, KeyError, TypeError):
        raise HTTPException(409, detail="WA_TEMPLATE_UNAVAILABLE") from None
    await grant.require_current(db)
    return result, link


_read_promotion = None


def register_campaign_promotion_reader(reader):
    """Bind the canonical promotion reader at the worker composition root."""
    global _read_promotion
    _read_promotion = reader


async def fanout_campaign_batch() -> int:
    from app.platform.auth.policy import policy_lock
    from app.platform.database.database import async_session
    from app.platform.settings.secrets import decrypt_secret

    config = current_config(settings)

    from .models import WhatsAppBuyerLink, WhatsAppConversation
    from .receipts import enqueue_with_history
    from .templates import template_inventory

    if not config.whatsapp_marketing_enabled or config.whatsapp_configuration_issue:
        return 0
    active_campaigns = select(WhatsAppCampaign).where(
        WhatsAppCampaign.status.in_(("queued", "processing")),
        WhatsAppCampaign.review_ciphertext.is_not(None),
    )
    has_queued_recipient = (
        select(WhatsAppCampaignRecipient.buyer_id)
        .where(
            WhatsAppCampaignRecipient.campaign_id == WhatsAppCampaign.id,
            WhatsAppCampaignRecipient.status == "queued",
        )
        .exists()
    )
    has_enqueued_recipient = (
        select(WhatsAppCampaignRecipient.buyer_id)
        .where(
            WhatsAppCampaignRecipient.campaign_id == WhatsAppCampaign.id,
            WhatsAppCampaignRecipient.status == "enqueued",
        )
        .exists()
    )
    async with async_session() as db:
        needs_inventory = await db.scalar(
            select(active_campaigns.where(has_queued_recipient).exists())
        )
    inventory = await template_inventory(config) if needs_inventory else None
    if needs_inventory and (inventory is None or inventory.status != "not_verified"):
        return 0
    async with async_session() as db, db.begin():
        await policy_lock(db)
        campaign = await db.scalar(
            active_campaigns.where(
                has_queued_recipient
                if needs_inventory
                else (~has_queued_recipient & ~has_enqueued_recipient)
            )
            .order_by(WhatsAppCampaign.created_at, WhatsAppCampaign.id)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if campaign is None:
            return 0
        batch = (
            await db.scalars(
                select(WhatsAppCampaignRecipient)
                .where(
                    WhatsAppCampaignRecipient.campaign_id == campaign.id,
                    WhatsAppCampaignRecipient.status == "queued",
                )
                .order_by(WhatsAppCampaignRecipient.buyer_id)
                .limit(25)
            )
        ).all()
        campaign.status = "processing"
        for recipient in batch:
            link = await db.get(WhatsAppBuyerLink, recipient.link_id)
            conversation = (
                await db.get(WhatsAppConversation, link.conversation_id, with_for_update=True)
                if link is not None
                else None
            )
            if conversation is None:
                recipient.status = "cancelled"
                continue
            try:
                _, current_link = await _reviewed_delivery(
                    db,
                    campaign,
                    recipient,
                    conversation,
                    decrypt_secret(conversation.sender_ciphertext) or "",
                    inventory,
                )
            except HTTPException:
                recipient.status = "cancelled"
                continue
            job_id = uuid5(
                NAMESPACE_URL, f"alphatrade-wa:{campaign.id}:{recipient.buyer_id}:{current_link.id}"
            )
            await enqueue_with_history(
                db,
                id=job_id,
                delivery_key=f"campaign:{job_id}",
                conversation_id=conversation.id,
                link_id=current_link.id,
                phone_number_id=conversation.phone_number_id,
                purpose="marketing",
                payload_kind="template",
                expires_at=min(current_link.expires_at, datetime.now(UTC) + timedelta(hours=24)),
            )
            recipient.outbox_id = job_id
            recipient.status = "enqueued"
        if len(batch) < 25:
            pending = await db.scalar(
                select(WhatsAppCampaignRecipient.buyer_id)
                .where(
                    WhatsAppCampaignRecipient.campaign_id == campaign.id,
                    WhatsAppCampaignRecipient.status == "enqueued",
                )
                .limit(1)
            )
            if pending is None and not any(row.status == "enqueued" for row in batch):
                campaign.status = "completed"
        return len(batch)


async def render_campaign_delivery(db, job, conversation, sender, inventory):
    recipient = await db.scalar(
        select(WhatsAppCampaignRecipient).where(
            WhatsAppCampaignRecipient.outbox_id == job.id,
            WhatsAppCampaignRecipient.status == "enqueued",
        )
    )
    if recipient is None or recipient.link_id != job.link_id:
        raise HTTPException(403)
    # Cancellation locks campaign then outbox. The dispatch transaction already
    # owns the outbox row, so read the campaign without a reverse-order lock.
    campaign = await db.get(WhatsAppCampaign, recipient.campaign_id, populate_existing=True)
    if campaign is None:
        raise HTTPException(403)
    payload, _ = await _reviewed_delivery(db, campaign, recipient, conversation, sender, inventory)
    return payload

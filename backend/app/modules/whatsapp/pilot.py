"""Review and delivery of a static approved utility pilot message. No phone input."""

import hashlib
import hmac
from datetime import UTC, datetime, timedelta
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import Field, StringConstraints
from sqlalchemy import func, select

from app.platform.observability.audit import record_event
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .authority import linked_buyer_authority, sender_digest
from .control import current as current_config
from .models import WhatsAppBuyerLink, WhatsAppConsent, WhatsAppConversation, WhatsAppOutbox
from .qualification import current_evidence, evidence_scope
from .receipts import enqueue_with_history
from .schemas import Payload
from .staff_dispatch import ReviewedActor
from .templates import TemplateSelection, select_template


class PilotRequest(Payload):
    operation_id: UUID
    recipient_id: UUID
    review_id: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
    expected_mapping_version: Annotated[int, Field(strict=True, ge=1)]


class PilotOption(Payload):
    recipient_id: UUID
    label: str
    language: str
    template_name: str
    mapping_version: int
    review_id: str
    body: str


class PilotReceipt(Payload):
    reference: UUID
    status: str


class _Bound(Payload):
    request: PilotRequest
    template: TemplateSelection
    actor: ReviewedActor


def _review_id(admin_id, session, link, consent, template):
    config = current_config(settings)
    material = f"{admin_id}:{session}:{link.id}:{link.version}:{consent.version}:{template.model_dump_json()}".encode()
    return hmac.digest(evidence_scope(config), b"wa-pilot-review/v1\0" + material, "sha256").hex()


def _request_digest(admin_id, body):
    config = current_config(settings)
    return (
        evidence_scope(config).hex()[:24]
        + hmac.digest(
            config.runtime_settings_encryption_key.encode(),
            f"wa-pilot-request/v1:{admin_id}:{body.model_dump_json()}".encode(),
            "sha256",
        ).hex()[:40]
    )


def _authorized_targets():
    config = current_config(settings)
    recipients = [
        n.strip()
        for n in config.whatsapp_pilot_recipients.get_secret_value().split(",")
        if config.whatsapp_recipient_allowed(n.strip())
    ]
    return (
        select(WhatsAppBuyerLink, WhatsAppConversation, WhatsAppConsent)
        .join(WhatsAppConversation, WhatsAppConversation.id == WhatsAppBuyerLink.conversation_id)
        .join(
            WhatsAppConsent,
            (WhatsAppConsent.buyer_id == WhatsAppBuyerLink.buyer_id)
            & (WhatsAppConsent.sender_digest == WhatsAppBuyerLink.sender_digest),
        )
        .where(
            WhatsAppConversation.phone_number_id == config.whatsapp_phone_number_id,
            WhatsAppConversation.sender_digest.in_(
                [sender_digest(n, config=config) for n in recipients]
            ),
            WhatsAppConversation.sender_digest == WhatsAppBuyerLink.sender_digest,
            WhatsAppConversation.human_mode.is_(False),
            WhatsAppBuyerLink.revoked_at.is_(None),
            WhatsAppBuyerLink.expires_at > func.clock_timestamp(),
            WhatsAppConsent.purpose == "order_updates",
            WhatsAppConsent.granted_at.is_not(None),
            WhatsAppConsent.revoked_at.is_(None),
        )
    )


def _require_evidence():
    config = current_config(settings)
    evidence = current_evidence(config)
    if not evidence or not evidence.member or config.whatsapp_live_enabled:
        raise HTTPException(409, "WA_PILOT_UNAVAILABLE")


async def pilot_options(db, admin, identity, inventory):
    config = current_config(settings)
    evidence = current_evidence(config)
    if inventory is None or not evidence or not evidence.member:
        return []
    options = []
    for link, conversation, consent in await db.execute(
        _authorized_targets().order_by(WhatsAppBuyerLink.id).limit(25)
    ):
        try:
            sender = decrypt_secret(conversation.sender_ciphertext) or ""
            grant = await linked_buyer_authority(
                db, conversation, sender, lock=False, expected_link_id=link.id
            )
            await grant.require_current(db)
            selection = select_template(
                config, inventory, purpose="pilot_test", locale=conversation.locale
            )
            item = next(
                (
                    i
                    for i in inventory.items
                    if (i.name, i.language, i.body_digest)
                    == (selection.name, selection.language, selection.body_digest)
                ),
                None,
            )
            if item and item.static_text:
                options.append(
                    PilotOption(
                        recipient_id=link.id,
                        label="••••" + sender[-4:],
                        language=selection.language,
                        template_name=selection.name,
                        mapping_version=selection.mapping_version,
                        review_id=_review_id(
                            admin.id, identity["session_id"], link, consent, selection
                        ),
                        body=item.static_text,
                    )
                )
        except (HTTPException, ValueError):
            continue
    return options


async def _target(db, link_id):
    target = (
        await db.execute(
            _authorized_targets()
            .where(WhatsAppBuyerLink.id == link_id)
            .with_for_update(of=WhatsAppConversation)
        )
    ).one_or_none()
    if target is None:
        raise HTTPException(409, "WA_PILOT_UNAVAILABLE")
    link, conversation, consent = target
    grant = await linked_buyer_authority(
        db,
        conversation,
        decrypt_secret(conversation.sender_ciphertext) or "",
        lock=True,
        expected_link_id=link.id,
    )
    # This fresh statement is after the conversation lock wait and must observe
    # a competing unlink, locale or consent change even on the same link.
    target = (
        await db.execute(
            _authorized_targets()
            .where(WhatsAppBuyerLink.id == link.id)
            .execution_options(populate_existing=True)
        )
    ).one_or_none()
    if target is None:
        raise HTTPException(409, "WA_PILOT_UNAVAILABLE")
    return *target, grant


def _selection(inventory, locale):
    config = current_config(settings)
    if inventory is not None:
        try:
            return select_template(config, inventory, purpose="pilot_test", locale=locale)
        except ValueError:
            pass
    raise HTTPException(409, "WA_TEMPLATE_UNAVAILABLE")


async def enqueue_pilot(db, admin, identity, body, inventory):
    _require_evidence()
    key = hashlib.sha256(f"pilot:{admin.id}:{body.operation_id}".encode()).hexdigest()
    digest = _request_digest(admin.id, body)
    previous = await db.scalar(select(WhatsAppOutbox).where(WhatsAppOutbox.delivery_key == key))
    if previous is not None:
        if previous.payload_digest != digest:
            raise HTTPException(409, "WA_OPERATION_CONFLICT")
        return PilotReceipt(reference=previous.id, status=previous.status)
    link, conversation, consent, grant = await _target(db, body.recipient_id)
    selected = _selection(inventory, conversation.locale)
    if body.expected_mapping_version != selected.mapping_version or not hmac.compare_digest(
        body.review_id, _review_id(admin.id, identity["session_id"], link, consent, selected)
    ):
        raise HTTPException(409, "WA_PILOT_REVIEW_STALE")
    bound = _Bound(request=body, template=selected, actor=ReviewedActor.capture(admin, identity))
    await bound.actor.require_current(db, "business.settings.manage")
    await grant.require_current(db)
    _require_evidence()
    reference = uuid4()
    await enqueue_with_history(
        db,
        id=reference,
        delivery_key=key,
        conversation_id=conversation.id,
        link_id=link.id,
        phone_number_id=conversation.phone_number_id,
        purpose="pilot_test",
        payload_kind="template",
        payload_digest=digest,
        payload_ciphertext=encrypt_secret(bound.model_dump_json()),
        expires_at=min(link.expires_at, datetime.now(UTC) + timedelta(minutes=5)),
    )
    row = (await db.scalars(select(WhatsAppOutbox).where(WhatsAppOutbox.delivery_key == key))).one()
    if row.payload_digest != digest:
        raise HTTPException(409, "WA_OPERATION_CONFLICT")
    if row.id == reference:
        await record_event(
            db,
            event_type="whatsapp_pilot_queued",
            actor_id=admin.id,
            target_type="whatsapp_outbox",
            target_id=str(row.id),
            new={"purpose": "pilot_test"},
        )
    return PilotReceipt(reference=row.id, status=row.status)


async def render_pilot(db, row, inventory):
    _require_evidence()
    bound = _Bound.model_validate_json(decrypt_secret(row.payload_ciphertext) or "")
    if row.link_id != bound.request.recipient_id or row.payload_digest != _request_digest(
        bound.actor.actor, bound.request
    ):
        raise HTTPException(403)
    link, conversation, consent, grant = await _target(db, row.link_id)
    selected = _selection(inventory, conversation.locale)
    if (
        conversation.id != row.conversation_id
        or selected != bound.template
        or not hmac.compare_digest(
            bound.request.review_id,
            _review_id(bound.actor.actor, bound.actor.session_id, link, consent, selected),
        )
    ):
        raise HTTPException(409, "WA_PILOT_REVIEW_STALE")
    await bound.actor.require_current(db, "business.settings.manage")
    await grant.require_current(db)
    _require_evidence()
    return selected.render({})

"""Order transaction retains an event, never calls Meta. Dispatch owns delivery."""

from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode
from uuid import uuid4

from fastapi import HTTPException
from pydantic import PositiveInt, ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.public import Order, OrderStatusHistory
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .control import current as current_config
from .control import order_config
from .control import order_delivery_key as _delivery_key
from .messages import portal_origin, tracking_text
from .models import WhatsAppBuyerLink, WhatsAppConsent, WhatsAppConversation
from .receipts import enqueue_with_history
from .schemas import Payload, TextMessage
from .templates import (
    Locale,
    TemplateMapping,
    TemplateSelection,
    configured_mappings,
    select_template,
)


class OrderReadBusy(Exception):
    """The owned order exists but its state cannot yet be reviewed."""


class OrderEvent(Payload):
    history: PositiveInt
    consent_version: PositiveInt
    link_version: PositiveInt
    locale: Locale
    mapping_version: PositiveInt | None = None
    mapping: TemplateMapping | None = None
    approved: TemplateSelection | None = None


async def enqueue_order_update(db: AsyncSession, *, order: Order, history: OrderStatusHistory):
    config = await order_config(db, settings)
    if config.whatsapp_configuration_issue is not None:
        return
    await db.flush()
    now = datetime.now(UTC)
    target = (
        await db.execute(
            select(WhatsAppBuyerLink, WhatsAppConversation, WhatsAppConsent)
            .join(
                WhatsAppConversation, WhatsAppConversation.id == WhatsAppBuyerLink.conversation_id
            )
            .join(
                WhatsAppConsent,
                (WhatsAppConsent.buyer_id == WhatsAppBuyerLink.buyer_id)
                & (WhatsAppConsent.sender_digest == WhatsAppBuyerLink.sender_digest),
            )
            .where(
                WhatsAppBuyerLink.buyer_id == order.buyer_id,
                WhatsAppBuyerLink.revoked_at.is_(None),
                WhatsAppBuyerLink.expires_at > now,
                WhatsAppConversation.phone_number_id == config.whatsapp_phone_number_id,
                WhatsAppConsent.purpose == "order_updates",
                WhatsAppConsent.revoked_at.is_(None),
                WhatsAppConsent.granted_at <= history.created_at,
            )
        )
    ).one_or_none()
    if target is None:
        return
    link, conversation, consent = target
    expires = min(history.created_at + timedelta(hours=24), link.expires_at)
    if (
        expires <= now
        or order.status != history.to_status
        or history.order_id != order.id
        or conversation.locale not in ("en", "ta", "si")
        or not config.whatsapp_recipient_allowed(
            decrypt_secret(conversation.sender_ciphertext) or ""
        )
    ):
        return
    # A cold process retains only the transaction-owned event; no template job
    # is authorized until the worker binds complete current approval evidence.
    kind = "order_event"
    mapping = None
    version = None
    if (
        not conversation.last_inbound_at
        or conversation.last_inbound_at + timedelta(hours=24) <= now
    ):
        kind = "order_preflight"
        try:
            mappings = configured_mappings(config)
            mapping = next(
                mapping
                for purpose, locales in mappings.purposes.items()
                if purpose == order.status
                for locale, mapping in locales.items()
                if locale == conversation.locale
            )
            version = mappings.version
        except (StopIteration, ValueError):
            pass  # Durable terminal unavailable receipt, no free-form fallback.
    reference = OrderEvent(
        history=history.id,
        consent_version=consent.version,
        link_version=link.version,
        locale=conversation.locale,
        mapping=mapping,
        mapping_version=version,
    )
    await enqueue_with_history(
        db,
        id=uuid4(),
        delivery_key=_delivery_key(history.id, link.id),
        phone_number_id=conversation.phone_number_id,
        conversation_id=conversation.id,
        link_id=link.id,
        purpose="order_updates",
        payload_kind=kind,
        payload_ciphertext=encrypt_secret(reference.model_dump_json()),
        expires_at=expires,
    )


async def render_order_update(db, row, conversation, grant, *, inventory=None):
    config = current_config(settings)
    try:
        ref = OrderEvent.model_validate_json(decrypt_secret(row.payload_ciphertext) or "")
    except ValidationError:
        return None  # Includes 078 history-only references, never infer fresh consent.
    if (
        row.delivery_key != _delivery_key(ref.history, row.link_id)
        or ref.locale != conversation.locale
    ):
        return None
    owned = (
        select(Order, OrderStatusHistory)
        .join(OrderStatusHistory, OrderStatusHistory.order_id == Order.id)
        .where(OrderStatusHistory.id == ref.history, Order.buyer_id == grant.buyer.id)
    )
    current = (
        await db.execute(owned.with_for_update(read=True, of=Order, skip_locked=True))
    ).one_or_none()
    if current is None:
        # Avoid waiting in reverse lock order. A concurrent sales/returns
        # read can also hold FOR UPDATE while the order is still eligible.
        if await db.scalar(select(owned.exists())):
            raise OrderReadBusy
        return None
    order, history = current
    now = datetime.now(UTC)
    if (
        order.status != history.to_status
        or history.created_at > now
        or history.created_at + timedelta(hours=24) <= now
        or not await db.scalar(
            select(WhatsAppConsent.version)
            .join(
                WhatsAppBuyerLink,
                (WhatsAppBuyerLink.buyer_id == WhatsAppConsent.buyer_id)
                & (WhatsAppBuyerLink.sender_digest == WhatsAppConsent.sender_digest),
            )
            .where(
                WhatsAppBuyerLink.id == row.link_id,
                WhatsAppBuyerLink.version == ref.link_version,
                WhatsAppConsent.buyer_id == grant.buyer.id,
                WhatsAppConsent.purpose == "order_updates",
                WhatsAppConsent.granted_at <= history.created_at,
                WhatsAppConsent.revoked_at.is_(None),
                WhatsAppConsent.version == ref.consent_version,
            )
        )
    ):
        return None
    portal = portal_origin(config)
    url = (
        f"{portal}/?"
        + urlencode({"view": "buyer", "buyerSection": "orders", "buyerOrder": order.order_number})
        if portal
        else ""
    )
    if row.payload_kind == "order_event":
        if ref.mapping is not None or ref.approved is not None:
            return None
        return TextMessage(
            body=tracking_text(
                ref.locale,
                [(order.order_number, order.status, history.created_at.strftime("%d %b %Y"))],
                url,
            )
        )
    if inventory is None or not ref.mapping:
        raise HTTPException(409, detail="WA_TEMPLATE_UNAVAILABLE")
    try:
        approved = select_template(config, inventory, purpose=history.to_status, locale=ref.locale)
        if (
            approved.category != "UTILITY"
            or approved.mapping_version != ref.mapping_version
            or TemplateMapping.model_validate(
                approved.model_dump(exclude={"mapping_version", "body_digest"})
            )
            != ref.mapping
        ):
            raise ValueError
        if row.payload_kind == "order_preflight" and ref.approved is None:
            # Commit the exact approved template before it becomes sendable. A
            # separate claim re-reads authority, inventory, order and consent.
            row.payload_kind = "order_template"
            row.payload_ciphertext = encrypt_secret(
                ref.model_copy(update={"approved": approved}).model_dump_json()
            )
            return None
        if (
            row.payload_kind != "order_template"
            or ref.approved != approved
            or ("portal_link" in approved.variables and not url)
        ):
            raise ValueError
        return approved.render(
            {
                "portal_link": url,
                "order_reference": order.order_number,
                "order_status": history.to_status,
            }
        )
    except ValueError:
        raise HTTPException(409, detail="WA_TEMPLATE_UNAVAILABLE") from None

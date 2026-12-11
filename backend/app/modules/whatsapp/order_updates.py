"""Transaction-owned, opted-in WhatsApp order updates within a service window."""

import hashlib
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.public import Order, OrderStatusHistory
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .messages import tracking_text
from .models import WhatsAppBuyerLink, WhatsAppConsent, WhatsAppConversation, WhatsAppOutbox
from .schemas import TextMessage


async def enqueue_order_update(db: AsyncSession, *, order: Order, history: OrderStatusHistory):
    if settings.whatsapp_configuration_issue is not None:
        return
    result = await db.execute(
        select(WhatsAppBuyerLink, WhatsAppConversation)
        .join(WhatsAppConversation, WhatsAppConversation.id == WhatsAppBuyerLink.conversation_id)
        .join(
            WhatsAppConsent,
            (WhatsAppConsent.buyer_id == WhatsAppBuyerLink.buyer_id)
            & (WhatsAppConsent.sender_digest == WhatsAppBuyerLink.sender_digest),
        )
        .where(
            WhatsAppBuyerLink.buyer_id == order.buyer_id,
            WhatsAppBuyerLink.revoked_at.is_(None),
            WhatsAppBuyerLink.expires_at > func.clock_timestamp(),
            WhatsAppConversation.phone_number_id == settings.whatsapp_phone_number_id,
            WhatsAppConversation.last_inbound_at.is_not(None),
            WhatsAppConsent.purpose == "order_updates",
            WhatsAppConsent.revoked_at.is_(None),
            WhatsAppConsent.granted_at.is_not(None),
        )
    )
    target = result.one_or_none()
    if target is None:
        return
    link, conversation = target
    last_inbound = conversation.last_inbound_at
    if last_inbound is None:
        return
    now = datetime.now(UTC)
    expires = min(last_inbound + timedelta(hours=24), link.expires_at)
    if expires <= now or not settings.whatsapp_recipient_allowed(
        decrypt_secret(conversation.sender_ciphertext) or ""
    ):
        return
    await db.flush()
    key = hashlib.sha256(f"order-update:{history.id}:{link.id}".encode()).hexdigest()
    await db.execute(
        insert(WhatsAppOutbox)
        .values(
            id=uuid4(),
            delivery_key=key,
            phone_number_id=conversation.phone_number_id,
            conversation_id=conversation.id,
            link_id=link.id,
            purpose="order_updates",
            payload_kind="order_event",
            payload_ciphertext=encrypt_secret(str(history.id)),
            expires_at=expires,
        )
        .on_conflict_do_nothing(index_elements=[WhatsAppOutbox.delivery_key])
    )


async def render_order_update(db, row, conversation, grant):
    consent = await db.scalar(
        select(WhatsAppConsent).where(
            WhatsAppConsent.buyer_id == grant.buyer.id,
            WhatsAppConsent.sender_digest == conversation.sender_digest,
            WhatsAppConsent.purpose == "order_updates",
            WhatsAppConsent.revoked_at.is_(None),
            WhatsAppConsent.granted_at.is_not(None),
        )
    )
    reference = decrypt_secret(row.payload_ciphertext)
    if consent is None or reference is None or not reference.isascii() or not reference.isdecimal():
        return None
    event = await db.execute(
        select(Order, OrderStatusHistory)
        .join(OrderStatusHistory, OrderStatusHistory.order_id == Order.id)
        .where(OrderStatusHistory.id == int(reference), Order.buyer_id == grant.buyer.id)
    )
    current = event.one_or_none()
    if current is None:
        return None
    order, history = current
    if order.status != history.to_status or consent.granted_at > history.created_at:
        return None
    portal = settings.buyer_portal_url.rstrip("/")
    url = f"{portal}/?view=buyer&buyerSection=orders&buyerOrder={order.order_number}"
    rows = [(order.order_number, order.status, history.created_at.strftime("%d %b %Y"))]
    return TextMessage(body=tracking_text(conversation.locale, rows, url))

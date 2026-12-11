"""Persist verified channel history and reconcile provider receipts."""

import asyncio
import hashlib
import json
import re
import secrets
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.catalog.public import Product
from app.modules.orders.public import read_channel_order_tracking
from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .authority import linked_buyer_authority, sender_digest
from .checkout import confirm_checkout, prepare_checkout
from .conversation import catalog_reply
from .dispatch import dispatch_service_replies
from .messages import tracking_text
from .models import (
    WhatsAppAction,
    WhatsAppBuyerLink,
    WhatsAppConsent,
    WhatsAppConversation,
    WhatsAppInboundEvent,
    WhatsAppLinkChallenge,
    WhatsAppMessage,
    WhatsAppOutbox,
)
from .schemas import ButtonsMessage, ListMessage, ReplyButton, TextMessage

_BATCH = 25
_STATUS = {"sent": "accepted", "delivered": "delivered", "read": "read", "failed": "failed"}
_UPGRADES = {
    "accepted": {"unknown", "sending"},
    "delivered": {"unknown", "sending", "accepted"},
    "read": {"unknown", "sending", "accepted", "delivered"},
    "failed": {"unknown", "sending", "accepted"},
}


async def _queue_link_challenge(
    db: AsyncSession, event: WhatsAppInboundEvent, conversation: WhatsAppConversation
) -> None:
    now = datetime.now(UTC)
    portal = settings.buyer_portal_url
    origin = urlsplit(portal)
    if (
        origin.scheme != "https"
        or origin.netloc != settings.base_domain
        or origin.path not in ("", "/")
        or origin.query
        or origin.fragment
        or conversation.human_mode
        or event.provider_at <= now - timedelta(hours=24)
    ):
        return
    await db.execute(
        update(WhatsAppLinkChallenge)
        .where(
            WhatsAppLinkChallenge.conversation_id == conversation.id,
            WhatsAppLinkChallenge.consumed_at.is_(None),
        )
        .values(consumed_at=now)
    )
    secret = secrets.token_urlsafe(32)
    expires = now + timedelta(minutes=10)
    db.add(
        WhatsAppLinkChallenge(
            challenge_hash=hashlib.sha256(secret.encode()).hexdigest(),
            conversation_id=conversation.id,
            issued_at=now,
            expires_at=expires,
        )
    )
    template = {
        "en": "Open this link in the AlphaTrade Buyer portal to confirm your WhatsApp connection.",
        "ta": "உங்கள் WhatsApp இணைப்பை உறுதிப்படுத்த AlphaTrade வாங்குபவர் தளத்தில் இந்த இணைப்பைத் திறக்கவும்.",
        "si": "ඔබේ WhatsApp සම්බන්ධතාව තහවුරු කිරීමට AlphaTrade ගැනුම්කරු ද්වාරයේ මෙම සබැඳිය විවෘත කරන්න.",
    }.get(
        conversation.locale, "Open the AlphaTrade Buyer portal to confirm your WhatsApp connection."
    )
    payload = TextMessage(body=f"{template}\n{portal}/#whatsapp-link={secret}")
    db.add(
        WhatsAppOutbox(
            id=uuid4(),
            delivery_key=hashlib.sha256(f"link:{event.id}".encode()).hexdigest(),
            phone_number_id=event.phone_number_id,
            conversation_id=conversation.id,
            purpose="service",
            payload_kind="text",
            payload_ciphertext=encrypt_secret(payload.model_dump_json()),
            expires_at=expires,
        )
    )


async def _store_message(
    db: AsyncSession, event: WhatsAppInboundEvent, payload: dict[str, str]
) -> None:
    await policy_lock(db)
    sender = payload["sender"]
    digest = sender_digest(sender, config=settings)
    await db.execute(
        insert(WhatsAppConversation)
        .values(
            id=uuid4(),
            phone_number_id=event.phone_number_id,
            sender_digest=digest,
            sender_ciphertext=encrypt_secret(sender),
        )
        .on_conflict_do_nothing(constraint="uq_wa_conversation_sender")
    )
    conversation = (
        await db.scalars(
            select(WhatsAppConversation)
            .where(
                WhatsAppConversation.phone_number_id == event.phone_number_id,
                WhatsAppConversation.sender_digest == digest,
            )
            .with_for_update()
        )
    ).one()
    event.conversation_id = conversation.id
    current = (
        conversation.last_inbound_at is None or event.provider_at >= conversation.last_inbound_at
    )
    if current:
        conversation.last_inbound_at = event.provider_at
        conversation.last_activity_at = max(conversation.last_activity_at, event.provider_at)
    # Only human-readable text is history. Action capabilities and Flow payloads
    # stay out of staff message history.
    content = payload.get("value") if payload["type"] == "text" else None
    opt_out = bool(content and content.strip().casefold() in {"stop", "நிறுத்து", "නවත්වන්න"})
    db.add(
        WhatsAppMessage(
            id=uuid4(),
            conversation_id=conversation.id,
            event_id=event.id,
            phone_number_id=event.phone_number_id,
            direction="inbound",
            message_type=payload["type"],
            provider_message_id=payload["id"],
            content_ciphertext=encrypt_secret(content) if content else None,
            status="received",
            created_at=event.provider_at,
        )
    )
    if opt_out:
        await _withdraw_optional_messages(db, conversation, event.provider_at)
    elif (
        current
        and content
        and content.strip().casefold() in {"link account", "கணக்கை இணை", "ගිණුම සම්බන්ධ කරන්න"}
    ):
        await _queue_link_challenge(db, event, conversation)
    elif current and not conversation.human_mode:
        await _apply_commerce_command(db, event, conversation, payload)


async def _withdraw_optional_messages(
    db: AsyncSession, conversation: WhatsAppConversation, occurred_at: datetime
) -> None:
    link = await db.scalar(
        select(WhatsAppBuyerLink)
        .where(
            WhatsAppBuyerLink.conversation_id == conversation.id,
            WhatsAppBuyerLink.revoked_at.is_(None),
        )
        .with_for_update()
    )
    if link is None:
        return
    latest_version = await db.scalar(
        select(func.max(WhatsAppConsent.version)).where(
            WhatsAppConsent.buyer_id == link.buyer_id,
            WhatsAppConsent.sender_digest == link.sender_digest,
        )
    )
    # A delayed STOP cannot override consent explicitly granted after it.
    withdrawn = await db.scalars(
        update(WhatsAppConsent)
        .where(
            WhatsAppConsent.buyer_id == link.buyer_id,
            WhatsAppConsent.sender_digest == link.sender_digest,
            WhatsAppConsent.granted_at <= occurred_at,
            WhatsAppConsent.revoked_at.is_(None),
        )
        .values(
            revoked_at=datetime.now(UTC),
            version=(latest_version or 0) + 1,
            source="whatsapp_stop",
        )
        .returning(WhatsAppConsent.purpose)
    )
    purposes = withdrawn.all()
    if purposes:
        await db.execute(
            update(WhatsAppOutbox)
            .where(
                WhatsAppOutbox.link_id == link.id,
                WhatsAppOutbox.purpose.in_(purposes),
                WhatsAppOutbox.status.in_(("queued", "claimed")),
            )
            .values(status="cancelled", payload_ciphertext=None)
        )


async def _apply_commerce_command(
    db: AsyncSession,
    event: WhatsAppInboundEvent,
    conversation: WhatsAppConversation,
    inbound: dict[str, str],
) -> None:
    now = datetime.now(UTC)
    if event.provider_at <= now - timedelta(hours=24):
        return
    value = inbound.get("value", "")
    try:
        catalog = await catalog_reply(db, conversation, inbound)
    except HTTPException:
        return
    if catalog is not None:
        message, expiry = catalog
        await _queue_linked_reply(db, event, conversation, message, expiry)
        return
    if inbound["type"] == "text":
        command = value.strip().casefold()
        reference = re.fullmatch(r"(?:track|கண்காணி|ලුහුබඳින්න) (at-[a-f0-9]{10})", command)
        if reference or command in {"my orders", "எனது ஆர்டர்கள்", "මගේ ඇණවුම්"}:
            await _queue_order_tracking(
                db,
                event,
                conversation,
                inbound["sender"],
                reference[1].upper() if reference else None,
            )
            return
    if inbound["type"] == "text" and value.strip().casefold() in {
        "checkout",
        "ஆர்டர் மதிப்பாய்வு",
        "ඇණවුම සමාලෝචනය",
    }:
        try:
            async with db.begin_nested():
                intent, quote = await prepare_checkout(db, conversation, inbound["sender"])
                grant = await linked_buyer_authority(
                    db, conversation, inbound["sender"], lock=False
                )
                names = dict(
                    (
                        await db.execute(
                            select(Product.id, Product.name).where(
                                Product.id.in_([int(line.product_id) for line in quote.items])
                            )
                        )
                    ).all()
                )
        except HTTPException:
            return
        buyer = grant.buyer
        address = ", ".join(
            part.strip()
            for part in (buyer.street_address, buyer.city, buyer.district, buyer.province)
            if part and part.strip()
        )
        currency = f"LKR {quote.total:.2f}"
        review, address_label, label = {
            "en": (
                f"Order total: {currency}. Submit for approval?",
                "Delivery and billing address",
                "Submit order",
            ),
            "ta": (
                f"ஆர்டர் மொத்தம்: {currency}. ஒப்புதலுக்குச் சமர்ப்பிக்கவா?",
                "விநியோக மற்றும் பில்லிங் முகவரி",
                "சமர்ப்பிக்கவும்",
            ),
            "si": (f"ඇණවුම් එකතුව: {currency}. අනුමැතියට යවන්නද?", "බෙදාහැරීමේ සහ බිල්පත් ලිපිනය", "ඇණවුම යවන්න"),
        }[conversation.locale]
        lines = [
            f"{names[int(line.product_id)]} · {line.quantity} × {line.custom_unit_label or line.price_unit} · LKR {line.line_total:.2f}"
            for line in quote.items
            if int(line.product_id) in names
        ]
        body = "\n".join([*lines, f"{address_label}: {address}", review])
        if len(lines) != len(quote.items) or len(body) > 1024:
            fallback = {
                "en": "Open your Buyer portal to review and submit this cart.",
                "ta": "இந்தக் கூடையை மதிப்பாய்வு செய்து சமர்ப்பிக்க வாங்குபவர் தளத்தைத் திறக்கவும்.",
                "si": "මෙම කාට් එක සමාලෝචනය කර යැවීමට ගැනුම්කරු ද්වාරය විවෘත කරන්න.",
            }[conversation.locale]
            await _queue_linked_reply(
                db, event, conversation, TextMessage(body=fallback), intent.expires_at
            )
            return
        token = secrets.token_urlsafe(32)
        await db.execute(
            update(WhatsAppAction)
            .where(
                WhatsAppAction.conversation_id == conversation.id,
                WhatsAppAction.purpose == "confirm_checkout",
                WhatsAppAction.consumed_at.is_(None),
            )
            .values(consumed_at=now)
        )
        conversation.version += 1
        db.add(
            WhatsAppAction(
                action_hash=hashlib.sha256(token.encode()).hexdigest(),
                conversation_id=conversation.id,
                conversation_version=conversation.version,
                purpose="confirm_checkout",
                target_id=str(intent.id),
                expires_at=intent.expires_at,
            )
        )
        message = ButtonsMessage(body=body, buttons=(ReplyButton(id=token, title=label),))
        await _queue_linked_reply(db, event, conversation, message, intent.expires_at)
    elif inbound["type"] == "action":
        action = await db.get(
            WhatsAppAction, hashlib.sha256(value.encode()).hexdigest(), with_for_update=True
        )
        if (
            action is None
            or action.conversation_id != conversation.id
            or action.purpose != "confirm_checkout"
            or action.consumed_at is not None
            or action.expires_at <= now
            or action.conversation_version != conversation.version
            or action.target_id is None
        ):
            return
        try:
            async with db.begin_nested():
                order = await confirm_checkout(
                    db, conversation, inbound["sender"], UUID(action.target_id)
                )
        except HTTPException as error:
            if error.status_code not in (409, 422, 503):
                return
            action.consumed_at = datetime.now(UTC)
            conversation.version += 1
            review_again = {
                "en": "We couldn't submit that reviewed order. Your cart is kept. Open your Buyer portal or send Checkout to review it again.",
                "ta": "மதிப்பாய்வு செய்த ஆர்டரைச் சமர்ப்பிக்க முடியவில்லை. கூடை தக்கவைக்கப்பட்டுள்ளது. வாங்குபவர் தளத்தைத் திறக்கவும் அல்லது ஆர்டர் மதிப்பாய்வு என்று அனுப்பவும்.",
                "si": "සමාලෝචිත ඇණවුම යැවීමට නොහැකි විය. කාට් එක සුරැකී ඇත. ගැනුම්කරු ද්වාරය විවෘත කරන්න හෝ ඇණවුම සමාලෝචනය යවන්න.",
            }[conversation.locale]
            await _queue_linked_reply(
                db, event, conversation, TextMessage(body=review_again), now + timedelta(minutes=5)
            )
            return
        action.consumed_at = datetime.now(UTC)
        conversation.version += 1
        receipt = {
            "en": f"Order {order.order_number} was submitted for approval.",
            "ta": f"ஆர்டர் {order.order_number} ஒப்புதலுக்குச் சமர்ப்பிக்கப்பட்டது.",
            "si": f"{order.order_number} ඇණවුම අනුමැතිය සඳහා යවා ඇත.",
        }[conversation.locale]
        receipt += f"\nLKR {order.total_amount:.2f}"
        await _queue_linked_reply(
            db, event, conversation, TextMessage(body=receipt), now + timedelta(minutes=5)
        )


async def _queue_order_tracking(
    db: AsyncSession,
    event: WhatsAppInboundEvent,
    conversation: WhatsAppConversation,
    sender: str,
    order_number: str | None,
) -> None:
    portal = urlsplit(settings.buyer_portal_url)
    if (
        portal.scheme != "https"
        or portal.netloc != settings.base_domain
        or portal.path not in ("", "/")
        or portal.query
        or portal.fragment
    ):
        return
    try:
        authority = await linked_buyer_authority(db, conversation, sender, lock=True)
    except HTTPException:
        return
    try:
        orders = await read_channel_order_tracking(db, authority, order_number)
    except HTTPException as error:
        if error.status_code != 404 or error.detail != "Order not found":
            return
        orders = []
    portal_url = settings.buyer_portal_url.rstrip("/") + "/?view=buyer&buyerSection=orders"
    if order_number and orders:
        portal_url += "&buyerOrder=" + order_number
    message = TextMessage(body=tracking_text(conversation.locale, orders, portal_url))
    await _queue_linked_reply(
        db, event, conversation, message, datetime.now(UTC) + timedelta(minutes=5)
    )


async def _queue_linked_reply(
    db: AsyncSession,
    event: WhatsAppInboundEvent,
    conversation: WhatsAppConversation,
    message: ButtonsMessage | ListMessage | TextMessage,
    expires: datetime,
) -> None:
    authority = await linked_buyer_authority(
        db, conversation, decrypt_secret(conversation.sender_ciphertext) or "", lock=True
    )
    link = await db.scalar(
        select(WhatsAppBuyerLink).where(
            WhatsAppBuyerLink.conversation_id == conversation.id,
            WhatsAppBuyerLink.buyer_id == authority.buyer.id,
            WhatsAppBuyerLink.revoked_at.is_(None),
        )
    )
    if link is None:
        return
    db.add(
        WhatsAppOutbox(
            id=uuid4(),
            delivery_key=hashlib.sha256(f"reply:{event.id}".encode()).hexdigest(),
            phone_number_id=event.phone_number_id,
            conversation_id=conversation.id,
            link_id=link.id,
            purpose="service",
            payload_kind=message.kind,
            payload_ciphertext=encrypt_secret(message.model_dump_json()),
            expires_at=min(expires, link.expires_at),
        )
    )


async def _apply_status(
    db: AsyncSession, event: WhatsAppInboundEvent, payload: dict[str, str]
) -> bool:
    destination = _STATUS.get(payload["type"])
    if destination is None:
        return False
    receipt = (
        await db.scalars(
            select(WhatsAppOutbox)
            .join(WhatsAppConversation, WhatsAppConversation.id == WhatsAppOutbox.conversation_id)
            .where(
                WhatsAppOutbox.phone_number_id == event.phone_number_id,
                WhatsAppOutbox.provider_message_id == payload["id"],
                WhatsAppConversation.sender_digest
                == sender_digest(payload["sender"], config=settings),
            )
            .with_for_update(of=WhatsAppOutbox)
        )
    ).one_or_none()
    if receipt is None:
        return False
    event.conversation_id = receipt.conversation_id
    if receipt.status in _UPGRADES[destination]:
        receipt.status = destination
        if destination == "failed":
            receipt.error_code = "provider_delivery_failed"
        await db.execute(
            update(WhatsAppMessage)
            .where(WhatsAppMessage.outbox_id == receipt.id)
            .values(status=destination, error_code=receipt.error_code)
        )
    return True


async def _apply_one(event_id: UUID, lease: UUID) -> None:
    async with async_session() as db, db.begin():
        event = (
            await db.scalars(
                select(WhatsAppInboundEvent)
                .where(
                    WhatsAppInboundEvent.id == event_id,
                    WhatsAppInboundEvent.lease_token == lease,
                    WhatsAppInboundEvent.lease_expires_at > func.clock_timestamp(),
                    WhatsAppInboundEvent.processed_at.is_(None),
                )
                .with_for_update()
            )
        ).one_or_none()
        if event is None:
            return
        plaintext = decrypt_secret(event.payload_ciphertext)
        payload = json.loads(plaintext) if plaintext else {}
        if not settings.whatsapp_recipient_allowed(payload.get("sender", "")):
            outcome = "discarded"
        elif event.event_type == "message":
            await _store_message(db, event, payload)
            outcome = "recorded"
        else:
            outcome = "reconciled" if await _apply_status(db, event, payload) else "unmatched"
        event.processed_at = datetime.now(UTC)
        event.payload_ciphertext = None
        event.outcome = outcome
        event.lease_token = None
        event.lease_expires_at = None


async def process_whatsapp_batch() -> int:
    if settings.whatsapp_configuration_issue is not None:
        return 0
    now = datetime.now(UTC)
    lease = uuid4()
    async with async_session() as db, db.begin():
        rows = (
            await db.scalars(
                select(WhatsAppInboundEvent)
                .where(
                    WhatsAppInboundEvent.phone_number_id == settings.whatsapp_phone_number_id,
                    WhatsAppInboundEvent.processed_at.is_(None),
                    or_(
                        WhatsAppInboundEvent.lease_expires_at.is_(None),
                        WhatsAppInboundEvent.lease_expires_at <= now,
                    ),
                )
                .order_by(WhatsAppInboundEvent.provider_at, WhatsAppInboundEvent.id)
                .limit(_BATCH)
                .with_for_update(skip_locked=True)
            )
        ).all()
        event_ids = []
        for row in rows:
            if row.attempts >= 5 or row.received_at < now - timedelta(days=7):
                row.processed_at = now
                row.payload_ciphertext = None
                row.outcome = "expired"
                row.lease_token = None
                row.lease_expires_at = None
                continue
            row.lease_token = lease
            row.lease_expires_at = now + timedelta(seconds=120)
            row.attempts += 1
            event_ids.append(row.id)
    for event_id in event_ids:
        await _apply_one(event_id, lease)
    return len(event_ids)


async def _retire_expired_rows() -> None:
    now = datetime.now(UTC)
    async with async_session() as db, db.begin():
        abandoned_sends = (
            select(WhatsAppOutbox.id)
            .where(
                WhatsAppOutbox.status == "sending",
                WhatsAppOutbox.lease_expires_at <= now,
            )
            .order_by(WhatsAppOutbox.lease_expires_at, WhatsAppOutbox.id)
            .limit(_BATCH)
            .with_for_update(skip_locked=True)
        )
        await db.execute(
            update(WhatsAppOutbox)
            .where(WhatsAppOutbox.id.in_(abandoned_sends))
            .values(
                status="unknown",
                error_code="dispatch_unconfirmed",
                payload_ciphertext=None,
                lease_token=None,
                lease_expires_at=None,
            )
        )
        expired_messages = (
            select(WhatsAppMessage.id)
            .where(
                WhatsAppMessage.content_ciphertext.is_not(None),
                WhatsAppMessage.created_at < now - timedelta(days=30),
            )
            .order_by(WhatsAppMessage.created_at)
            .limit(_BATCH)
            .with_for_update(skip_locked=True)
        )
        await db.execute(
            update(WhatsAppMessage)
            .where(WhatsAppMessage.id.in_(expired_messages))
            .values(content_ciphertext=None)
        )
        expired_events = (
            await db.scalars(
                select(WhatsAppInboundEvent.id)
                .where(WhatsAppInboundEvent.received_at < now - timedelta(days=30))
                .order_by(WhatsAppInboundEvent.received_at)
                .limit(_BATCH)
                .with_for_update(skip_locked=True)
            )
        ).all()
        if expired_events:
            # Keep display history while retiring old deduplication keys.
            await db.execute(
                update(WhatsAppMessage)
                .where(WhatsAppMessage.event_id.in_(expired_events))
                .values(event_id=None)
            )
            await db.execute(
                delete(WhatsAppInboundEvent).where(WhatsAppInboundEvent.id.in_(expired_events))
            )


async def whatsapp_worker_loop() -> None:
    while True:
        if settings.whatsapp_configuration_issue is None:
            try:
                await process_whatsapp_batch()
                await _retire_expired_rows()
                await dispatch_service_replies()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                log_event(
                    action="whatsapp.worker.failed",
                    status=500,
                    level="ERROR",
                    component="whatsapp",
                    error_type=type(exc).__name__,
                    message="WhatsApp queue cycle failed",
                )
        await asyncio.sleep(5)

"""Verify and normalize Meta events before placing encrypted work on the queue."""

import hashlib
import hmac
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.settings.config import Settings
from app.platform.settings.secrets import encrypt_secret

from .models import WhatsAppInboundEvent

MAX_WEBHOOK_BYTES = 1024 * 1024
MAX_BATCH_EVENTS = 500
# Meta can retry Cloud API webhooks for seven days. Keep deduplication longer.
LOOKBACK = timedelta(days=7)
FUTURE_TOLERANCE = timedelta(minutes=5)
_MESSAGE_ID = re.compile(r"wamid\.[A-Za-z0-9_+/=.-]{1,250}")
_PHONE = re.compile(r"[1-9][0-9]{1,14}")


@dataclass(frozen=True, slots=True)
class InboundEvent:
    kind: str
    key: str
    provider_at: datetime
    payload: dict[str, str]


def valid_signature(raw: bytes, signature: str | None, secret: str) -> bool:
    if not secret or not signature or not re.fullmatch(r"sha256=[0-9a-f]{64}", signature):
        return False
    expected = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature[7:], expected)


def _rows(value: object):
    if not isinstance(value, list):
        raise ValueError("invalid webhook collection")
    for row in value:
        if not isinstance(row, dict):
            raise ValueError("invalid webhook item")
        yield row


def _message_fields(row: dict) -> dict[str, str] | None:
    kind = row.get("type")
    body = row.get(kind) if isinstance(kind, str) else None
    if kind == "text" and isinstance(body, dict):
        value = body.get("body")
        if isinstance(value, str) and 0 < len(value) <= 4096 and "\x00" not in value:
            return {"type": "text", "value": value}
        return None
    if kind == "interactive" and isinstance(body, dict):
        subtype = body.get("type")
        detail = body.get(subtype) if isinstance(subtype, str) else None
        if not isinstance(detail, dict):
            return None
        if subtype in ("button_reply", "list_reply"):
            value = detail.get("id")
            if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value):
                return {"type": "action", "value": value}
        if subtype == "nfm_reply":
            value = detail.get("response_json")
            if isinstance(value, str) and 0 < len(value.encode()) <= 8192:
                return {"type": "flow", "value": value}
        return None
    if (
        kind in {"audio", "image", "video", "document", "sticker", "location"}
        and isinstance(body, dict)
    ) or (kind == "contacts" and isinstance(body, list)):
        return {"type": "unsupported"}  # Never persist or retrieve media IDs, captions or URLs.
    return None


def normalize_events(raw: bytes, settings: Settings, now: datetime) -> list[InboundEvent]:
    if len(raw) > MAX_WEBHOOK_BYTES:
        raise ValueError("webhook body too large")
    try:
        envelope = json.loads(raw)
    except (ValueError, RecursionError):
        raise ValueError("invalid webhook JSON") from None
    if not isinstance(envelope, dict) or not isinstance(envelope.get("object"), str):
        raise ValueError("invalid webhook envelope")
    if envelope["object"] != "whatsapp_business_account":
        return []
    events: dict[str, InboundEvent] = {}
    seen = 0
    for entry in _rows(envelope.get("entry")):
        if entry.get("id") != settings.whatsapp_waba_id:
            continue
        for change in _rows(entry.get("changes")):
            value = change.get("value")
            if change.get("field") != "messages":
                continue
            if not isinstance(value, dict) or not isinstance(value.get("metadata"), dict):
                raise ValueError("invalid messages change")
            metadata = value.get("metadata")
            if (
                not isinstance(metadata, dict)
                or metadata.get("phone_number_id") != settings.whatsapp_phone_number_id
            ):
                continue
            for kind, collection in (("message", "messages"), ("status", "statuses")):
                for row in _rows(value.get(collection, [])):
                    seen += 1
                    if seen > MAX_BATCH_EVENTS:
                        raise ValueError("webhook event batch too large")
                    event = _normalize_row(kind, row, settings, now)
                    if event is not None:
                        events.setdefault(event.key, event)
    return list(events.values())


def _normalize_row(kind: str, row: dict, settings: Settings, now: datetime) -> InboundEvent | None:
    message_id = row.get("id")
    timestamp = row.get("timestamp")
    sender = row.get("from" if kind == "message" else "recipient_id")
    if (
        not isinstance(message_id, str)
        or not _MESSAGE_ID.fullmatch(message_id)
        or not isinstance(timestamp, str)
        or not re.fullmatch(r"[0-9]{1,10}", timestamp)
        or not isinstance(sender, str)
        or not _PHONE.fullmatch(sender)
        or not settings.whatsapp_recipient_allowed("+" + sender)
    ):
        return None
    provider_at = datetime.fromtimestamp(int(timestamp), tz=UTC)
    if not now - LOOKBACK <= provider_at <= now + FUTURE_TOLERANCE:
        return None
    if kind == "message":
        fields = _message_fields(row)
        if fields is None:
            return None
        identity = f"message:{message_id}"
    else:
        status = row.get("status")
        if status not in ("sent", "delivered", "read", "failed"):
            return None
        fields = {"type": status}
        if "biz_opaque_callback_data" in row:
            callback = row["biz_opaque_callback_data"]
            if not isinstance(callback, str) or not re.fullmatch(
                r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", callback
            ):
                return None
            fields["attempt"] = callback
        identity = f"status:{message_id}:{status}:{int(timestamp)}"
        if "attempt" in fields:
            identity += f":{sender}:{fields['attempt']}"
    key = hashlib.sha256(identity.encode()).hexdigest()
    return InboundEvent(
        kind, key, provider_at, {"id": message_id, "sender": "+" + sender, **fields}
    )


async def store_inbound_events(
    db: AsyncSession, phone_number_id: str, events: list[InboundEvent]
) -> None:
    if not events:
        return
    values = [
        {
            "id": uuid4(),
            "phone_number_id": phone_number_id,
            "event_key": event.key,
            "event_type": event.kind,
            "provider_at": event.provider_at,
            "payload_ciphertext": encrypt_secret(json.dumps(event.payload, separators=(",", ":"))),
        }
        for event in sorted(events, key=lambda item: item.key)
    ]
    await db.execute(
        insert(WhatsAppInboundEvent)
        .values(values)
        .on_conflict_do_nothing(constraint="uq_wa_inbound_event")
    )

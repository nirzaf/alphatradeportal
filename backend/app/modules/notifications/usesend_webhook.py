from __future__ import annotations

import hashlib
import hmac
import json
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from fastapi import HTTPException, status
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.models import MailTransactionEvent
from app.modules.notifications.webhook_schemas import UseSendWebhookEnvelope

EMAIL_EVENT_TYPES = frozenset(
    {
        "email.queued",
        "email.sent",
        "email.delivery_delayed",
        "email.delivered",
        "email.bounced",
        "email.rejected",
        "email.rendering_failure",
        "email.complained",
        "email.failed",
        "email.cancelled",
        "email.suppressed",
        "email.opened",
        "email.clicked",
    }
)
USESEND_EVENT_TYPES = EMAIL_EVENT_TYPES | {"webhook.test"}
MAX_WEBHOOK_BODY_BYTES = 256_000
WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000


def verify_usesend_signature(
    *, raw_body: bytes, signature: str | None, timestamp: str | None, secret: str, now_ms: int
) -> None:
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="WEBHOOK_NOT_CONFIGURED"
        )
    if not signature or not timestamp:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="WEBHOOK_SIGNATURE_REQUIRED"
        )
    try:
        timestamp_ms = int(timestamp)
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="WEBHOOK_TIMESTAMP_INVALID"
        ) from error
    if abs(now_ms - timestamp_ms) > WEBHOOK_TOLERANCE_MS:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="WEBHOOK_TIMESTAMP_EXPIRED"
        )
    digest = hmac.new(
        secret.encode("utf-8"), timestamp.encode("ascii") + b"." + raw_body, hashlib.sha256
    ).hexdigest()
    expected = f"v1={digest}"
    if not hmac.compare_digest(expected, signature):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="WEBHOOK_SIGNATURE_INVALID"
        )


def parse_usesend_event(raw_body: bytes) -> UseSendWebhookEnvelope:
    if len(raw_body) > MAX_WEBHOOK_BODY_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="WEBHOOK_PAYLOAD_TOO_LARGE"
        )
    try:
        payload = json.loads(raw_body)
        return UseSendWebhookEnvelope.model_validate(payload)
    except (json.JSONDecodeError, ValueError) as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="WEBHOOK_PAYLOAD_INVALID"
        ) from error


def _safe_text(value: Any, maximum: int) -> str | None:
    if not isinstance(value, str):
        return None
    normalized = value.strip()
    return normalized[:maximum] if normalized else None


def _safe_datetime(value: Any, fallback: datetime) -> datetime:
    if not isinstance(value, str):
        return fallback
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return fallback
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _safe_click_url(value: Any) -> str | None:
    url = _safe_text(value, 2048)
    if not url:
        return None
    parsed = urlsplit(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    return urlunsplit((parsed.scheme, parsed.netloc, parsed.path, "", ""))[:2048]


def _safe_details(event_type: str, data: dict[str, Any]) -> dict[str, str] | None:
    source: dict[str, Any] | None = None
    allowed: tuple[str, ...] = ()
    if event_type == "email.bounced" and isinstance(data.get("bounce"), dict):
        source, allowed = data["bounce"], ("type", "subType", "message")
    elif event_type == "email.failed" and isinstance(data.get("failed"), dict):
        source, allowed = data["failed"], ("reason",)
    elif event_type == "email.suppressed" and isinstance(data.get("suppression"), dict):
        source, allowed = data["suppression"], ("type", "reason", "source")
    elif event_type == "email.clicked" and isinstance(data.get("click"), dict):
        click = data["click"]
        result = {"url": safe_url} if (safe_url := _safe_click_url(click.get("url"))) else {}
        if platform := _safe_text(click.get("platform"), 80):
            result["platform"] = platform
        return result or None
    elif event_type == "email.opened" and isinstance(data.get("open"), dict):
        source, allowed = data["open"], ("platform",)
    if source is None:
        return None
    result = {
        key: value for key in allowed if (value := _safe_text(source.get(key), 500)) is not None
    }
    return result or None


async def store_usesend_email_event(db: AsyncSession, envelope: UseSendWebhookEnvelope) -> bool:
    data = envelope.data
    provider_email_id = _safe_text(data.get("id"), 160)
    if envelope.type not in EMAIL_EVENT_TYPES or not provider_email_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="WEBHOOK_EVENT_UNSUPPORTED"
        )
    raw_recipients = data.get("to")
    recipients = raw_recipients if isinstance(raw_recipients, list) else []
    safe_recipients = [value for item in recipients if (value := _safe_text(item, 320))]
    raw_metadata = data.get("metadata")
    metadata = raw_metadata if isinstance(raw_metadata, dict) else {}
    statement = (
        insert(MailTransactionEvent)
        .values(
            provider_call_id=envelope.id,
            provider_email_id=provider_email_id,
            provider="usesend",
            event_type=envelope.type,
            status=_safe_text(data.get("status"), 40)
            or envelope.type.removeprefix("email.").upper(),
            sender=_safe_text(data.get("from"), 320),
            recipient=safe_recipients[0] if safe_recipients else None,
            recipient_count=len(safe_recipients),
            subject=_safe_text(data.get("subject"), 500),
            template=_safe_text(metadata.get("alphatradeTemplate"), 80),
            delivery_key=_safe_text(metadata.get("alphatradeDeliveryKey"), 180),
            correlation_id=_safe_text(metadata.get("alphatradeCorrelationId"), 64),
            details_json=_safe_details(envelope.type, data),
            provider_created_at=envelope.created_at,
            occurred_at=_safe_datetime(data.get("occurredAt"), envelope.created_at),
            attempt=envelope.attempt,
        )
        .on_conflict_do_nothing(index_elements=[MailTransactionEvent.provider_call_id])
        .returning(MailTransactionEvent.id)
    )
    return (await db.execute(statement)).scalar_one_or_none() is not None

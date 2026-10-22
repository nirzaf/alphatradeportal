from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.notifications.usesend_webhook import (
    MAX_WEBHOOK_BODY_BYTES,
    USESEND_EVENT_TYPES,
    parse_usesend_event,
    store_usesend_email_event,
    verify_usesend_signature,
)
from app.modules.notifications.webhook_schemas import WebhookAcknowledgement
from app.platform.database.database import get_commit_before_response_db
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings

router = APIRouter(prefix="/api/v1/webhooks", tags=["provider-webhooks"])


async def _read_bounded_body(request: Request) -> bytes:
    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > MAX_WEBHOOK_BODY_BYTES:
            raise HTTPException(
                status_code=413,
                detail="WEBHOOK_PAYLOAD_TOO_LARGE",
            )
        chunks.append(chunk)
    return b"".join(chunks)


@router.post("/usesend", response_model=WebhookAcknowledgement)
async def receive_usesend_webhook(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    signature: Annotated[str | None, Header(alias="X-UseSend-Signature")] = None,
    timestamp: Annotated[str | None, Header(alias="X-UseSend-Timestamp")] = None,
    event_header: Annotated[str | None, Header(alias="X-UseSend-Event")] = None,
    call_header: Annotated[str | None, Header(alias="X-UseSend-Call")] = None,
) -> WebhookAcknowledgement:
    raw_body = await _read_bounded_body(request)
    verify_usesend_signature(
        raw_body=raw_body,
        signature=signature,
        timestamp=timestamp,
        secret=settings.usesend_webhook_secret,
        now_ms=int(datetime.now(timezone.utc).timestamp() * 1000),
    )
    envelope = parse_usesend_event(raw_body)
    if event_header != envelope.type or call_header != envelope.id:
        raise HTTPException(status_code=400, detail="WEBHOOK_HEADERS_MISMATCH")
    if envelope.type not in USESEND_EVENT_TYPES:
        raise HTTPException(status_code=422, detail="WEBHOOK_EVENT_UNSUPPORTED")
    if envelope.type == "webhook.test":
        return WebhookAcknowledgement(accepted=True)
    inserted = await store_usesend_email_event(db, envelope)
    log_event(
        action="usesend.webhook.accepted",
        message="Verified useSend mail lifecycle event accepted",
        provider="usesend",
        event_type=envelope.type,
        duplicate=not inserted,
    )
    return WebhookAcknowledgement(accepted=True, duplicate=not inserted)

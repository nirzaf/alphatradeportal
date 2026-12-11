"""Public provider ingress authenticated by Meta's subscription proof."""

import hmac
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError

from app.modules.whatsapp.events import (
    MAX_WEBHOOK_BYTES,
    normalize_events,
    store_inbound_events,
    valid_signature,
)
from app.platform.database.database import async_session
from app.platform.settings.config import settings

router = APIRouter(prefix="/api/v1/webhooks", tags=["provider-webhooks"])


class WhatsAppAcknowledgement(BaseModel):
    accepted: bool


def _require_configured() -> None:
    if settings.whatsapp_configuration_issue is not None:
        raise HTTPException(404, detail="WHATSAPP_UNAVAILABLE")


@router.get("/whatsapp", response_class=PlainTextResponse)
async def verify_whatsapp_webhook(
    mode: Annotated[str | None, Query(alias="hub.mode")] = None,
    verify_token: Annotated[str | None, Query(alias="hub.verify_token")] = None,
    challenge: Annotated[str | None, Query(alias="hub.challenge")] = None,
) -> PlainTextResponse:
    _require_configured()
    if (
        mode != "subscribe"
        or not verify_token
        or len(verify_token) > 512
        or not challenge
        or len(challenge) > 512
        or not hmac.compare_digest(
            verify_token.encode(),
            settings.whatsapp_webhook_verify_token.get_secret_value().encode(),
        )
    ):
        raise HTTPException(403, detail="WHATSAPP_WEBHOOK_VERIFICATION_FAILED")
    return PlainTextResponse(challenge, headers={"Cache-Control": "no-store"})


@router.post("/whatsapp", response_model=WhatsAppAcknowledgement)
async def receive_whatsapp_webhook(
    request: Request,
    signature: Annotated[str | None, Header(alias="X-Hub-Signature-256")] = None,
) -> WhatsAppAcknowledgement:
    _require_configured()
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_WEBHOOK_BYTES:
            raise HTTPException(413, detail="WEBHOOK_PAYLOAD_TOO_LARGE")
        body.extend(chunk)
    raw = bytes(body)
    if not valid_signature(raw, signature, settings.whatsapp_app_secret.get_secret_value()):
        raise HTTPException(403, detail="WHATSAPP_WEBHOOK_VERIFICATION_FAILED")
    try:
        events = normalize_events(raw, settings, datetime.now(UTC))
    except ValueError:
        raise HTTPException(400, detail="WHATSAPP_WEBHOOK_INVALID") from None
    if events:
        try:
            async with async_session() as db, db.begin():
                await store_inbound_events(db, settings.whatsapp_phone_number_id, events)
        except (SQLAlchemyError, OSError, TimeoutError):
            raise HTTPException(503, detail="WHATSAPP_WEBHOOK_UNAVAILABLE") from None
    return WhatsAppAcknowledgement(accepted=True)

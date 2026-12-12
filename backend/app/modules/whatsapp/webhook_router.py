"""Public provider ingress authenticated by Meta's subscription proof."""

import hmac
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError

from app.modules.whatsapp.events import (
    MAX_WEBHOOK_BYTES,
    normalize_events,
    store_inbound_events,
    valid_signature,
)
from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session
from app.platform.settings.config import settings

from .control import bind_channel, still_current
from .control import current as current_config

router = APIRouter(
    dependencies=[Depends(bind_channel)], prefix="/api/v1/webhooks", tags=["provider-webhooks"]
)


class WhatsAppAcknowledgement(BaseModel):
    accepted: bool


def _require_configured() -> None:
    config = current_config(settings)
    if config.whatsapp_configuration_issue is not None:
        raise HTTPException(404, detail="WHATSAPP_UNAVAILABLE")


@router.get("/whatsapp", response_class=PlainTextResponse)
async def verify_whatsapp_webhook(
    mode: Annotated[str | None, Query(alias="hub.mode")] = None,
    verify_token: Annotated[str | None, Query(alias="hub.verify_token")] = None,
    challenge: Annotated[str | None, Query(alias="hub.challenge")] = None,
) -> PlainTextResponse:
    config = current_config(settings)
    _require_configured()
    if (
        mode != "subscribe"
        or not verify_token
        or len(verify_token) > 512
        or not challenge
        or len(challenge) > 512
        or not hmac.compare_digest(
            verify_token.encode(),
            config.whatsapp_webhook_verify_token.get_secret_value().encode(),
        )
    ):
        raise HTTPException(403, detail="WHATSAPP_WEBHOOK_VERIFICATION_FAILED")
    return PlainTextResponse(challenge, headers={"Cache-Control": "no-store"})


@router.post("/whatsapp", response_model=WhatsAppAcknowledgement)
async def receive_whatsapp_webhook(
    request: Request,
    signature: Annotated[str | None, Header(alias="X-Hub-Signature-256")] = None,
) -> WhatsAppAcknowledgement:
    config = current_config(settings)
    _require_configured()
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_WEBHOOK_BYTES:
            raise HTTPException(413, detail="WEBHOOK_PAYLOAD_TOO_LARGE")
        body.extend(chunk)
    raw = bytes(body)
    if not valid_signature(raw, signature, config.whatsapp_app_secret.get_secret_value()):
        raise HTTPException(403, detail="WHATSAPP_WEBHOOK_VERIFICATION_FAILED")
    try:
        events = normalize_events(raw, config, datetime.now(UTC))
    except ValueError:
        raise HTTPException(400, detail="WHATSAPP_WEBHOOK_INVALID") from None
    if events:
        try:
            async with async_session() as db, db.begin():
                await policy_lock(db)
                if not await still_current(db):
                    raise HTTPException(503, detail="WHATSAPP_WEBHOOK_UNAVAILABLE")
                await store_inbound_events(db, config.whatsapp_phone_number_id, events)
        except (SQLAlchemyError, OSError, TimeoutError):
            raise HTTPException(503, detail="WHATSAPP_WEBHOOK_UNAVAILABLE") from None
    return WhatsAppAcknowledgement(accepted=True)

"""Authenticated, size-bound Meta Flow data exchange. No session or order issuance."""

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import PlainTextResponse, Response

from app.platform.auth.policy import policy_lock
from app.platform.database.database import async_session
from app.platform.settings.config import settings

from .control import bind_channel, still_current
from .control import current as current_config
from .events import valid_signature
from .flow_crypto import (
    MAX_FLOW_BYTES,
    FlowCipherError,
    FlowKeyUnavailable,
    has_recipient_proof,
    open_exchange,
)
from .flows import handle_flow_exchange
from .qualification import flow_checkout_available, refresh_evidence

router = APIRouter(
    dependencies=[Depends(bind_channel)],
    prefix="/api/v1/webhooks/whatsapp",
    tags=["provider-webhooks"],
)
_PRIVATE = {"Cache-Control": "no-store"}


@router.post("/flows", response_class=PlainTextResponse)
async def exchange_checkout_flow(
    request: Request, signature: Annotated[str | None, Header(alias="X-Hub-Signature-256")] = None
) -> Response:
    config = current_config(settings)
    if (
        not config.whatsapp_flow_configuration_valid
        or config.whatsapp_configuration_issue is not None
    ):
        return Response(status_code=404, headers=_PRIVATE)
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_FLOW_BYTES:
            return Response(status_code=413, headers=_PRIVATE)
        raw.extend(chunk)
    body = bytes(raw)
    if not valid_signature(body, signature, config.whatsapp_app_secret.get_secret_value()):
        return Response(status_code=432, headers=_PRIVATE)
    try:
        exchange, cipher = await asyncio.to_thread(
            open_exchange, body, config.whatsapp_flow_private_key_file
        )
    except FlowKeyUnavailable:
        return Response(status_code=503, headers=_PRIVATE)
    except FlowCipherError:
        return Response(status_code=421, headers=_PRIVATE)
    except ValueError:
        return Response(status_code=400, headers=_PRIVATE)
    if exchange.action == "ping":
        payload = {"data": {"status": "active"}}
    elif not exchange.flow_token:
        return Response(status_code=427, headers=_PRIVATE)
    elif "error" in exchange.data:
        # Protocol acknowledgement only. Do not echo, persist or log error_message.
        payload = {"data": {"acknowledged": True}}
    else:
        if not has_recipient_proof(exchange, config.whatsapp_app_secret.get_secret_value()):
            return Response(status_code=427, headers=_PRIVATE)
        # Provider reads precede the private transaction. A signed request is
        # not authority to act for a Buyer; every exchange resolves the grant.
        await refresh_evidence(config)
        if not flow_checkout_available(config):
            return Response(status_code=427, headers=_PRIVATE)
        try:
            async with async_session.begin() as db:
                await policy_lock(db)
                if not await still_current(db):
                    return Response(status_code=427, headers=_PRIVATE)
                payload = await handle_flow_exchange(db, exchange)
                sealed = cipher.seal(payload)
        except (HTTPException, ValueError):
            return Response(status_code=427, headers=_PRIVATE)
        return PlainTextResponse(sealed, headers=_PRIVATE)
    return PlainTextResponse(cipher.seal(payload), headers=_PRIVATE)

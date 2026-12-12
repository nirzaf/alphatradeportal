"""Private Flow review; the only order writer is the subsequent chat confirmation."""

import hashlib
import hmac
import json
import re
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select

from app.modules.buyers.public import DraftCartMutation, read_draft_cart, write_draft_cart
from app.modules.catalog.public import (
    PriceQuoteIn,
    buyer_product_names,
    lock_pricing_context,
    quote_buyer_commerce,
)
from app.platform.auth.policy import policy_lock
from app.platform.settings.config import settings
from app.platform.settings.secrets import decrypt_secret

from .actions import (
    advance_conversation,
    consume_action,
    issue_action,
    replace_flow_state,
    resolve_action,
)
from .authority import linked_buyer_authority
from .checkout import CheckoutDetails, prepare_checkout, reviewed_order
from .control import current as current_config
from .flow_crypto import FlowExchange, has_recipient_proof
from .messages import text
from .models import WhatsAppAction, WhatsAppCheckoutIntent, WhatsAppConversation
from .qualification import evidence_scope, flow_checkout_available
from .schemas import FlowMessage


def _closed():
    return HTTPException(409, "WA_ACTION_STALE")


def _live_window(conversation):
    return conversation.last_inbound_at and conversation.last_inbound_at + timedelta(
        hours=24
    ) > datetime.now(UTC)


def _bounded(value, limit):
    if len(value) > limit:
        raise _closed()
    return value


async def _cart(db, grant, locale):
    await lock_pricing_context(db, shared=True)
    cart = await read_draft_cart(db, grant.buyer.id)
    if not (0 < len(cart.items) <= 10) or cart.notices:
        raise _closed()
    quote = await quote_buyer_commerce(
        db,
        grant,
        PriceQuoteIn.model_validate(
            {
                "items": [
                    {"product_id": str(i.product_id), "quantity": i.quantity} for i in cart.items
                ]
            }
        ),
    )
    names = await buyer_product_names(db, grant, [i.product_id for i in cart.items], locale)
    choices, lines = [], []
    for i in quote.items:
        name = names.get(int(i.product_id))
        if not name:
            raise _closed()
        choices.append({"id": i.product_id, "title": name[:30]})
        lines.append(
            f"{name}: {i.quantity} × {i.custom_unit_label or i.price_unit} ({i.pieces_per_unit}) × LKR {i.effective_price:.2f} = {i.line_total:.2f}"
        )
    lines.append(f"{text(locale, 'total')}: LKR {quote.total:.2f}")
    return cart, quote, choices, _bounded("\n".join(lines), 1600)


async def launch_checkout_flow(db, conversation, sender) -> FlowMessage | None:
    config = current_config(settings)
    if not flow_checkout_available(config) or not _live_window(conversation):
        return None
    grant = await linked_buyer_authority(db, conversation, sender, lock=True)
    cart, quote, _, _ = await _cart(db, grant, conversation.locale)
    # All older screen tokens and pending reviews become stale; never mutate cart here.
    await advance_conversation(db, conversation, state="checkout_flow")
    initial = {"screen": "INIT", "scope": evidence_scope(config).hex(), "cart": cart.version}
    token = await issue_action(
        db,
        conversation,
        sender,
        purpose="flow_checkout",
        context={"flow_state": json.dumps(initial)},
        expires_at=quote.next_offer_boundary_at,
    )
    return FlowMessage(
        token=token,
        body=text(conversation.locale, "guidance"),
        cta=text(conversation.locale, "checkout")[:20],
    )


async def _resolve(db, conversation, sender, token):
    config = current_config(settings)
    if not flow_checkout_available(config) or not _live_window(conversation):
        raise _closed()
    action = await resolve_action(db, conversation, sender, token, purpose="flow_checkout")
    state = json.loads(action.context.get("flow_state", "null"))
    if not isinstance(state, dict) or state.get("scope") != evidence_scope(config).hex():
        raise _closed()
    return action, state


async def validate_flow_launch(db, conversation, sender, payload) -> bool:
    action, state = await _resolve(db, conversation, sender, payload.token)
    return state.get("screen") == "INIT" and not action.replay


def _response(screen, data, token):
    if screen == "SUCCESS":
        return {
            "screen": screen,
            "data": {
                "extension_message_response": {
                    "params": {"flow_token": token, "completion": data["completion"]}
                }
            },
        }
    return {"screen": screen, "data": data}


async def handle_flow_exchange(db, request: FlowExchange) -> dict:
    config = current_config(settings)
    token = request.flow_token
    if not token or not has_recipient_proof(request, config.whatsapp_app_secret.get_secret_value()):
        raise _closed()
    await policy_lock(db)
    conversation = await db.scalar(
        select(WhatsAppConversation)
        .join(WhatsAppAction, WhatsAppAction.conversation_id == WhatsAppConversation.id)
        .where(
            WhatsAppAction.action_hash == hashlib.sha256(token.encode()).hexdigest(),
            WhatsAppAction.purpose == "flow_checkout",
            WhatsAppConversation.phone_number_id == config.whatsapp_phone_number_id,
        )
        .with_for_update(of=WhatsAppConversation)
    )
    if conversation is None:
        raise _closed()
    sender = decrypt_secret(conversation.sender_ciphertext) or ""
    action, state = await _resolve(db, conversation, sender, token)
    grant = await linked_buyer_authority(
        db, conversation, sender, lock=True, expected_link_id=action.row.link_id
    )
    locale = conversation.locale
    digest = hashlib.sha256(
        json.dumps(
            [request.action, request.screen, request.data],
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        ).encode()
    ).hexdigest()
    cart, quote, choices, lines = await _cart(db, grant, locale)
    if cart.version != state["cart"]:
        raise _closed()
    if state.get("digest") == digest:
        return _response(state["screen"], state["response"], token)
    stage = state["screen"]
    if request.action == "INIT" and not request.screen and not request.data and stage == "INIT":
        screen, data = (
            "CART",
            {"lines": lines, "title": text(locale, "cart"), "next": text(locale, "next")},
        )
    elif (
        request.action == "data_exchange" and request.screen == stage == "CART" and not request.data
    ):
        screen, data = (
            "OPTIONS",
            {
                "products": choices,
                "title": text(locale, "edit_details"),
                "next": text(locale, "next"),
                "product": text(locale, "products"),
                "quantity": text(locale, "quantity"),
                **{k: text(locale, k) for k in CheckoutDetails.model_fields},
            },
        )
    elif request.action == "data_exchange" and request.screen == stage == "OPTIONS":
        fields = {k: v for k, v in request.data.items() if v != "" and v is not None}
        product, quantity = fields.pop("product", None), fields.pop("quantity", None)
        details = CheckoutDetails.model_validate(fields)
        if product is not None or quantity is not None:
            if (
                product not in {c["id"] for c in choices}
                or not isinstance(quantity, str)
                or not re.fullmatch(r"[1-9][0-9]{0,5}", quantity)
                or int(quantity) > 100000
            ):
                raise _closed()
            items = [
                {
                    "productId": i.product_id,
                    "quantity": int(quantity) if str(i.product_id) == product else i.quantity,
                }
                for i in cart.items
            ]
            if any(i["quantity"] != old.quantity for i, old in zip(items, cart.items, strict=True)):
                cart = await write_draft_cart(
                    db,
                    grant.buyer.id,
                    DraftCartMutation.model_validate(
                        {"expectedVersion": state["cart"], "items": items}
                    ),
                    authority=grant,
                )
        intent, quote = await prepare_checkout(db, conversation, sender, details=details)
        cart, _, _, lines = await _cart(db, grant, locale)
        order = reviewed_order(intent)
        lines += "\n" + "\n".join(
            f"{text(locale, k)}: {getattr(order, k)}"
            for k in CheckoutDetails.model_fields
            if getattr(order, k) is not None
        )
        state.update(intent=str(intent.id), cart=intent.cart_version)
        action.row.expires_at = min(action.row.expires_at, intent.expires_at)
        screen, data = (
            "SUMMARY",
            {
                "lines": _bounded(lines, 2700),
                "title": text(locale, "checkout"),
                "next": text(locale, "next"),
            },
        )
    elif (
        request.action == "data_exchange"
        and request.screen == stage == "SUMMARY"
        and not request.data
    ):
        screen, data = "SUCCESS", {"completion": secrets.token_urlsafe(18)}
    else:
        raise _closed()
    if quote.next_offer_boundary_at:
        action.row.expires_at = min(action.row.expires_at, quote.next_offer_boundary_at)
    state.update(screen=screen, response=data, digest=digest)
    await grant.require_current(db)
    replace_flow_state(action, json.dumps(state, ensure_ascii=False, separators=(",", ":")))
    return _response(screen, data, token)


async def complete_chat_flow(db, conversation, inbound) -> UUID | None:
    if inbound.get("type") != "flow":
        return None
    try:
        fields = json.loads(inbound["value"])
        if (
            not isinstance(fields, dict)
            or set(fields) != {"completion", "flow_token"}
            or not all(isinstance(v, str) for v in fields.values())
        ):
            return None
        action, state = await _resolve(db, conversation, inbound["sender"], fields["flow_token"])
        if state["screen"] != "SUCCESS" or not hmac.compare_digest(
            state["response"]["completion"].encode(), fields["completion"].encode()
        ):
            return None
        intent = await db.get(WhatsAppCheckoutIntent, UUID(state["intent"]), with_for_update=True)
        if (
            intent is None
            or intent.conversation_id != conversation.id
            or intent.link_id != action.row.link_id
            or intent.order_id is not None
            or intent.expires_at <= datetime.now(UTC)
        ):
            return None
        consume_action(action)  # Caller queues the one confirmation in this same transaction.
        return intent.id
    except (ValueError, KeyError, ValidationError, HTTPException):
        return None

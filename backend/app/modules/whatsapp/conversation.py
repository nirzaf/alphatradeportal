"""Deterministic navigation over the verified sender’s public and private capabilities."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import HTTPException

from .actions import (
    advance_conversation,
    consume_action,
    issue_action,
    resolve_action,
)
from .authority import linked_buyer_authority, unlink_sender
from .cart_chat import cart_command
from .catalog_chat import catalog_command
from .checkout_chat import checkout_command
from .messages import LANGUAGES, portal_origin, text
from .schemas import ButtonsMessage, ListMessage, ListRow, OutboundMessage, ReplyButton, TextMessage
from .tracking_chat import tracking_command

# Finite state-specific operations. Global navigation is enumerated separately; an
# action must both resolve in its exact issued state/version and be legal here.
STATE_ACTIONS = {
    "unlinked": set(),
    "relink_required": set(),
    "menu": {"more"},
    "categories": {"categories", "products"},
    "products": {"products", "view_product", "categories"},
    "product": {"set", "remove", "cart"},
    "quantity": {"set_quantity"},
    "cart": {"normalize_cart", "use_quantity", "clear_confirm", "edit_line", "clear", "start_flow"},
    "checkout": {"field", "checkout"},
    "awaiting_confirmation": {"confirm_checkout", "edit_details"},
    "order_lookup": {"order_detail", "orders"},
    "human": set(),
    "search": {"search_input"},
    "checkout_field": {"checkout_fields"},
    "checkout_flow": set(),
}
_GLOBAL = {
    "menu",
    "register",
    "link_account",
    "language",
    "support",
    "help",
    "unlink",
    "orders",
    "cart",
    "browse",
    "checkout",
    "search",
    "categories",
}


@dataclass(frozen=True)
class Reply:
    message: OutboundMessage
    expires: datetime
    scope: str = "service"
    receipt_intent: UUID | None = None


class Chat:
    """One verified inbound command under the caller's locked transaction."""

    def __init__(self, db, conversation, sender, config):
        self.db, self.thread, self.sender, self.config = db, conversation, sender, config
        self.expires = datetime.now(UTC) + timedelta(minutes=5)

    def t(self, key):
        return text(self.thread.locale, key)

    async def move(self, state):
        if state not in STATE_ACTIONS or self.thread.human_mode and state != "human":
            raise HTTPException(409, "WA_ACTION_STALE")
        await advance_conversation(self.db, self.thread, state=state)

    async def grant(self):
        return await linked_buyer_authority(self.db, self.thread, self.sender, lock=True)

    async def linked(self):
        try:
            await self.grant()
            return True
        except HTTPException as error:
            if error.detail != "WHATSAPP_LINK_UNAVAILABLE":
                raise
            return False

    def say(self, body, scope="service", *, receipt_intent=None):
        return Reply(TextMessage(body=body), self.expires, scope, receipt_intent)

    async def token(self, purpose, context=None, target=None):
        return await issue_action(
            self.db,
            self.thread,
            self.sender,
            purpose=purpose,
            context=context,
            target_id=target,
            expires_at=self.expires,
        )

    async def choices(self, body, options, *, scope="service", buttons=False):
        # All labels come from the channel dictionary or authorized Buyer projections.
        if buttons:
            rows = [
                ReplyButton(id=await self.token(p, c), title=label[:20]) for p, label, c in options
            ]
            return Reply(ButtonsMessage(body=body, buttons=tuple(rows)), self.expires, scope)
        rows = [ListRow(id=await self.token(p, c), title=label[:24]) for p, label, c in options]
        return Reply(
            ListMessage(body=body, button=self.t("choose"), title=self.t("menu"), rows=tuple(rows)),
            self.expires,
            scope,
        )

    def options(self, *keys):
        return [(k, self.t(k), {}) for k in keys]

    async def menu(self, key="welcome", *, secondary=False):
        linked = await self.linked()
        state = "menu" if linked else "relink_required" if key == "relink" else "unlinked"
        await self.move(state)
        keys = (
            ("search", "categories", "language", "support", "help", "unlink", "menu")
            if secondary and linked
            else ("browse", "orders", "cart", "more")
            if linked
            else ("register", "link_account", "support", "language")
        )
        return await self.choices(
            self.t(key), self.options(*keys), scope="service" if linked else "public_menu"
        )

    async def route(self, inbound):
        kind, value = inbound["type"], inbound.get("value", "").strip()
        if self.thread.human_mode:
            return None
        action = None
        if kind == "flow":
            # A duplicate or late completion must not navigate away from an
            # existing chat confirmation. Never interpret provider JSON as a cart.
            from .checkout_chat import complete_flow_review

            return await complete_flow_review(self, inbound)
        if kind == "action":
            action = await resolve_action(self.db, self.thread, self.sender, value)
            cmd, ctx = action.purpose, action.context
            if not action.replay and cmd not in _GLOBAL | STATE_ACTIONS.get(
                self.thread.state, set()
            ):
                raise HTTPException(409, "WA_ACTION_STALE")
            if cmd != "confirm_checkout":
                consume_action(action)
        elif kind == "text":
            cmd = command_for(value)
            ctx = {}
        else:
            cmd, ctx = None, {}
        if cmd == "menu":
            return await self.menu()
        if cmd == "more":
            return await self.menu(secondary=True)
        if cmd == "language":
            if "locale" in ctx:
                self.thread.locale = ctx["locale"]
                return await self.menu()
            await self.move("menu" if await self.linked() else "unlinked")
            return await self.choices(
                self.t("language"),
                [("language", label, {"locale": code}) for code, label in LANGUAGES.items()],
                scope="public_menu",
            )
        if cmd == "support":
            await self.move("human")
            self.thread.human_mode = True
            self.thread.assignee_id = None
            return self.say(self.t("handover_ack"), "handover_ack")
        if cmd == "register":
            origin = portal_origin(self.config)
            return self.say(
                f"{self.t('register')}\n{origin}/" if origin else self.t("paused"), "public_menu"
            )
        if cmd == "help":
            return await self.menu("guidance")
        if cmd == "unlink":
            await unlink_sender(self.db, self.thread, self.sender)
            return self.say(self.t("unlink_ack"), "opt_out_ack")
        if cmd == "link_account":
            if not portal_origin(self.config):
                return self.say(self.t("paused"), "public_menu")
            await self.move("unlinked")
            return "link_account"
        return await self.commerce(cmd, ctx, action, inbound, value)

    async def commerce(self, cmd, ctx, action, inbound, value):
        reply = await catalog_command(self, cmd, ctx, inbound, value)
        if reply is not None:
            return reply
        reply = await cart_command(self, cmd, ctx, inbound, value)
        if reply is not None:
            return reply
        reply = await checkout_command(self, cmd, ctx, action, inbound, value)
        if reply is not None:
            return reply
        reply = await tracking_command(self, cmd, ctx, inbound, value)
        if reply is not None:
            return reply
        return await self.menu("guidance")


def command_for(value):
    folded = value.casefold()
    if folded in {"hi", "hello", "வணக்கம்", "ආයුබෝවන්"}:
        return "menu"
    for key in (
        "menu",
        "back",
        "register",
        "link_account",
        "language",
        "support",
        "help",
        "unlink",
        "cart",
        "browse",
        "more",
        "orders",
        "search",
        "categories",
        "checkout",
        "edit_details",
    ):
        if any(folded == text(locale, key).casefold() for locale in LANGUAGES):
            return "menu" if key == "back" else key
    return None

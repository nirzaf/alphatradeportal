"""Private review editing and single canonical submit; no profile or parallel order writer."""

from datetime import datetime
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import ValidationError

from app.modules.buyers.public import read_draft_cart
from app.modules.catalog.public import buyer_product_names

from .actions import consume_action, resolve_pending_action
from .cart_chat import quote_line
from .checkout import (
    CheckoutDetails,
    confirm_checkout,
    prepare_checkout,
    reviewed_details,
    reviewed_order,
)
from .flows import complete_chat_flow, launch_checkout_flow
from .messages import portal_origin
from .models import WhatsAppCheckoutIntent
from .schemas import ButtonsMessage, ReplyButton


async def detail_menu(chat, details, key="edit_details"):
    await chat.grant()
    await chat.move("checkout")
    ctx = details.model_dump(mode="json", exclude_none=True)
    options = [
        ("field", chat.t(f), {"details": ctx, "field": f}) for f in CheckoutDetails.model_fields
    ]
    options.extend(
        [("checkout", chat.t("checkout"), {"details": ctx}), ("cart", chat.t("cancel"), {})]
    )
    return await chat.choices(chat.t(key), options)


async def render_review(chat, intent, details=None):
    from .conversation import Reply

    grant = await chat.grant()
    order = reviewed_order(intent)
    if details is None:
        details = reviewed_details(intent)
    chat.expires = min(chat.expires, intent.expires_at)
    ids = [i.product_id for i in order.items]
    names = await buyer_product_names(chat.db, grant, ids, chat.thread.locale)
    if len(names) != len(ids):
        raise HTTPException(409, "WHATSAPP_CHECKOUT_STALE")
    lines = []
    total = Decimal("0.00")
    for line in order.items:
        price = line.expected_unit_price
        if price is None or not line.expected_price_unit or not line.expected_pieces_per_unit:
            raise HTTPException(409, "WHATSAPP_CHECKOUT_STALE")
        line_total = price * line.quantity
        total += line_total
        lines.append(
            quote_line(
                chat,
                names[line.product_id],
                line.quantity,
                line.expected_custom_unit_label or line.expected_price_unit,
                line.expected_pieces_per_unit,
                price,
                line_total,
            )
        )
    lines.append(f"{chat.t('total')}: LKR {total:.2f}")
    for field in CheckoutDetails.model_fields:
        value = getattr(order, field)
        if value is not None:
            label = chat.t(field)
            if field in ("delivery_address", "billing_address"):
                label += f" ({chat.t('profile' if getattr(details, field) is None else 'entered')})"
            lines.append(f"{label}: {value}")
    lines.append(chat.t("approval"))
    body = "\n".join(lines)
    if len(body) > 1024:
        # No partially reviewed order. Navigate away before issuing any confirm capability.
        await chat.move("cart")
        return chat.say(chat.t("portal") + "\n" + portal_origin(chat.config))
    ctx = details.model_dump(mode="json", exclude_none=True)
    buttons = (
        ReplyButton(
            id=await chat.token("confirm_checkout", target=str(intent.id)),
            title=chat.t("confirm")[:20],
        ),
        ReplyButton(
            id=await chat.token("edit_details", {"details": ctx}), title=chat.t("edit_details")[:20]
        ),
        ReplyButton(id=await chat.token("cart"), title=chat.t("cancel")[:20]),
    )
    return Reply(ButtonsMessage(body=body, buttons=buttons), chat.expires)


async def complete_flow_review(chat, inbound):
    intent_id = await complete_chat_flow(chat.db, chat.thread, inbound)
    if intent_id is None:
        return None
    grant = await chat.grant()
    intent = await chat.db.get(WhatsAppCheckoutIntent, intent_id, with_for_update=True)
    if (
        chat.thread.state != "checkout_flow"
        or intent is None
        or intent.conversation_id != chat.thread.id
        or intent.buyer_id != grant.buyer.id
        or intent.order_id is not None
    ):
        raise HTTPException(409, "WA_ACTION_STALE")
    # The Flow's final action was consumed in this transaction. This is not a
    # fresh checkout/navigation: keep its exact reviewed intent but invalidate
    # its screen generation before issuing a single chat confirmation.
    chat.thread.version += 1
    chat.thread.state = "awaiting_confirmation"
    return await render_review(chat, intent)


async def checkout_command(chat, cmd, ctx, action, inbound, value):
    if cmd == "start_flow" and action is not None:
        from .conversation import Reply

        grant = await chat.grant()
        cart = await read_draft_cart(chat.db, grant.buyer.id)
        if cart.version != ctx.get("cart_version"):
            raise HTTPException(409, "DRAFT_VERSION_CONFLICT")
        try:
            message = await launch_checkout_flow(chat.db, chat.thread, chat.sender)
        except HTTPException as error:
            if error.detail != "WA_ACTION_STALE":
                raise
            message = None
        if message is None:
            return await chat.choices(chat.t("chat_fallback"), chat.options("checkout", "cart"))
        return Reply(message, chat.expires)
    if cmd == "confirm_checkout" and action is not None:
        if not action.target_id:
            raise HTTPException(409, "WA_ACTION_STALE")
        intent_id = UUID(action.target_id)
        order = await confirm_checkout(chat.db, chat.thread, chat.sender, intent_id)
        if not action.replay:
            consume_action(action, result_id=intent_id)
            await chat.move("menu")
        return chat.say(
            f"{order.order_number} · {chat.t('submitted')}\nLKR {order.total_amount:.2f}",
            "checkout_receipt",
            receipt_intent=intent_id,
        )
    if cmd == "checkout":
        await chat.move("awaiting_confirmation")
        details = CheckoutDetails.model_validate(ctx.get("details", {}))
        try:
            intent, _ = await prepare_checkout(chat.db, chat.thread, chat.sender, details=details)
        except HTTPException as e:
            if e.detail != "WHATSAPP_DELIVERY_ADDRESS_REQUIRED":
                raise
            return await detail_menu(chat, details, "need_address")
        return await render_review(chat, intent, details)
    if cmd == "edit_details":
        return await detail_menu(chat, CheckoutDetails.model_validate(ctx.get("details", {})))
    if cmd == "field":
        await chat.move("checkout_field")
        await chat.token("checkout_fields", ctx)
        return chat.say(
            chat.t(ctx["field"])
            + "\n"
            + chat.t("field_prompt")
            + ("\n" + chat.t("future_date") if ctx["field"] == "requested_delivery_date" else "")
        )
    if cmd is None and chat.thread.state == "checkout_field" and inbound["type"] == "text":
        pending = await resolve_pending_action(
            chat.db, chat.thread, chat.sender, purpose="checkout_fields"
        )
        field = pending.context["field"]
        data = {**pending.context.get("details", {}), field: None if value == "—" else value}
        try:
            details = CheckoutDetails.model_validate(data)
        except ValidationError:
            return chat.say(chat.t(field) + "\n" + chat.t("field_prompt"))
        if (
            details.requested_delivery_date
            and details.requested_delivery_date < datetime.now(ZoneInfo("Asia/Colombo")).date()
        ):
            return chat.say(chat.t("future_date"))
        consume_action(pending)
        return await detail_menu(chat, details)
    return None

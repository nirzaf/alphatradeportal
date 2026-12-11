"""Shared draft operations; every effect binds the version the sender actually reviewed."""

import hashlib
import re

from fastapi import HTTPException

from app.modules.buyers.public import (
    DraftCartMutation,
    preview_draft_quantity,
    read_draft_cart,
    write_draft_cart,
)
from app.modules.catalog.public import (
    PriceQuoteIn,
    buyer_product_names,
    lock_pricing_context,
    quote_buyer_commerce,
)

from .actions import consume_action, resolve_pending_action
from .messages import portal_origin
from .qualification import flow_checkout_available


def review_hash(cart):
    return hashlib.sha256(cart.model_dump_json(exclude={"updated_at"}).encode()).hexdigest()


def quote_request(items):
    return PriceQuoteIn.model_validate(
        {"items": [{"product_id": str(id_), "quantity": q} for id_, q in items.items()]}
    )


async def write_items(chat, grant, version, items):
    # Includes clear: keep pricing-before-Buyer order for every channel mutation.
    await lock_pricing_context(chat.db, shared=True)
    if items:
        await quote_buyer_commerce(chat.db, grant, quote_request(items))
    body = DraftCartMutation.model_validate(
        {
            "expectedVersion": version,
            "items": [{"productId": i, "quantity": q} for i, q in items.items()],
        }
    )
    return await write_draft_cart(chat.db, grant.buyer.id, body, authority=grant)


def quote_line(chat, name, q, unit, pieces, price, total):
    return f"{name}: {q} × {unit} ({pieces} {chat.t('pieces')}) × LKR {price:.2f} = LKR {total:.2f}"


async def cart_view(chat, grant, cart, page=1):
    await chat.move("cart")
    version = {"cart_version": cart.version}
    if cart.notices:
        names = await buyer_product_names(
            chat.db, grant, [n.product_id for n in cart.notices], chat.thread.locale
        )
        lines = [
            f"{names.get(n.product_id, '#' + str(n.product_id))}: {n.requested_quantity} → {n.quantity or '—'}"
            for n in cart.notices
        ]
        body = "\n".join([chat.t("changes"), *lines])
        if len(body) > 1024:
            return chat.say(chat.t("portal") + "\n" + portal_origin(chat.config))
        return await chat.choices(
            body,
            [
                (
                    "normalize_cart",
                    chat.t("apply_changes"),
                    {**version, "review_hash": review_hash(cart)},
                ),
                *chat.options("menu"),
            ],
        )
    if not cart.items:
        return await chat.choices(chat.t("empty_cart"), chat.options("browse", "menu"))
    items = {item.product_id: item.quantity for item in cart.items}
    try:
        quote = await quote_buyer_commerce(chat.db, grant, quote_request(items))
    except HTTPException as e:
        if (
            e.status_code != 404
            or not isinstance(e.detail, dict)
            or e.detail.get("code") != "PRODUCT_NOT_FOUND"
        ):
            raise
        return await chat.choices(
            chat.t("no_products"),
            [("clear", chat.t("clear"), version), *chat.options("browse", "menu")],
        )
    if quote.next_offer_boundary_at:
        chat.expires = min(chat.expires, quote.next_offer_boundary_at)
    # Four lines leave room for full prices, navigation and cart-level actions.
    shown = quote.items[(page - 1) * 4 : page * 4]
    if not shown:
        raise HTTPException(409, "WA_ACTION_STALE")
    names = await buyer_product_names(
        chat.db, grant, [int(item.product_id) for item in shown], chat.thread.locale
    )
    lines, options = [], []
    for line in shown:
        id_ = int(line.product_id)
        if id_ not in names:
            raise HTTPException(409, "WHATSAPP_CART_REVIEW_REQUIRED")
        lines.append(
            quote_line(
                chat,
                names[id_][:70],
                line.quantity,
                line.custom_unit_label or line.price_unit,
                line.pieces_per_unit,
                line.effective_price,
                line.line_total,
            )
        )
        options.append(("edit_line", names[id_], {**version, "product_id": id_}))
    lines.append(f"{chat.t('total')}: LKR {quote.total:.2f}")
    options.extend([("clear", chat.t("clear"), version), *chat.options("checkout", "browse")])
    if len(cart.items) <= 10 and flow_checkout_available(chat.config):
        options.append(("start_flow", chat.t("flow"), version))
    if page > 1:
        options.append(("cart", chat.t("back"), {**version, "page": page - 1}))
    if page * 4 < len(items):
        options.append(("cart", chat.t("next"), {**version, "page": page + 1}))
    return await chat.choices("\n".join(lines), options)


async def cart_command(chat, cmd, ctx, inbound, value):
    quantity_input = cmd is None and chat.thread.state == "quantity" and inbound["type"] == "text"
    if not quantity_input and cmd not in {
        "cart",
        "edit_line",
        "set",
        "remove",
        "clear",
        "clear_confirm",
        "normalize_cart",
        "use_quantity",
    }:
        return None
    pending = None
    if quantity_input:
        pending = await resolve_pending_action(
            chat.db, chat.thread, chat.sender, purpose="set_quantity"
        )
        ctx = pending.context
        if not re.fullmatch(r"[1-9][0-9]{0,5}", value) or int(value) > 100000:
            return chat.say(chat.t("quantity"))
    grant = await chat.grant()
    cart = await read_draft_cart(chat.db, grant.buyer.id)
    if "cart_version" in ctx and cart.version != ctx["cart_version"]:
        # Fresh controls after a known conflict; never retry the requested write.
        return await cart_view(chat, grant, cart)
    if cmd == "cart":
        return await cart_view(chat, grant, cart, ctx.get("page", 1))
    if cmd == "clear":
        await chat.move("cart")
        return await chat.choices(
            chat.t("clear_review"),
            [("clear_confirm", chat.t("clear"), ctx), ("cart", chat.t("cancel"), {})],
            buttons=True,
        )
    items = {i.product_id: i.quantity for i in cart.items}
    if cmd == "clear_confirm":
        items = {}
    elif cmd == "normalize_cart":
        if review_hash(cart) != ctx.get("review_hash"):
            return await cart_view(chat, grant, cart)
    elif cart.notices:
        return await cart_view(chat, grant, cart)
    elif quantity_input or cmd == "use_quantity":
        id_ = ctx.get("product_id")
        if not id_ or "cart_version" not in ctx or id_ not in items and len(items) >= 100:
            raise HTTPException(409, "WA_ACTION_STALE")
        requested = int(value) if quantity_input else ctx["quantity"]
        # Pricing fence precedes the Buyer lock, including when the active web
        # draft has been changed. Never quote or name a hidden product.
        await lock_pricing_context(chat.db, shared=True)
        names = await buyer_product_names(chat.db, grant, [id_], chat.thread.locale)
        if id_ not in names:
            raise HTTPException(404, "PRODUCT_NOT_FOUND")
        proposed = await preview_draft_quantity(chat.db, grant, product_id=id_, quantity=requested)
        if proposed is None:
            raise HTTPException(422, "INSUFFICIENT_STOCK")
        if proposed != requested:
            await chat.move("cart")
            return await chat.choices(
                f"{chat.t('changes')}\n{names[id_]}: {requested} → {proposed}",
                [
                    ("use_quantity", chat.t("apply_changes"), {**ctx, "quantity": proposed}),
                    *chat.options("cart"),
                ],
            )
        items[id_] = requested
    elif ctx.get("product_id") not in items:
        raise HTTPException(409, "WA_ACTION_STALE")
    elif cmd == "edit_line":
        await chat.move("product")
        return await chat.choices(
            chat.t("edit_line"),
            [
                ("set", chat.t("set"), ctx),
                ("remove", chat.t("remove"), ctx),
                ("cart", chat.t("back"), {}),
            ],
            buttons=True,
        )
    elif cmd == "set":
        await chat.move("quantity")
        await chat.token("set_quantity", ctx)
        return chat.say(chat.t("quantity"))
    elif cmd == "remove":
        del items[ctx["product_id"]]
    else:
        raise HTTPException(409, "WA_ACTION_STALE")
    try:
        updated = await write_items(chat, grant, ctx["cart_version"], items)
    except HTTPException as error:
        if isinstance(error.detail, dict) and error.detail.get("code") == "DRAFT_VERSION_CONFLICT":
            fresh = await read_draft_cart(chat.db, grant.buyer.id)
            return await cart_view(chat, grant, fresh)
        raise
    if pending:
        consume_action(pending)
    return await cart_view(chat, grant, updated)

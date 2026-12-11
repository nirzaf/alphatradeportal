"""Render only authorized Buyer catalog projections, with ephemeral server-owned cursors."""

from app.modules.buyers.public import read_draft_cart
from app.modules.catalog.public import (
    read_buyer_catalog,
    read_buyer_catalog_product,
    read_buyer_categories,
)

from .provider import _payload
from .schemas import ImageMessage


def paging(chat, purpose, ctx, next_cursor):
    history = ctx.get("previous", [])
    base = {k: v for k, v in ctx.items() if k not in ("previous", "cursor")}
    options = []
    if history:
        previous = {**base, "previous": history[:-1]}
        if history[-1] != "start":
            previous["cursor"] = history[-1]
        options.append((purpose, chat.t("back"), previous))
    if next_cursor:
        # At the bounded history floor Back restarts at page one.
        chain = history + [ctx.get("cursor", "start")]
        options.append(
            (
                purpose,
                chat.t("next"),
                {
                    **base,
                    "cursor": str(next_cursor),
                    "previous": chain if len(chain) <= 6 else ["start", *chain[-5:]],
                },
            )
        )
    return options


async def categories(chat, ctx):
    grant = await chat.grant()
    parent, rows, more = await read_buyer_categories(
        chat.db, grant, parent_id=ctx.get("category_id"), after=int(ctx.get("cursor", 0))
    )
    base = {"category_id": parent["id"]} if parent else {}
    if parent and not rows and not ctx.get("cursor"):
        return await products(chat, base)
    await chat.move("categories")
    options = [("products", chat.t("products"), base)]
    for row in rows:
        name = (row["localized"] or {}).get(chat.thread.locale) or row["name"]
        options.append(("categories", name, {"category_id": row["id"]}))
    options += paging(chat, "categories", ctx, rows[-1]["id"] if more else None)
    return await chat.choices(chat.t("categories"), options)


async def products(chat, ctx):
    grant = await chat.grant()
    category = None
    if ctx.get("category_id"):
        category, _, _ = await read_buyer_categories(chat.db, grant, parent_id=ctx["category_id"])
    page = await read_buyer_catalog(
        chat.db,
        grant,
        search=ctx.get("search"),
        cursor=ctx.get("cursor"),
        category=category["name"] if category else None,
    )
    await chat.move("products")
    options = [
        (
            "view_product",
            ((product.localized or {}).get(chat.thread.locale, {}).get("name") or product.name),
            {"product_id": int(product.id)},
        )
        for product in page.products
    ]
    options += paging(chat, "products", ctx, page.nextCursor)
    if not options:
        return await chat.choices(
            chat.t("no_products"), chat.options("categories", "search", "menu")
        )
    if len(options) < 8 and not ctx.get("cursor"):
        options.append(("categories", chat.t("categories"), {}))
    return await chat.choices(chat.t("products"), options)


async def product(chat, ctx):
    grant = await chat.grant()
    item = await read_buyer_catalog_product(chat.db, grant, ctx["product_id"])
    cart = await read_draft_cart(chat.db, grant.buyer.id)
    name = (item.get("localized") or {}).get(chat.thread.locale, {}).get("name") or item["name"]
    unit = item.get("customUnitLabel") or item["priceUnit"]
    stock = chat.t("available" if item["inStock"] else "unavailable")
    if item.get("showStockToBuyers") and item.get("stock") is not None:
        stock += f": {item['stock']}"
    if item.get("nextOfferBoundaryAt"):
        chat.expires = min(chat.expires, item["nextOfferBoundaryAt"])
    body = f"{name}\n{chat.t('listed')}: LKR {item['price']:.2f} / {unit} ({item['piecesPerUnit']} {chat.t('pieces')})\n{chat.t('limits')}: {item['min']} / {item['increment']} / {item.get('maxQuantity') or '—'}\n{stock}\n{chat.t('quantity')}"
    await chat.move("quantity")
    await chat.token("set_quantity", {"product_id": int(item["id"]), "cart_version": cart.version})
    image = item.get("image")
    if image and len(image) <= 2048 and len(body) <= 1024:
        message = ImageMessage(link=image, caption=body)
        if _payload(message, chat.config) is not None:
            from .conversation import Reply

            return Reply(message, chat.expires)
    return chat.say(body)


async def catalog_command(chat, cmd, ctx, inbound, value):
    if cmd == "categories":
        return await categories(chat, ctx)
    if cmd in ("products", "browse"):
        return await products(chat, ctx)
    if cmd == "view_product":
        return await product(chat, ctx)
    if cmd == "search":
        await chat.grant()
        await chat.move("search")
        await chat.token("search_input")
        return chat.say(chat.t("search_input"))
    if cmd is None and chat.thread.state == "search" and inbound["type"] == "text":
        from .actions import consume_action, resolve_pending_action

        pending = await resolve_pending_action(
            chat.db, chat.thread, chat.sender, purpose="search_input"
        )
        if not 1 <= len(value) <= 80 or any(ord(c) < 32 for c in value):
            return chat.say(chat.t("search_input"))
        consume_action(pending)
        return await products(chat, {"search": value})
    return None

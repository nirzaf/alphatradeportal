"""Bounded owned references from the orders façade; never signed invoice links."""

import re

from fastapi import HTTPException

from app.modules.orders.public import read_channel_order_page, read_channel_order_tracking

from .messages import portal_origin, tracking_text


async def tracking_command(chat, cmd, ctx, inbound, value):
    if cmd is None and inbound["type"] == "text":
        prefix, _, candidate = value.partition(" ")
        if prefix.casefold() in {"track", "கண்காணி", "ලුහුබඳින්න"} or chat.thread.state == "order_lookup":
            cmd = "order_detail"
            ctx = {
                "order_number": candidate.upper()
                if prefix.casefold() in {"track", "கண்காணி", "ලුහුබඳින්න"}
                else value.upper()
            }
    if cmd not in {"order_detail", "orders"}:
        return None
    grant = await chat.grant()
    await chat.move("order_lookup")
    origin = portal_origin(chat.config)
    portal = origin + "/?view=buyer&buyerSection=orders" if origin else ""
    if cmd == "order_detail":
        number = ctx.get("order_number", "")
        rows = []
        if re.fullmatch(r"AT-[A-F0-9]{10}", number):
            try:
                rows = await read_channel_order_tracking(chat.db, grant, number)
            except HTTPException as e:
                if e.status_code != 404 or e.detail != "Order not found":
                    raise
        if rows and portal:
            portal += "&buyerOrder=" + rows[0][0]
        return await chat.choices(
            tracking_text(chat.thread.locale, rows, portal), chat.options("orders", "menu")
        )
    page = ctx.get("page", 1)
    rows, nxt = await read_channel_order_page(chat.db, grant, page)
    options: list[tuple[str, str, dict]] = [
        ("order_detail", number, {"order_number": number}) for number, _, _ in rows
    ]
    if page > 1:
        options.append(("orders", chat.t("back"), {"page": page - 1}))
    if nxt:
        options.append(("orders", chat.t("next"), {"page": nxt}))
    return await chat.choices(
        tracking_text(chat.thread.locale, rows, portal), options or chat.options("menu")
    )

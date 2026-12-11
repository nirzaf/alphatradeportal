"""Finite catalog entry commands and sender-scoped interactive product selection."""

import hashlib
import re
import secrets
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select

from app.modules.buyers.public import DraftCartMutation, read_draft_cart, write_draft_cart
from app.modules.catalog.public import (
    quote_buyer_commerce,
    read_buyer_catalog,
    read_buyer_catalog_product,
)

from .authority import linked_buyer_authority
from .models import WhatsAppAction
from .schemas import ListMessage, ListRow, TextMessage

_BROWSE = {
    "en": (
        "browse",
        "search",
        "Browse products",
        "Choose product",
        "No matching products.",
        "Minimum",
    ),
    "ta": ("பட்டியல்", "தேடு", "பொருட்களைப் பார்க்கவும்", "பொருளைத் தேர்வு", "பொருட்கள் இல்லை.", "குறைந்தபட்சம்"),
    "si": ("නාමාවලිය", "සොයන්න", "නිෂ්පාදන බලන්න", "තෝරන්න", "ගැළපෙන නිෂ්පාදන නැත.", "අවමය"),
}
_CART = {
    "en": (
        "Cart",
        "Enter the quantity as a whole number.",
        "Cart updated. Send Checkout to review.",
        "Could not change the cart. Browse again to review the current quantity rules and cart.",
    ),
    "ta": (
        "கூடை",
        "அளவை முழு எண்ணாக உள்ளிடவும்.",
        "கூடை புதுப்பிக்கப்பட்டது. மதிப்பாய்வு செய்ய ஆர்டர் மதிப்பாய்வு என்று அனுப்பவும்.",
        "கூடையை மாற்ற முடியவில்லை. தற்போதைய அளவு விதிகளையும் கூடையையும் மீண்டும் பார்க்கவும்.",
    ),
    "si": (
        "කාට් එක",
        "ප්‍රමාණය පූර්ණ සංඛ්‍යාවක් ලෙස ඇතුළත් කරන්න.",
        "කාට් එක යාවත්කාලීන විය. සමාලෝචනය සඳහා ඇණවුම සමාලෝචනය යවන්න.",
        "කාට් එක වෙනස් කළ නොහැකි විය. වත්මන් ප්‍රමාණ නීති සහ කාට් එක නැවත බලන්න.",
    ),
}


async def _apply_quantity(db, conversation, sender, quantity, expiry):
    _, prompt, saved, changed = _CART[conversation.locale]
    if not re.fullmatch(r"[1-9][0-9]{0,5}", quantity) or int(quantity) > 100000:
        return TextMessage(body=prompt), expiry
    action = await db.scalar(
        select(WhatsAppAction)
        .where(
            WhatsAppAction.conversation_id == conversation.id,
            WhatsAppAction.conversation_version == conversation.version,
            WhatsAppAction.purpose == "set_quantity",
            WhatsAppAction.consumed_at.is_(None),
            WhatsAppAction.expires_at > datetime.now(UTC),
        )
        .with_for_update()
    )
    if action is None or action.target_id is None:
        return TextMessage(body=changed), expiry
    product_id, version = map(int, action.target_id.split(":"))
    grant = await linked_buyer_authority(db, conversation, sender, lock=True)
    cart = await read_draft_cart(db, grant.buyer.id)
    if cart.version != version or cart.notices:
        return TextMessage(body=changed), expiry
    items = {item.product_id: item.quantity for item in cart.items}
    if product_id not in items and len(items) >= 100:
        return TextMessage(body=changed), expiry
    items[product_id] = int(quantity)
    try:
        async with db.begin_nested():
            await quote_buyer_commerce(
                db,
                grant,
                [
                    {"product_id": str(product), "quantity": amount}
                    for product, amount in items.items()
                ],
            )
            await write_draft_cart(
                db,
                grant.buyer.id,
                DraftCartMutation.model_validate(
                    {
                        "expectedVersion": version,
                        "items": [
                            {"productId": product, "quantity": amount}
                            for product, amount in items.items()
                        ],
                    }
                ),
                authority=grant,
            )
    except HTTPException:
        return TextMessage(body=changed), expiry
    action.consumed_at = datetime.now(UTC)
    conversation.state = "cart"
    conversation.version += 1
    return TextMessage(body=saved), expiry


async def catalog_reply(db, conversation, inbound):
    browse, search, title, choose, empty, minimum = _BROWSE[conversation.locale]
    value = inbound.get("value", "")
    command = value.strip()
    expiry = datetime.now(UTC) + timedelta(minutes=5)
    if inbound["type"] == "text":
        searching = conversation.state == "products" and command.casefold().startswith(search + " ")
        if command.casefold() != browse and not searching:
            if conversation.state == "quantity" and command.isdecimal():
                return await _apply_quantity(db, conversation, inbound["sender"], command, expiry)
            return None
        term = command[len(search) + 1 :].strip() if searching else None
        if term is not None and not 1 <= len(term) <= 80:
            return None
        grant = await linked_buyer_authority(db, conversation, inbound["sender"], lock=True)
        page = await read_buyer_catalog(db, grant, search=term)
        conversation.state = "products"
        conversation.version += 1
        rows = []
        for product in page.products:
            token = secrets.token_urlsafe(32)
            db.add(
                WhatsAppAction(
                    action_hash=hashlib.sha256(token.encode()).hexdigest(),
                    conversation_id=conversation.id,
                    conversation_version=conversation.version,
                    purpose="view_product",
                    target_id=str(product.id),
                    expires_at=expiry,
                )
            )
            localized = (product.localized or {}).get(conversation.locale, {})
            rows.append(ListRow(id=token, title=(localized.get("name") or product.name)[:24]))
        if not rows:
            return TextMessage(body=empty), expiry
        return ListMessage(body=title, button=choose, title=title, rows=tuple(rows)), expiry
    if inbound["type"] != "action" or conversation.state != "products":
        return None
    action = await db.get(WhatsAppAction, hashlib.sha256(value.encode()).hexdigest())
    if (
        action is None
        or action.conversation_id != conversation.id
        or action.conversation_version != conversation.version
        or action.purpose != "view_product"
        or action.expires_at <= datetime.now(UTC)
        or not re.fullmatch(r"[1-9][0-9]{0,18}", action.target_id or "")
    ):
        return None
    grant = await linked_buyer_authority(db, conversation, inbound["sender"], lock=True)
    try:
        product = await read_buyer_catalog_product(db, grant, int(action.target_id))
    except HTTPException as error:
        if error.status_code == 404:
            return TextMessage(body=empty), expiry
        raise
    localized = (product.get("localized") or {}).get(conversation.locale, {})
    name = localized.get("name") or product["name"]
    unit = product.get("customUnitLabel") or product["priceUnit"]
    price = f"LKR {product['price']:.2f} / {unit}"
    cart = await read_draft_cart(db, grant.buyer.id)
    conversation.state = "quantity"
    conversation.version += 1
    db.add(
        WhatsAppAction(
            action_hash=hashlib.sha256(secrets.token_bytes(32)).hexdigest(),
            conversation_id=conversation.id,
            conversation_version=conversation.version,
            purpose="set_quantity",
            target_id=f"{product['id']}:{cart.version}",
            expires_at=expiry,
        )
    )
    _, prompt, _, _ = _CART[conversation.locale]
    body = f"{name}\n{price}\n{minimum}: {product['min']}\n{prompt}"
    return TextMessage(body=body), expiry

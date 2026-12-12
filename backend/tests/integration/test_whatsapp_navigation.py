"""Provider-free chat commands over the real Buyer grant and shared PostgreSQL owners."""

import pytest
from app.modules.whatsapp.conversation import Chat
from app.modules.whatsapp.messages import error_key, text, validate_public_reply
from app.modules.whatsapp.models import WhatsAppConversation
from app.platform.database.database import async_session
from app.platform.settings.config import settings

from . import test_whatsapp_authority as channel_fixture

PHONE = channel_fixture.PHONE
channel = channel_fixture.channel

pytestmark = pytest.mark.integration


async def send(conversation_id, value, kind="text"):
    async with async_session.begin() as db:
        row = await db.get(WhatsAppConversation, conversation_id, with_for_update=True)
        chat = Chat(db, row, PHONE, settings)
        return await chat.route({"type": kind, "value": value, "sender": PHONE})


@pytest.mark.parametrize("locale", ["en", "ta", "si"])
async def test_menu_language_unknown_unlink_and_public_recovery(channel, locale):
    reply = await send(channel.conversation, "Hi")
    assert reply.scope == "service"
    assert [r.title for r in reply.message.rows] == ["Browse", "My orders", "Cart", "More options"]
    more = await send(channel.conversation, reply.message.rows[-1].id, "action")
    language = next(r for r in more.message.rows if r.title == "Language")
    locales = await send(channel.conversation, language.id, "action")
    assert locales.scope == "public_menu"
    localized = await send(
        channel.conversation, locales.message.rows[["en", "ta", "si"].index(locale)].id, "action"
    )
    assert localized.message.body == text(locale, "welcome")
    assert (await send(channel.conversation, "yes")).message.body == text(locale, "guidance")
    assert (await send(channel.conversation, text(locale, "unlink"))).scope == "opt_out_ack"
    public = await send(channel.conversation, text(locale, "menu"))
    assert public.scope == "public_menu"
    async with async_session() as db:
        thread = await db.get(WhatsAppConversation, channel.conversation)
        assert validate_public_reply(thread, public.message, settings)
        assert not validate_public_reply(thread, localized.message, settings)
    handover = await send(channel.conversation, public.message.rows[2].id, "action")
    assert handover.scope == "handover_ack"
    async with async_session() as db:
        thread = await db.get(WhatsAppConversation, channel.conversation)
        assert thread.human_mode and thread.state == "human" and thread.assignee_id is None
    for code in (
        "WA_ACTION_STALE",
        "WA_ACTION_EXPIRED",
        "WHATSAPP_LINK_UNAVAILABLE",
        "DRAFT_VERSION_CONFLICT",
        "PRODUCT_NOT_FOUND",
        "PRICE_CHANGED",
        "QUANTITY_INVALID",
        "INSUFFICIENT_STOCK",
        "BUYER_MAINTENANCE_MODE",
        "WA_SERVICE_WINDOW_CLOSED",
        "WA_UNKNOWN_OUTCOME",
    ):
        assert text(locale, error_key({"code": code}))


async def test_catalog_paging_hierarchy_search_and_safe_image(channel, monkeypatch):
    from sqlalchemy import text as sql

    monkeypatch.setattr(settings, "base_domain", "buyer.test")
    async with async_session.begin() as db:
        await db.execute(
            sql(
                """INSERT INTO product_categories(name,sort_order,active) VALUES ('Tree',3,true),('Hidden',4,false)"""
            )
        )
        await db.execute(
            sql(
                """INSERT INTO product_categories(name,sort_order,active,parent_id) SELECT 'Leaf',1,true,id FROM product_categories WHERE name='Tree'"""
            )
        )
        await db.execute(
            sql(
                """INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active,image_url) SELECT 'Page'||i,'Page'||i,'Leaf','','',11,10,0,1,1,i,true,'https://cdn.buyer.test/products/page.png' FROM generate_series(1,11) i"""
            )
        )
    cats = await send(channel.conversation, "Categories")
    assert "Hidden" not in [r.title for r in cats.message.rows]
    tree = await send(
        channel.conversation, next(r.id for r in cats.message.rows if r.title == "Tree"), "action"
    )
    page = await send(
        channel.conversation, next(r.id for r in tree.message.rows if r.title == "Leaf"), "action"
    )
    assert 8 == len([r for r in page.message.rows if r.title.startswith("Page")])
    nxt = await send(
        channel.conversation, next(r.id for r in page.message.rows if r.title == "Next"), "action"
    )
    assert len([r for r in nxt.message.rows if r.title.startswith("Page")]) == 3
    back = await send(
        channel.conversation, next(r.id for r in nxt.message.rows if r.title == "Back"), "action"
    )
    assert [r.title for r in back.message.rows] == [r.title for r in page.message.rows]
    await send(channel.conversation, "Search")
    assert (await send(channel.conversation, "x" * 81)).message.body == text("en", "search_input")
    search = await send(channel.conversation, "Page11")
    detail = await send(channel.conversation, search.message.rows[0].id, "action")
    assert detail.message.kind == "image" and "LKR 11.00" in detail.message.caption
    assert "Available: 10" not in detail.message.caption
    async with async_session.begin() as db:
        await db.execute(
            sql("UPDATE products SET image_url='https://outside.test/image' WHERE sku='Page11'")
        )
    await send(channel.conversation, "Search")
    match = await send(channel.conversation, "Page11")
    assert (
        await send(channel.conversation, match.message.rows[0].id, "action")
    ).message.kind == "text"


async def test_shared_cart_set_edit_remove_clear_and_web_conflict(channel):
    from app.modules.buyers.public import DraftCartMutation, read_draft_cart, write_draft_cart
    from fastapi import HTTPException

    async def click(reply, label):
        rows = reply.message.rows if reply.message.kind == "list" else reply.message.buttons
        return await send(
            channel.conversation, next(r.id for r in rows if r.title == label), "action"
        )

    async def select_product():
        return await click(await send(channel.conversation, "Browse"), "Integration Tea")

    await select_product()
    assert (await send(channel.conversation, "000")).message.body == text("en", "quantity")
    cart = await send(channel.conversation, "3")
    assert "LKR 300.00" in cart.message.body
    edit = await click(cart, "Integration Tea")
    await click(edit, "Set quantity")
    async with async_session.begin() as db:
        actual = await read_draft_cart(db, channel.buyer.id)
        assert actual.items[0].quantity == 3
        await write_draft_cart(
            db,
            channel.buyer.id,
            DraftCartMutation.model_validate(
                {
                    "expectedVersion": actual.version,
                    "items": [{"productId": actual.items[0].product_id, "quantity": 4}],
                }
            ),
        )
    fresh = await send(channel.conversation, "5")
    assert "LKR 400.00" in fresh.message.body
    empty = await click(await click(fresh, "Integration Tea"), "Remove line")
    assert empty.message.body == text("en", "empty_cart")
    await select_product()
    cart = await send(channel.conversation, "2")
    clear = await click(cart, "Clear cart")
    assert "LKR 200.00" in (await click(clear, "Cancel")).message.body
    with pytest.raises(HTTPException):
        await click(clear, "Clear cart")
    clear = await click(await send(channel.conversation, "Cart"), "Clear cart")
    await click(clear, "Clear cart")
    async with async_session() as db:
        assert not (await read_draft_cart(db, channel.buyer.id)).items


async def click(channel, reply, label):
    rows = reply.message.rows if reply.message.kind == "list" else reply.message.buttons
    return await send(channel.conversation, next(r.id for r in rows if r.title == label), "action")


async def test_checkout_private_field_limits_review_and_cancel(channel):
    from sqlalchemy import text as sql

    async with async_session.begin() as db:
        await db.execute(
            sql("UPDATE portal_users SET street_address='Fixture' WHERE id=:id"),
            {"id": channel.buyer.id},
        )
    await click(channel, await send(channel.conversation, "Browse"), "Integration Tea")
    await send(channel.conversation, "2")
    defaults = await send(channel.conversation, "Checkout")
    assert defaults.message.body.count("(profile)") == 2
    menu = await click(channel, defaults, "Edit details")
    for field, value in [
        ("Delivery address", "Shipping replacement"),
        ("Billing address", "Billing replacement"),
        ("PO reference", "PO-9"),
        ("Payment terms", "on delivery"),
        ("Delivery date", "2099-01-02"),
        ("Notes", "Short private note"),
    ]:
        await click(channel, menu, field)
        if field == "PO reference":
            assert (await send(channel.conversation, "z" * 81)).message.kind == "text"
        if field == "Delivery date":
            assert (await send(channel.conversation, "2020-01-01")).message.body == text(
                "en", "future_date"
            )
        menu = await send(channel.conversation, value)
    review = await click(channel, menu, "Checkout")
    assert all(
        fragment in review.message.body
        for fragment in (
            "Integration Tea",
            "2 × each",
            "LKR 200.00",
            "(entered)",
            "Shipping replacement",
            "Billing replacement",
            "PO-9",
            "on delivery",
            "2099-01-02",
            "Short private note",
        )
    )
    menu = await click(channel, review, "Edit details")
    await click(channel, menu, "Notes")
    menu = await send(channel.conversation, "z" * 1000)
    fallback = await click(channel, menu, "Checkout")
    assert (
        fallback.message.body.startswith(text("en", "portal")) and fallback.message.kind == "text"
    )
    async with async_session() as db:
        assert not await db.scalar(sql("SELECT count(*) FROM orders"))
        assert not await db.scalar(
            sql(
                "SELECT count(*) FROM whatsapp_checkout_intents WHERE snapshot_ciphertext IS NOT NULL"
            )
        )
        assert (
            await db.scalar(
                sql("SELECT street_address FROM portal_users WHERE id=:id"),
                {"id": channel.buyer.id},
            )
            == "Fixture"
        )
        assert not await db.scalar(
            sql(
                "SELECT count(*) FROM whatsapp_actions WHERE purpose='confirm_checkout' AND consumed_at IS NULL"
            )
        )


async def test_order_tracking_pages_and_foreign_denial(channel, monkeypatch):
    from sqlalchemy import text as sql

    monkeypatch.setattr(settings, "base_domain", "buyer.test")
    monkeypatch.setattr(settings, "buyer_base_url", "https://buyer.test")
    async with async_session.begin() as db:
        await db.execute(
            sql(
                """INSERT INTO orders(order_number,buyer_id,status,total_amount,item_count) SELECT 'AT-'||LPAD(i::text,10,'0'),:id,'submitted',200,2 FROM generate_series(1,9)i"""
            ),
            {"id": channel.buyer.id},
        )
        await db.execute(
            sql(
                """INSERT INTO orders(order_number,buyer_id,status,total_amount,item_count) SELECT 'AT-1111111111',id,'submitted',200,2 FROM portal_users WHERE auth_user_id='integration-suspended'"""
            )
        )
    page = await send(channel.conversation, "My orders")
    nxt = await click(channel, page, "Next")
    assert len(nxt.message.rows) == 2
    back = await click(channel, nxt, "Back")
    number = back.message.rows[0].title
    async with async_session.begin() as db:
        await db.execute(
            sql("UPDATE orders SET status='approved' WHERE order_number=:n"), {"n": number}
        )
    detail = await click(channel, back, number)
    assert (
        "Approved" in detail.message.body
        and "https://buyer.test/?view=buyer&buyerSection=orders&buyerOrder=" + number
        in detail.message.body
    )
    missing = await send(channel.conversation, "Track AT-8888888888")
    for reference in ("AT-1111111111", "garbage"):
        assert (
            await send(channel.conversation, "Track " + reference)
        ).message.body == missing.message.body


async def test_explicit_normalization_and_no_hidden_quantity_quote(channel):
    from app.modules.buyers.public import read_draft_cart
    from fastapi import HTTPException
    from sqlalchemy import text as sql

    async with async_session.begin() as db:
        await db.execute(
            sql("UPDATE products SET minimum_order=3, order_increment=2,max_quantity=7")
        )
    await click(channel, await send(channel.conversation, "Browse"), "Integration Tea")
    proposed = await send(channel.conversation, "4")
    assert "4 → 5" in proposed.message.body
    async with async_session() as db:
        assert (await read_draft_cart(db, channel.buyer.id)).version == 0
    saved = await click(channel, proposed, "Accept changes")
    assert "LKR 500.00" in saved.message.body
    async with async_session.begin() as db:
        await db.execute(sql("UPDATE products SET max_quantity=3"))
    adj = await send(channel.conversation, "Cart")
    assert "5 → 3" in adj.message.body
    await click(channel, adj, "Accept changes")
    await click(channel, await send(channel.conversation, "Browse"), "Integration Tea")
    async with async_session.begin() as db:
        await db.execute(
            sql("UPDATE product_categories SET active=false WHERE name='GENERAL HOUSEHOLDS'")
        )
    with pytest.raises(HTTPException, match="PRODUCT_NOT_FOUND"):
        await send(channel.conversation, "6")
    async with async_session() as db:
        assert (await read_draft_cart(db, channel.buyer.id)).version == 2
        assert await db.scalar(sql("SELECT reserved_stock FROM products LIMIT 1")) == 0


async def test_buyer_web_channel_price_parity_and_offer_boundary(channel):
    from datetime import UTC, datetime, timedelta
    from decimal import Decimal

    from app.modules.whatsapp.models import WhatsAppCheckoutIntent
    from sqlalchemy import select
    from sqlalchemy import text as sql

    from .test_internal_context_pricing import category, rule

    async with async_session.begin() as db:
        admin = await db.scalar(
            sql("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        cat = await category(db, admin)
        await db.execute(
            sql(
                "INSERT INTO buyer_price_categories(buyer_id,category_id,changed_by) VALUES(:b,:c,:a)"
            ),
            {"b": channel.buyer.id, "c": cat, "a": admin},
        )
        await rule(db, admin, buyer_id=channel.buyer.id, qty=2, price=Decimal("80.00"))
        await rule(db, admin, category_id=cat, qty=4, price=Decimal("70.00"))
        boundary = datetime.now(UTC) + timedelta(minutes=2)
        await db.execute(
            sql(
                "UPDATE products SET offer_price=90,offer_starts_at=now()-interval '1 hour',offer_ends_at=:end"
            ),
            {"end": boundary},
        )
        await db.execute(
            sql("UPDATE portal_users SET street_address='Fixture' WHERE id=:id"),
            {"id": channel.buyer.id},
        )
    for q, expected in [("1", "90"), ("2", "160"), ("4", "280")]:
        listed = await click(channel, await send(channel.conversation, "Browse"), "Integration Tea")
        assert "LKR 90.00" in listed.message.body and "rule" not in listed.message.body
        cart = await send(channel.conversation, q)
        assert f"Total: LKR {expected}.00" in cart.message.body
    review = await send(channel.conversation, "Checkout")
    assert "LKR 280.00" in review.message.body
    async with async_session.begin() as db:
        intent = (await db.scalars(select(WhatsAppCheckoutIntent))).one()
        assert intent.expires_at <= boundary
        assert await db.scalar(sql("SELECT reserved_stock FROM products LIMIT 1")) == 0


async def test_public_navigation_and_human_boundaries_via_fake_transport(channel):
    from datetime import UTC, datetime
    from uuid import uuid4

    import httpx
    from app.modules.whatsapp import dispatch, events, worker
    from app.modules.whatsapp.models import WhatsAppMessage, WhatsAppOutbox
    from app.modules.whatsapp.provider import WhatsAppProviderClient
    from sqlalchemy import func, select

    async def deliver(kind, value=None):
        identity = uuid4().hex
        event = events.InboundEvent(
            "message",
            identity,
            datetime.now(UTC),
            {
                "id": "wamid." + identity,
                "sender": PHONE,
                "type": kind,
                **({"value": value} if value else {}),
            },
        )
        async with async_session.begin() as db:
            await events.store_inbound_events(db, "901", [event])
        assert await worker.process_whatsapp_batch() == 1

    sent = []

    def reply(request):
        import json

        if request.method == "GET":
            return httpx.Response(200, json={"data": [{"id": "901"}]})
        sent.append(json.loads(request.content))
        return httpx.Response(200, json={"messages": [{"id": "wamid.reply" + str(len(sent))}]})

    assert events._message_fields(
        {"type": "image", "image": {"id": "discarded", "caption": "do not retain"}}
    ) == {"type": "unsupported"}
    async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as http:
        provider = WhatsAppProviderClient(settings, test_client=http)
        await deliver("text", "Unlink")
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 1
        await deliver("unsupported")
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 1
        rows = sent[-1]["interactive"]["action"]["sections"][0]["rows"]
        assert [r["title"] for r in rows] == [
            "Register / sign in",
            "Link account",
            "Talk to staff",
            "Language",
        ]
        await deliver("action", rows[2]["id"])
        await dispatch.dispatch_service_replies(test_provider=provider)
        assert sent[-1]["text"]["body"] == text("en", "handover_ack")
        await deliver("text", "Checkout")
        assert await dispatch.dispatch_service_replies(test_provider=provider) == 0
        await deliver("text", "STOP")
        await dispatch.dispatch_service_replies(test_provider=provider)
        assert sent[-1]["text"]["body"] == text("en", "stop_ack")
        await deliver("text", "Unlink")
        await dispatch.dispatch_service_replies(test_provider=provider)
        assert sent[-1]["text"]["body"] == text("en", "unlink_ack")
        assert len(sent) == 5
    async with async_session() as db:
        assert (await db.scalars(select(WhatsAppOutbox.status))).all() == ["accepted"] * 5
        assert (
            await db.scalar(
                select(func.count())
                .select_from(WhatsAppMessage)
                .where(
                    WhatsAppMessage.direction == "outbound",
                    WhatsAppMessage.content_ciphertext.is_not(None),
                )
            )
            == 0
        )


@pytest.mark.parametrize("locale", ["en", "ta", "si"])
async def test_stale_expired_prompts_and_exact_order_status_locales(channel, locale):
    from datetime import UTC, datetime
    from uuid import uuid4

    from app.modules.whatsapp import events, worker
    from app.modules.whatsapp.messages import tracking_text
    from app.modules.whatsapp.models import WhatsAppOutbox
    from app.modules.whatsapp.schemas import TextMessage
    from app.platform.settings.secrets import decrypt_secret
    from sqlalchemy import select
    from sqlalchemy import text as sql

    async with async_session.begin() as db:
        await db.execute(
            sql("UPDATE whatsapp_conversations SET locale=:l WHERE id=:id"),
            {"l": locale, "id": channel.conversation},
        )
    expired = (await send(channel.conversation, "Browse")).message.rows[0].id
    async with async_session.begin() as db:
        await db.execute(
            sql(
                "UPDATE whatsapp_actions SET expires_at=now()-interval '1 second' WHERE purpose='view_product'"
            )
        )
    for token, key in [(expired, "expired"), ("a" * 43, "stale")]:
        event = events.InboundEvent(
            "message",
            uuid4().hex,
            datetime.now(UTC),
            {"id": "wamid." + uuid4().hex, "type": "action", "sender": PHONE, "value": token},
        )
        async with async_session.begin() as db:
            await events.store_inbound_events(db, "901", [event])
        assert await worker.process_whatsapp_batch() == 1
        async with async_session() as db:
            row = await db.scalar(
                select(WhatsAppOutbox).order_by(WhatsAppOutbox.due_at.desc()).limit(1)
            )
            assert TextMessage.model_validate_json(
                decrypt_secret(row.payload_ciphertext)
            ).body == text(locale, key)
    labels = [
        tracking_text(locale, [("AT-0000000000", status, "2026-01-01")], "").splitlines()[1]
        for status in (
            "submitted",
            "approved",
            "rejected",
            "processing",
            "dispatched",
            "delivered",
            "cancelled",
        )
    ]
    assert len(set(labels)) == 7


@pytest.mark.parametrize("failure", ["price", "maintenance", "after_receipt_queue"])
async def test_rejected_checkout_rolls_back_effects_and_retains_review_basis(
    channel, initialized_inventory_ledger, monkeypatch, failure
):
    from datetime import UTC, datetime
    from uuid import uuid4

    from app.modules.buyers.public import read_draft_cart
    from app.modules.whatsapp import worker
    from app.modules.whatsapp.models import (
        WhatsAppCheckoutIntent,
        WhatsAppInboundEvent,
        WhatsAppOutbox,
    )
    from app.modules.whatsapp.schemas import TextMessage
    from app.platform.settings.secrets import decrypt_secret
    from sqlalchemy import select
    from sqlalchemy import text as sql

    async with async_session.begin() as db:
        await db.execute(
            sql("UPDATE portal_users SET street_address='Fixture' WHERE id=:b"),
            {"b": channel.buyer.id},
        )
    await click(channel, await send(channel.conversation, "Browse"), "Integration Tea")
    await send(channel.conversation, "2")
    review = await send(channel.conversation, "Checkout")
    token = review.message.buttons[0].id
    inbound = {"type": "action", "value": token, "sender": PHONE}
    event = WhatsAppInboundEvent(id=uuid4(), provider_at=datetime.now(UTC), phone_number_id="901")
    original = worker._queue_reply
    if failure == "after_receipt_queue":

        async def interrupt(*args):
            await original(*args)
            raise RuntimeError("local interruption after receipt queue")

        monkeypatch.setattr(worker, "_queue_reply", interrupt)
    else:
        async with async_session.begin() as db:
            if failure == "price":
                await db.execute(sql("UPDATE products SET price=133"))
            else:
                await db.execute(
                    sql(
                        "INSERT INTO system_settings(key,value) VALUES('buyer_maintenance_mode','true'::json) ON CONFLICT(key) DO UPDATE SET value=excluded.value"
                    )
                )

    async def command():
        async with async_session.begin() as db:
            thread = await db.get(WhatsAppConversation, channel.conversation, with_for_update=True)
            return await worker._apply_commerce_command(db, event, thread, inbound)

    if failure == "after_receipt_queue":
        with pytest.raises(RuntimeError, match="after receipt queue"):
            await command()
    else:
        await command()
    async with async_session.begin() as db:
        for table in (
            "orders",
            "order_items",
            "order_status_history",
            "whatsapp_order_attributions",
            "idempotency_keys",
            "notifications",
        ):
            assert await db.scalar(sql(f"SELECT count(*) FROM {table}")) == 0
        assert not await db.scalar(
            sql("SELECT count(*) FROM audit_events WHERE event_type='order_created'")
        )
        assert not await db.scalar(
            sql("SELECT count(*) FROM inventory_commands WHERE kind='reserve'")
        )
        assert not await db.scalar(sql("SELECT reserved_stock FROM products WHERE sku='INT-TEA'"))
        assert (await read_draft_cart(db, channel.buyer.id)).items[0].quantity == 2
        intent = (await db.scalars(select(WhatsAppCheckoutIntent))).one()
        assert intent.order_id is None
        if failure != "after_receipt_queue":
            assert intent.snapshot_ciphertext is None
            out = (await db.scalars(select(WhatsAppOutbox))).one()
            assert TextMessage.model_validate_json(
                decrypt_secret(out.payload_ciphertext)
            ).body == text("en", "price_error" if failure == "price" else "paused")
            return
        assert intent.snapshot_ciphertext and not await db.scalar(
            sql("SELECT count(*) FROM whatsapp_outbox")
        )
    monkeypatch.setattr(worker, "_queue_reply", original)
    await command()
    await command()
    async with async_session.begin() as db:
        assert await db.scalar(sql("SELECT count(*) FROM orders")) == 1
        assert await db.scalar(sql("SELECT count(*) FROM order_status_history")) == 1
        assert (
            await db.scalar(
                sql("SELECT count(*) FROM audit_events WHERE event_type='order_created'")
            )
            == 1
        )
        assert await db.scalar(sql("SELECT count(*) FROM whatsapp_order_attributions")) == 1
        assert await db.scalar(sql("SELECT count(*) FROM whatsapp_outbox")) == 1


@pytest.mark.parametrize("locale", ["en", "ta", "si"])
async def test_checkout_flow_review_and_chat_confirmation(
    channel, initialized_inventory_ledger, monkeypatch, locale, api_client, tmp_path
):
    """Exercise the private Flow state machine against canonical cart/order owners."""
    import base64
    import hashlib
    import hmac
    import json
    import os
    from datetime import UTC, datetime

    import jwt
    from app.modules.whatsapp import flow_router, flows
    from app.modules.whatsapp.checkout_chat import complete_flow_review
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from pydantic import SecretStr
    from sqlalchemy import text as sql

    key = "fixture-flow-recipient-proof-key-with-32-bytes"
    monkeypatch.setattr(settings, "whatsapp_app_secret", SecretStr(key))
    monkeypatch.setattr(flows, "flow_checkout_available", lambda _config: True)
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = tmp_path / "fixture-flow.pem"
    pem.write_bytes(
        private_key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    pem.chmod(0o600)
    monkeypatch.setattr(settings, "whatsapp_flows_enabled", True)
    monkeypatch.setattr(settings, "whatsapp_flow_id", "903")
    monkeypatch.setattr(settings, "whatsapp_flow_private_key_file", str(pem))
    monkeypatch.setattr(flow_router, "flow_checkout_available", lambda _config: True)

    async def fixture_evidence(_config):
        # Transport and Buyer authorization are real; provider eligibility is synthetic.
        return None

    monkeypatch.setattr(flow_router, "refresh_evidence", fixture_evidence)
    product = await send(channel.conversation, "Browse")
    await click(channel, product, "Integration Tea")
    await send(channel.conversation, "2")
    async with async_session.begin() as db:
        row = await db.get(WhatsAppConversation, channel.conversation, with_for_update=True)
        row.locale = locale
        row.last_inbound_at = datetime.now(UTC)
        message = await flows.launch_checkout_flow(db, row, PHONE)
    assert message is not None
    token = message.token
    signature = jwt.encode({"flow_token": token}, key, algorithm="HS256")

    async def exchange(action, screen=None, data=None, proof=signature, expected=200):
        payload = {"version": "4.0", "action": action, "flow_token": token, "data": data or {}}
        if screen is not None:
            payload["screen"] = screen
        if proof is not None:
            payload["flow_token_signature"] = proof
        aes_key, iv = os.urandom(16), os.urandom(16)
        aes = AESGCM(aes_key)
        raw = json.dumps(
            {
                name: base64.b64encode(value).decode()
                for name, value in {
                    "encrypted_flow_data": aes.encrypt(iv, json.dumps(payload).encode(), None),
                    "encrypted_aes_key": private_key.public_key().encrypt(
                        aes_key,
                        padding.OAEP(
                            mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None
                        ),
                    ),
                    "initial_vector": iv,
                }.items()
            }
        ).encode()
        mac = hmac.new(key.encode(), raw, hashlib.sha256).hexdigest()
        result = await api_client.post(
            "/api/v1/webhooks/whatsapp/flows",
            content=raw,
            headers={
                "X-Hub-Signature-256": f"sha256={mac}",
            },
        )
        assert result.status_code == expected
        assert result.headers.get("cache-control") == "no-store"
        if expected == 200:
            return json.loads(
                aes.decrypt(
                    bytes(value ^ 0xFF for value in iv), base64.b64decode(result.content), None
                )
            )
        assert result.content == b""
        return None

    await exchange("INIT", proof=None, expected=427)
    cart = await exchange("INIT")
    assert cart["screen"] == "CART" and cart["data"]["title"] == text(locale, "cart")
    assert await exchange("INIT") == cart
    options = await exchange("data_exchange", "CART")
    assert options["screen"] == "OPTIONS"
    product_id = options["data"]["products"][0]["id"]
    summary = await exchange(
        "data_exchange",
        "OPTIONS",
        {
            "product": product_id,
            "quantity": "3",
            "delivery_address": "Synthetic Flow address, Colombo",
            "billing_address": "Synthetic billing address, Colombo",
        },
    )
    assert summary["screen"] == "SUMMARY"
    assert "Synthetic Flow address" in summary["data"]["lines"]

    # The deployable Flow must declare the exact data delivered by the
    # encrypted endpoint and bind every form field to a data exchange.
    from pathlib import Path

    definition = json.loads(
        Path(flows.__file__).with_name("flow_definitions").joinpath("checkout.json").read_text()
    )
    assert definition["data_api_version"] == "4.0"
    assert definition["routing_model"] == {
        "CART": ["OPTIONS"],
        "OPTIONS": ["SUMMARY"],
        "SUMMARY": [],
    }
    assert len(definition["screens"]) == 3
    for screen_data, actual in zip(definition["screens"], (cart, options, summary), strict=True):
        assert screen_data["id"] == actual["screen"]
        assert screen_data.get("terminal", False) == (actual["screen"] == "SUMMARY")
        assert screen_data["data"].keys() == actual["data"].keys()
        children = screen_data["layout"]["children"]
        if actual["screen"] == "OPTIONS":
            children = children[0]["children"]
        action = children[-1]["on-click-action"]
        assert action["name"] == "data_exchange"
        assert action["payload"] == {
            child["name"]: "${form." + child["name"] + "}" for child in children if "name" in child
        }
    success = await exchange("data_exchange", "SUMMARY")
    assert success["screen"] == "SUCCESS"
    assert await exchange("data_exchange", "SUMMARY") == success
    completed = success["data"]["extension_message_response"]["params"]
    async with async_session.begin() as db:
        row = await db.get(WhatsAppConversation, channel.conversation, with_for_update=True)
        assert await db.scalar(sql("SELECT count(*) FROM whatsapp_order_attributions")) == 0
        chat = Chat(db, row, PHONE, settings)
        review = await complete_flow_review(
            chat, {"type": "flow", "value": json.dumps(completed), "sender": PHONE}
        )
    assert review is not None
    confirm = review.message.buttons[0].id
    await send(channel.conversation, confirm, "action")
    await send(channel.conversation, confirm, "action")
    async with async_session() as db:
        assert await db.scalar(sql("SELECT count(*) FROM whatsapp_order_attributions")) == 1
        assert await db.scalar(sql("SELECT reserved_stock FROM products ORDER BY id LIMIT 1")) == 3

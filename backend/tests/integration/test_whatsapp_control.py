"""The control plane changes only synthetic, disposable rows and never contacts Meta."""

import json
import time
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from app.modules.orders.public import Order, OrderStatusHistory
from app.modules.whatsapp import control
from app.modules.whatsapp.models import (
    WhatsAppBuyerLink,
    WhatsAppCheckoutIntent,
    WhatsAppConversation,
    WhatsAppInboundEvent,
    WhatsAppOrderAttribution,
    WhatsAppOutbox,
)
from app.modules.whatsapp.provider import WhatsAppProviderClient
from app.platform.auth import jwt_verifier
from app.platform.database.database import async_session
from app.platform.observability.redaction import redact_text
from app.platform.settings.config import settings
from pydantic import SecretStr
from sqlalchemy import text

pytestmark = pytest.mark.integration
ROOT = "/api/v1/super-admin/whatsapp"
OWNER = {"Authorization": "Bearer super-token"}
CONNECTION = dict(
    waba_id="120",
    phone_number_id="123",
    public_number="+15555550101",
    access_token="test-access-sentinel",
    app_secret="test-app-sentinel",
    verify_token="test-hook-sentinel",
    recipients="+15555550102",
    mappings="",
)


@pytest.fixture
def setup(monkeypatch):
    original = jwt_verifier.verify_access_token

    async def verify(token):
        return {**await original(token), "exp": int(time.time()) + 600}

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verify)
    monkeypatch.setattr(settings, "release_sha", "f" * 40)
    monkeypatch.setattr(settings, "whatsapp_enabled", True)
    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "integration-test-key-only")
    calls = []

    async def metadata(self, collection):
        calls.append(collection)
        assert "sentinel" not in redact_text(self.settings.whatsapp_access_token.get_secret_value())
        if collection == "phone_numbers":
            return "not_verified", [dict(id="123", display_phone_number="+15555550101")]
        return "not_verified", []

    monkeypatch.setattr(WhatsAppProviderClient, "account_metadata", metadata)
    return calls


def command(action, version, **extra):
    return dict(action=action, confirmation=action.upper(), expected_version=version, **extra)


@pytest.mark.asyncio
async def test_encrypted_control_and_grant_fences(api_client, setup, monkeypatch):
    async def change(action, version, **extra):
        return await api_client.patch(ROOT, headers=OWNER, json=command(action, version, **extra))

    assert (await api_client.get(ROOT, headers=OWNER)).json()["version"] == 0
    assert (
        await change("save", 0, connection={**CONNECTION, "mappings": "bad"})
    ).status_code == 422
    saved = await change("save", 0, connection=CONNECTION)
    assert saved.status_code == 200, saved.text
    assert saved.headers["cache-control"] == "no-store"
    assert saved.json()["mode"] == "disabled" and saved.json()["pilot_size"] == 1
    assert not setup
    for secret in ("sentinel", CONNECTION["recipients"]):
        assert secret not in saved.text
    async with async_session() as db:
        raw = await db.scalar(
            text("select value::text from system_settings where key='whatsapp_control_secret'")
        )
        assert "v1:" in raw and "sentinel" not in raw and CONNECTION["recipients"] not in raw
        assert (
            await control.load_control(db)
        ).connection.access_token.get_secret_value() == CONNECTION["access_token"]
    assert (await change("pilot", 0)).status_code == 409
    tested = await api_client.post(ROOT + "/check", headers=OWNER)
    assert tested.status_code == 200, tested.text
    assert tested.json()["number_verified"] and not tested.json()["templates_verified"]
    assert setup == ["phone_numbers", "message_templates"]
    activated = await change("pilot", 1)
    assert activated.status_code == 200, activated.text
    assert activated.json()["review_id"] and not activated.json()["signed_message_at"]
    assert (await change("save", 2, connection=CONNECTION)).status_code == 409
    assert (await change("live", 2)).status_code == 409
    async with control.channel_context():
        config = control.current(settings)
        assert config.whatsapp_recipient_allowed(CONNECTION["recipients"])
        assert not config.whatsapp_recipient_allowed("+15555550103")
        assert not config.whatsapp_marketing_enabled
        assert await control.dispatch_current()
        assert (await change("disable", 2)).status_code == 200
        assert not await control.dispatch_current()
    assert (await change("save", 3, connection={**CONNECTION, "recipients": ""})).status_code == 200
    assert (await change("pilot", 4)).status_code == 409
    assert len(setup) == 6
    monkeypatch.setattr(settings, "runtime_settings_encryption_key", "wrong-key")
    assert (await api_client.get(ROOT, headers=OWNER)).status_code == 503
    async with control.channel_context():
        assert not control.current(settings).whatsapp_enabled


@pytest.mark.asyncio
async def test_fixed_authority_and_secret_rejection(api_client, setup):
    for token in ("buyer-token", "admin-token", "stale-super-token"):
        headers = {"Authorization": "Bearer " + token}
        for path, method in ((ROOT, "PATCH"), (ROOT + "/check", "POST")):
            result = await api_client.request(
                method, path, headers=headers, json=command("save", 0, connection=CONNECTION)
            )
            assert result.status_code in (401, 403)
    invalid = await api_client.patch(
        ROOT,
        headers=OWNER,
        json=command(
            "save", 0, connection={**CONNECTION, "access_token": {"sentinel": "not-a-token"}}
        ),
    )
    assert invalid.status_code == 422 and "sentinel" not in invalid.text
    assert (await api_client.post(ROOT + "/check", headers=OWNER)).status_code == 409
    assert not setup


@pytest.mark.asyncio
async def test_activation_proof_and_expiry(api_client, setup, monkeypatch):
    mapping = {
        "version": 1,
        "purposes": {
            purpose: {
                lang: {
                    "name": "at_" + purpose,
                    "language": lang,
                    "category": "UTILITY",
                    "variables": [],
                }
                for lang in control.LOCALES
            }
            for purpose in control.PURPOSES
        },
    }
    saved = await api_client.patch(
        ROOT,
        headers=OWNER,
        json=command("save", 0, connection={**CONNECTION, "mappings": json.dumps(mapping)}),
    )
    assert saved.status_code == 200
    pilot = await api_client.patch(ROOT, headers=OWNER, json=command("pilot", 1))
    assert pilot.status_code == 200
    grant = pilot.json()["review_id"]
    monkeypatch.setattr(settings, "whatsapp_live_enabled", True)
    monkeypatch.setattr(
        settings, "whatsapp_owner_approval", SecretStr(f"{grant}:{int(time.time()) + 300}")
    )
    assert (await api_client.patch(ROOT, headers=OWNER, json=command("live", 2))).status_code == 409

    async def provider(self, collection):
        if collection == "phone_numbers":
            return "not_verified", [dict(id="123", display_phone_number="+15555550101")]
        return "not_verified", [
            {
                **row,
                "parameter_format": "POSITIONAL",
                "status": "APPROVED",
                "components": [{"type": "BODY", "text": "Test"}],
            }
            for group in mapping["purposes"].values()
            for row in group.values()
        ]

    monkeypatch.setattr(WhatsAppProviderClient, "account_metadata", provider)
    assert (await api_client.patch(ROOT, headers=OWNER, json=command("live", 2))).status_code == 409

    async with async_session() as db, db.begin():
        saved_control = await control.load_control(db)
        config = control.pilot_config(saved_control.connection)
        buyer = await db.scalar(
            text("select id from portal_users where auth_user_id='integration-buyer'")
        )
        now = datetime.now(UTC)
        until = now + timedelta(hours=1)
        channel = WhatsAppConversation(id=uuid4(), phone_number_id="123", sender_digest="a" * 64)
        db.add(channel)
        await db.flush()
        link = WhatsAppBuyerLink(
            id=uuid4(),
            conversation_id=channel.id,
            buyer_id=buyer,
            auth_subject="integration-buyer",
            sender_digest=channel.sender_digest,
            authorized_at=now,
            expires_at=until,
        )
        db.add(link)
        order = Order(
            buyer_id=buyer, order_number="WA-QUALIFICATION", total_amount=100, status="submitted"
        )
        db.add(order)
        await db.flush()
        history = OrderStatusHistory(order_id=order.id, to_status="submitted")
        intent = WhatsAppCheckoutIntent(
            id=uuid4(),
            link_id=link.id,
            buyer_id=buyer,
            conversation_id=channel.id,
            cart_version=1,
            quote_revision="1",
            expires_at=until,
            order_id=order.id,
            idempotency_key=uuid4(),
        )
        db.add_all([history, intent])
        await db.flush()
        db.add(WhatsAppOrderAttribution(order_id=order.id, checkout_intent_id=intent.id))
        db.add(
            WhatsAppInboundEvent(
                id=uuid4(),
                phone_number_id="123",
                conversation_id=channel.id,
                event_key="b" * 64,
                event_type="message",
                provider_at=now,
                outcome="recorded",
            )
        )
        for purpose in ("pilot_test", "order_updates"):
            db.add(
                WhatsAppOutbox(
                    id=uuid4(),
                    conversation_id=channel.id,
                    link_id=link.id,
                    phone_number_id="123",
                    purpose=purpose,
                    payload_kind="template",
                    status="delivered",
                    delivery_key=control.order_delivery_key(history.id, link.id)
                    if purpose == "order_updates"
                    else "c" * 64,
                    provider_message_id=purpose,
                    payload_digest=control.evidence_scope(config).hex(),
                    expires_at=until,
                )
            )
        await db.flush()
        assert all(await control.receipts(db, saved_control))
    result = await api_client.patch(ROOT, headers=OWNER, json=command("live", 2))
    assert result.status_code == 200, result.text
    async with control.channel_context():
        assert control.current(settings).whatsapp_recipient_allowed("+15555550103")
        assert not control.current(settings).whatsapp_marketing_enabled
    monkeypatch.setattr(
        settings, "whatsapp_owner_approval", SecretStr(f"{grant}:{int(time.time()) - 1}")
    )
    async with control.channel_context():
        assert not control.current(settings).whatsapp_enabled


@pytest.mark.asyncio
async def test_rotation_during_probe_rejects_stale_evidence(api_client, setup, monkeypatch):
    saved = await api_client.patch(
        ROOT, headers=OWNER, json=command("save", 0, connection=CONNECTION)
    )
    assert saved.status_code == 200
    check = control.check_provider

    async def rotate(config, *, fresh):
        updated = await api_client.patch(
            ROOT,
            headers=OWNER,
            json=command("save", 1, connection={**CONNECTION, "phone_number_id": "124"}),
        )
        assert updated.status_code == 200
        return await check(config, fresh=fresh)

    monkeypatch.setattr(control, "check_provider", rotate)
    response = await api_client.patch(ROOT, headers=OWNER, json=command("pilot", 1))
    assert response.status_code == 409
    status = (await api_client.get(ROOT, headers=OWNER)).json()
    assert status["mode"] == "disabled" and status["version"] == 2

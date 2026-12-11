"""Provider-free tests for the WhatsApp commerce channel."""

import pytest
from app.platform.settings.config import Settings
from pydantic import SecretStr


@pytest.fixture
def whatsapp_settings():
    return Settings(
        _env_file=None,
        whatsapp_enabled=True,
        whatsapp_waba_id="12345678901234567890",
        whatsapp_phone_number_id="12345678901234567891",
        whatsapp_access_token=SecretStr("test-access"),
        whatsapp_app_secret=SecretStr("test-signing-secret"),
        whatsapp_webhook_verify_token=SecretStr("test-verify"),
        runtime_settings_encryption_key="test-encryption-key",
    )


def test_whatsapp_defaults_and_incomplete_config_keep_portal_available():
    disabled = Settings(_env_file=None)
    assert disabled.whatsapp_configuration_issue == "disabled"
    assert not disabled.whatsapp_live_enabled
    assert not disabled.whatsapp_marketing_enabled
    assert not disabled.whatsapp_recipient_allowed("+94770000001")
    enabled = Settings(_env_file=None, whatsapp_enabled=True)
    assert enabled.whatsapp_configuration_issue == "invalid_provider_identity"
    assert not enabled.whatsapp_recipient_allowed("+94770000001")


def test_pilot_requires_exact_explicit_recipients(whatsapp_settings):
    assert whatsapp_settings.whatsapp_configuration_issue is None
    assert not whatsapp_settings.whatsapp_recipient_allowed("+94770000001")
    settings = whatsapp_settings.model_copy(
        update={"whatsapp_pilot_recipients": SecretStr("+94770000001, +94770000002")}
    )
    assert settings.whatsapp_recipient_allowed("+94770000002")
    assert not settings.whatsapp_recipient_allowed("+94770000003")
    live = settings.model_copy(update={"whatsapp_live_enabled": True})
    assert live.whatsapp_recipient_allowed("+94770000003")
    assert not live.whatsapp_recipient_allowed("94770000003")


@pytest.mark.parametrize(
    ("updates", "issue"),
    [
        ({"whatsapp_access_token": SecretStr("")}, "missing_credentials"),
        ({"runtime_settings_encryption_key": "change-me"}, "missing_credentials"),
        ({"whatsapp_graph_api_version": "v1.0"}, "unsupported_graph_version"),
        ({"whatsapp_phone_number_id": "12/messages"}, "invalid_provider_identity"),
        ({"whatsapp_public_business_number": "0770000001"}, "invalid_business_number"),
        ({"whatsapp_pilot_recipients": SecretStr("+94770000001,")}, "invalid_pilot_recipients"),
        ({"whatsapp_flows_enabled": True}, "missing_flow_configuration"),
        (
            {"environment": "production", "base_domain": "host.example/path"},
            "invalid_public_domain",
        ),
    ],
)
def test_configuration_never_grants_live_access_when_invalid(whatsapp_settings, updates, issue):
    settings = whatsapp_settings.model_copy(update={"whatsapp_live_enabled": True, **updates})
    assert settings.whatsapp_configuration_issue == issue
    assert not settings.whatsapp_recipient_allowed("+94770000001")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("code", "payload", "expected", "error"),
    [
        (200, {"messages": [{"id": "wamid.test"}]}, "accepted", None),
        (200, {"messages": [{"id": "wrong"}]}, "unknown", "provider_response_invalid"),
        (408, {"error": {"code": 1}}, "unknown", "publication_unconfirmed"),
        (500, {"error": {"code": 1}}, "unknown", "publication_unconfirmed"),
        (429, {"error": {"code": 130429}}, "confirmed_rejection", "rate_limited"),
        (400, {"error": {"code": 190}}, "confirmed_rejection", "provider_authorization"),
        (302, {}, "unknown", "publication_unconfirmed"),
    ],
)
async def test_provider_sends_once_and_preserves_uncertainty(
    whatsapp_settings, code, payload, expected, error
):
    import json

    import httpx
    from app.modules.whatsapp.provider import WhatsAppProviderClient
    from app.modules.whatsapp.schemas import TextMessage

    settings = whatsapp_settings.model_copy(
        update={"environment": "test", "whatsapp_pilot_recipients": SecretStr("+94770000001")}
    )
    calls = []

    def handle(request):
        calls.append(request)
        return httpx.Response(
            code, json=payload, headers={"Retry-After": "12", "Location": "https://other.invalid/"}
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
        client = WhatsAppProviderClient(settings, test_client=http)
        denied = await client.send("+94770000002", TextMessage(body="Hi"))
        assert denied.error == "recipient_not_authorized"
        result = await client.send("+94770000001", TextMessage(body="Hi"))
    assert result.status == expected and result.error == error
    assert result.retry_after_seconds == (12 if code == 429 else None)
    assert len(calls) == 1
    assert (
        str(calls[0].url)
        == f"https://graph.facebook.com/v26.0/{settings.whatsapp_phone_number_id}/messages"
    )
    assert calls[0].headers["Authorization"] == "Bearer test-access"
    assert json.loads(calls[0].content)["to"] == "94770000001"


@pytest.mark.asyncio
async def test_provider_rejects_unknown_media_and_oversize_receipt_is_unknown(whatsapp_settings):
    import httpx
    from app.modules.whatsapp.provider import WhatsAppProviderClient
    from app.modules.whatsapp.schemas import ImageMessage, TextMessage

    settings = whatsapp_settings.model_copy(
        update={"environment": "test", "whatsapp_pilot_recipients": SecretStr("+94770000001")}
    )
    calls = []

    def handle(request):
        calls.append(request)
        return httpx.Response(200, content=b"x" * 33000)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
        client = WhatsAppProviderClient(settings, test_client=http)
        denied = await client.send("+94770000001", ImageMessage(link="https://other.invalid/x"))
        assert denied.error == "invalid_message"
        result = await client.send("+94770000001", TextMessage(body="Hi"))
    assert result.status == "unknown"
    assert len(calls) == 1


def test_signed_webhook_batches_scope_and_deduplication(whatsapp_settings):
    import hashlib
    import hmac
    import json
    from datetime import UTC, datetime, timedelta

    from app.modules.whatsapp.events import normalize_events, valid_signature

    now = datetime(2026, 12, 11, tzinfo=UTC)
    settings = whatsapp_settings.model_copy(
        update={"whatsapp_pilot_recipients": SecretStr("+94770000001")}
    )

    def message(value, *, sender="94770000001", at=now):
        return {
            "id": f"wamid.{value}",
            "timestamp": str(int(at.timestamp())),
            "from": sender,
            "type": "text",
            "text": {"body": "Hello"},
        }

    event = {
        "field": "messages",
        "value": {
            "metadata": {"phone_number_id": settings.whatsapp_phone_number_id},
            "messages": [
                message("one"),
                message("two"),
                message("one"),
                message("foreign", sender="94770000002"),
                message("old", at=now - timedelta(days=8)),
            ],
            "statuses": [
                {
                    "id": "wamid.one",
                    "recipient_id": "94770000001",
                    "timestamp": str(int(now.timestamp())),
                    "status": "sent",
                }
            ],
        },
    }
    raw = json.dumps(
        {
            "object": "whatsapp_business_account",
            "entry": [
                {"id": "999", "changes": [event]},
                {"id": settings.whatsapp_waba_id, "changes": [event, event]},
            ],
        }
    ).encode()
    secret = "sentinel-signature-key"
    signature = "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    assert valid_signature(raw, signature, secret)
    assert not valid_signature(raw + b" ", signature, secret)
    assert not valid_signature(raw, None, secret)
    events = normalize_events(raw, settings, now)
    assert [event.kind for event in events] == ["message", "message", "status"]
    assert len({event.key for event in events}) == 3


def test_webhook_verify_token_is_removed_from_access_log_target(monkeypatch):
    from app.platform.observability.redaction import redact_text
    from app.platform.settings.config import settings

    monkeypatch.setattr(settings, "whatsapp_app_secret", SecretStr("sentinel-app-secret"))
    original = "/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=signed%20value&hub.challenge=1"
    redacted = redact_text(original)
    assert "signed%20value" not in redacted
    assert "hub.challenge=1" in redacted
    assert "sentinel-app-secret" not in redact_text("failure sentinel-app-secret")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("code", "payload", "expected", "size"),
    [
        (
            200,
            {"data": [{"id": "901"}], "paging": {"next": "https://other.invalid"}},
            "not_verified",
            1,
        ),
        (200, {"data": {}}, "provider_unavailable", 0),
        (401, {}, "reauthorization_required", 0),
        (403, {}, "permission_missing", 0),
        (429, {}, "provider_unavailable", 0),
        (302, {}, "provider_unavailable", 0),
    ],
)
async def test_read_only_account_diagnostics(whatsapp_settings, code, payload, expected, size):
    import httpx
    from app.modules.whatsapp.provider import WhatsAppProviderClient

    async def handle(request):
        assert request.method == "GET"
        assert request.url.host == "graph.facebook.com"
        assert request.url.path.endswith("/phone_numbers")
        assert request.url.params == httpx.QueryParams({"fields": "id", "limit": 50})
        assert request.headers["Authorization"] == "Bearer test-access"
        return httpx.Response(code, json=payload, headers={"Location": "https://other.invalid/"})

    settings = whatsapp_settings.model_copy(update={"environment": "test"})
    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
        status, records = await WhatsAppProviderClient(settings, test_client=http).account_metadata(
            "phone_numbers"
        )
    assert status == expected
    assert len(records) == size


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("mode", "token", "challenge", "status"),
    [
        ("subscribe", "test-verify", "challenge", 200),
        ("wrong", "test-verify", "challenge", 403),
        ("subscribe", None, "challenge", 403),
        ("subscribe", "x" * 513, "challenge", 403),
        ("subscribe", "test-verify", None, 403),
        ("subscribe", "test-verify", "x" * 513, 403),
        ("subscribe", "wrong", "challenge", 403),
    ],
)
async def test_subscription_requires_exact_bounded_proof(
    monkeypatch, whatsapp_settings, mode, token, challenge, status
):
    from app.modules.whatsapp import webhook_router
    from fastapi import HTTPException

    monkeypatch.setattr(webhook_router, "settings", whatsapp_settings)
    if status == 403:
        with pytest.raises(HTTPException) as rejected:
            await webhook_router.verify_whatsapp_webhook(mode, token, challenge)
        assert rejected.value.status_code == 403
    else:
        result = await webhook_router.verify_whatsapp_webhook(mode, token, challenge)
        assert result.body == b"challenge"
        assert result.headers["Cache-Control"] == "no-store"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("state", "value", "action_state", "cart_state", "expected"),
    [
        ("idle", "Hello", None, None, None),
        ("products", "search " + "x" * 81, None, None, None),
        ("quantity", "100001", None, None, "Enter the quantity as a whole number."),
        ("quantity", "000", None, None, "Enter the quantity as a whole number."),
        ("quantity", "2", None, None, "Could not change"),
        ("quantity", "2", "missing_target", None, "Could not change"),
        ("quantity", "2", "current", "stale", "Could not change"),
        ("quantity", "2", "current", "notices", "Could not change"),
        ("quantity", "2", "current", "full", "Could not change"),
        ("quantity", "2", "current", "rejected", "Could not change"),
        ("quantity", "2", "current", "valid", "Cart updated"),
    ],
)
async def test_cart_command_requires_current_reviewed_quantity_context(
    monkeypatch, state, value, action_state, cart_state, expected
):
    from contextlib import nullcontext
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.modules.whatsapp import conversation
    from fastapi import HTTPException

    action = (
        SimpleNamespace(
            target_id=None if action_state == "missing_target" else "101:7", consumed_at=None
        )
        if action_state is not None
        else None
    )
    db = SimpleNamespace(scalar=AsyncMock(return_value=action), begin_nested=nullcontext)
    thread = SimpleNamespace(id=1, state=state, locale="en", version=3)
    grant = SimpleNamespace(buyer=SimpleNamespace(id=1))
    items = (
        [SimpleNamespace(product_id=index, quantity=1) for index in range(1, 101)]
        if cart_state == "full"
        else []
    )
    cart = SimpleNamespace(
        version=6 if cart_state == "stale" else 7,
        notices=["changed"] if cart_state == "notices" else [],
        items=items,
    )
    quote = AsyncMock(side_effect=HTTPException(409) if cart_state == "rejected" else None)
    write = AsyncMock()
    monkeypatch.setattr(conversation, "linked_buyer_authority", AsyncMock(return_value=grant))
    monkeypatch.setattr(conversation, "read_draft_cart", AsyncMock(return_value=cart))
    monkeypatch.setattr(conversation, "quote_buyer_commerce", quote)
    monkeypatch.setattr(conversation, "write_draft_cart", write)
    response = await conversation.catalog_reply(
        db, thread, {"type": "text", "value": value, "sender": "+94770000001"}
    )
    if expected is None:
        assert response is None
    else:
        assert response[0].body.startswith(expected)
    if cart_state == "valid":
        assert thread.state == "cart"
        assert thread.version == 4
        assert action.consumed_at is not None
        write.assert_awaited_once()
        mutation = write.await_args.args[2]
        assert mutation.expected_version == 7
        assert [(item.product_id, item.quantity) for item in mutation.items] == [(101, 2)]
    else:
        assert thread.state == state
        assert thread.version == 3
        assert action is None or action.consumed_at is None
        write.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("condition", "outcome"),
    [
        ("empty", None),
        ("concurrent", "accepted"),
        ("missing_thread", "cancelled"),
        ("different_number", "cancelled"),
        ("handed_over", "cancelled"),
        ("no_inbound", "cancelled"),
        ("closed_window", "cancelled"),
        ("expired", "cancelled"),
        ("attempt_limit", "cancelled"),
        ("unverified_recipient", "cancelled"),
        ("no_assignee", "cancelled"),
        ("wrong_link", "cancelled"),
        ("no_consent_grant", "cancelled"),
        ("invalid_payload", "failed"),
        ("wrong_kind", "failed"),
        ("accepted", "accepted"),
        ("rejected", "failed"),
        ("transport_error", "unknown"),
    ],
)
async def test_dispatch_fails_closed_and_records_uncertain_send(
    monkeypatch, whatsapp_settings, condition, outcome
):
    from contextlib import asynccontextmanager, nullcontext
    from datetime import UTC, datetime, timedelta
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from uuid import uuid4

    from app.modules.whatsapp import dispatch
    from app.modules.whatsapp.models import WhatsAppBuyerLink, WhatsAppConversation, WhatsAppOutbox
    from app.modules.whatsapp.provider import SendResult

    settings = whatsapp_settings.model_copy(
        update={"whatsapp_pilot_recipients": SecretStr("+94770000001")}
    )
    monkeypatch.setattr(dispatch, "settings", settings)
    monkeypatch.setattr(dispatch, "policy_lock", AsyncMock())
    monkeypatch.setattr(dispatch, "decrypt_secret", lambda ciphertext: ciphertext)
    now = datetime.now(UTC)
    thread = SimpleNamespace(
        id=uuid4(),
        phone_number_id="123"
        if condition == "different_number"
        else settings.whatsapp_phone_number_id,
        sender_ciphertext="+94770000002" if condition == "unverified_recipient" else "+94770000001",
        human_mode=condition in ("handed_over", "no_assignee"),
        last_inbound_at=(
            None
            if condition == "no_inbound"
            else now - timedelta(days=2)
            if condition == "closed_window"
            else now
        ),
        assignee_id=None,
    )
    row = SimpleNamespace(
        id=uuid4(),
        status="accepted" if condition == "concurrent" else "queued",
        phone_number_id=settings.whatsapp_phone_number_id,
        conversation_id=thread.id,
        purpose={"no_assignee": "staff", "no_consent_grant": "order_updates"}.get(
            condition, "service"
        ),
        send_attempt_id=None,
        link_id=uuid4() if condition == "wrong_link" else None,
        expires_at=now + timedelta(minutes=-1 if condition == "expired" else 1),
        attempts=5 if condition == "attempt_limit" else 0,
        payload_ciphertext="invalid"
        if condition == "invalid_payload"
        else '{"kind":"text","body":"Test"}',
        payload_kind="list" if condition == "wrong_kind" else "text",
        provider_message_id=None,
    )
    db = SimpleNamespace(
        scalar=AsyncMock(return_value=None if condition == "empty" else row),
        refresh=AsyncMock(),
        get=AsyncMock(
            side_effect=lambda model, *args, **kwargs: {
                WhatsAppConversation: None if condition == "missing_thread" else thread,
                WhatsAppBuyerLink: SimpleNamespace(conversation_id=uuid4()),
                WhatsAppOutbox: row,
            }[model]
        ),
        execute=AsyncMock(),
    )
    committed = False

    @asynccontextmanager
    async def transaction():
        nonlocal committed
        yield
        committed = True

    db.begin = transaction
    monkeypatch.setattr(dispatch, "async_session", lambda: nullcontext(db))

    async def send(recipient, payload):
        assert committed and row.status == "sending" and row.send_attempt_id is not None
        assert recipient == "+94770000001"
        assert payload.body == "Test"
        if condition == "transport_error":
            raise TimeoutError
        if condition == "rejected":
            return SendResult("confirmed_rejection", error="provider_authorization")
        return SendResult("accepted", message_id="wamid.test")

    provider = SimpleNamespace(send=AsyncMock(side_effect=send))
    assert await dispatch._dispatch_one(provider) is (condition != "empty")
    if outcome is not None:
        assert row.status == outcome
    if condition in {"accepted", "rejected", "transport_error"}:
        provider.send.assert_awaited_once()
        db.execute.assert_awaited_once()
        assert row.payload_ciphertext is None
        assert row.provider_message_id == ("wamid.test" if condition == "accepted" else None)
    else:
        provider.send.assert_not_awaited()
        db.execute.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "case",
    [
        "allowed",
        "unlocked",
        "unlisted",
        "wrong_number",
        "wrong_digest",
        "wrong_sender",
        "no_link",
        "no_session",
        "missing_locked_session",
        "missing_locked_account",
        "missing_locked_link",
        "revoked",
    ],
)
async def test_delegated_authority_requires_current_verified_sender(
    monkeypatch, whatsapp_settings, case
):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from uuid import uuid4

    from app.modules.whatsapp import authority
    from fastapi import HTTPException

    sender = "+94770000001"
    settings = whatsapp_settings.model_copy(
        update={"whatsapp_pilot_recipients": SecretStr(sender if case != "unlisted" else "")}
    )
    monkeypatch.setattr(authority, "settings", settings)
    monkeypatch.setattr(authority, "policy_lock", AsyncMock())
    monkeypatch.setattr(authority, "decrypt_secret", lambda ciphertext: ciphertext)
    conversation = SimpleNamespace(
        id=uuid4(),
        phone_number_id="123" if case == "wrong_number" else settings.whatsapp_phone_number_id,
        sender_digest="wrong"
        if case == "wrong_digest"
        else authority.sender_digest(sender, config=settings),
        sender_ciphertext="+94770000002" if case == "wrong_sender" else sender,
    )
    link = SimpleNamespace(
        id=uuid4(),
        version=1,
        auth_subject="subject",
        session_ciphertext=None if case == "no_session" else "session",
    )
    found = [
        None if case == "no_link" else link,
        None if case == "missing_locked_session" else "session",
        None if case == "missing_locked_account" else "subject",
        None if case == "missing_locked_link" else link.id,
    ]
    buyer = SimpleNamespace(
        id=1,
        business_name="Buyer",
        contact_name="Owner",
        language_preference="en",
        email=None,
        street_address=None,
        city=None,
        district=None,
        province=None,
    )
    result = SimpleNamespace(one_or_none=lambda: None if case == "revoked" else buyer)
    db = SimpleNamespace(
        scalar=AsyncMock(side_effect=found), execute=AsyncMock(return_value=result)
    )
    if case in {"allowed", "unlocked"}:
        grant = await authority.linked_buyer_authority(
            db, conversation, sender, lock=case == "allowed"
        )
        assert grant.buyer.id == buyer.id
        assert grant.buyer.phone == sender
        assert db.scalar.await_count == (4 if case == "allowed" else 1)
    else:
        with pytest.raises(HTTPException) as rejected:
            await authority.linked_buyer_authority(db, conversation, sender, lock=True)
        assert rejected.value.detail == "WHATSAPP_LINK_UNAVAILABLE"
        assert db.execute.await_count == (1 if case == "revoked" else 0)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "case",
    ["missing", "revoked", "wrong_buyer", "missing_order", "replay", "expired", "no_snapshot"],
)
async def test_checkout_replays_only_the_current_buyers_receipt(monkeypatch, case):
    from datetime import UTC, datetime, timedelta
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from uuid import uuid4

    from app.modules.whatsapp import checkout
    from fastapi import HTTPException

    buyer = SimpleNamespace(id=1)
    grant = SimpleNamespace(buyer=buyer, require_current=AsyncMock())
    order = SimpleNamespace(buyer_id=2 if case == "wrong_buyer" else buyer.id)
    now = datetime.now(UTC)
    intent = SimpleNamespace(
        link_id=uuid4(),
        order_id=123 if case in {"wrong_buyer", "missing_order", "replay"} else None,
        expires_at=now + timedelta(seconds=-60 if case == "expired" else 60),
        snapshot_ciphertext=None if case == "no_snapshot" else "snapshot",
    )
    link = SimpleNamespace(revoked_at=now if case == "revoked" else None)
    db = SimpleNamespace(
        scalar=AsyncMock(return_value=None if case == "missing" else intent),
        get=AsyncMock(side_effect=[link, None if case == "missing_order" else order]),
    )
    submit = AsyncMock()
    monkeypatch.setattr(checkout, "policy_lock", AsyncMock())
    monkeypatch.setattr(checkout, "linked_buyer_authority", AsyncMock(return_value=grant))
    monkeypatch.setattr(checkout, "submit_channel_order", submit)
    thread = SimpleNamespace(id=uuid4())
    if case == "replay":
        assert await checkout.confirm_checkout(db, thread, "+94770000001", uuid4()) is order
        grant.require_current.assert_awaited_once_with(db)
    else:
        with pytest.raises(HTTPException) as rejected:
            await checkout.confirm_checkout(db, thread, "+94770000001", uuid4())
        assert rejected.value.detail == (
            "WHATSAPP_CHECKOUT_STALE"
            if case in {"expired", "no_snapshot"}
            else "WHATSAPP_CHECKOUT_UNAVAILABLE"
        )
    submit.assert_not_awaited()

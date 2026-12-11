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

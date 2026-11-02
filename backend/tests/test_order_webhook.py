import hashlib
import hmac
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from app.modules.notifications import order_webhook
from app.modules.notifications.order_webhook import OrderWebhookEvent, event_body, sign_event_body
from app.platform.settings.config import Settings, settings
from pydantic import SecretStr, ValidationError

TEST_SECRET = "local-test-signing-key-at-least-32-bytes"


def test_minimal_event_has_stable_bytes_and_utc_timestamp():
    event_id = uuid4()
    event = OrderWebhookEvent(
        event_id=event_id,
        order_reference="AT-EXAMPLE",
        status="rejected",
        occurred_at=datetime(2026, 11, 2, 10, 15, tzinfo=timezone(timedelta(hours=5, minutes=30))),
    )
    body = event_body(event)
    assert body == event_body(event)
    assert json.loads(body) == {
        "event_id": str(event_id),
        "order_reference": "AT-EXAMPLE",
        "status": "rejected",
        "occurred_at": "2026-11-02T04:45:00.000000Z",
    }
    with pytest.raises(ValueError, match="timezone"):
        event_body(OrderWebhookEvent(event_id, "AT-EXAMPLE", "rejected", datetime(2026, 11, 2)))
    with pytest.raises(ValueError, match="32 bytes"):
        sign_event_body(body, b"short")
    signature = sign_event_body(body, TEST_SECRET.encode())
    assert hmac.compare_digest(
        signature, hmac.new(TEST_SECRET.encode(), body, hashlib.sha256).hexdigest()
    )
    assert not hmac.compare_digest(signature, sign_event_body(body + b"!", TEST_SECRET.encode()))


@pytest.mark.parametrize(
    ("receiver", "secret"),
    [
        ("", TEST_SECRET),
        ("https://receiver.invalid/path", TEST_SECRET),
        ("x" * 65, TEST_SECRET),
        ("receiver", ""),
        ("receiver", "short"),
        ("receiver", " " * 32),
        ("receiver", "change-me-" + "x" * 40),
    ],
)
def test_enabled_configuration_requires_receiver_alias_and_nonplaceholder_secret(receiver, secret):
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            environment="test",
            order_webhook_enabled=True,
            order_webhook_receiver_id=receiver,
            order_webhook_signing_secret=SecretStr(secret),
        )


def test_config_disabled_by_default_and_secret_is_redacted():
    disabled = Settings(_env_file=None, environment="test", order_webhook_enabled=False)
    assert disabled.order_webhook_credentials() is None
    enabled = Settings(
        _env_file=None,
        environment="test",
        order_webhook_enabled=True,
        order_webhook_receiver_id="approved-receiver-alias",
        order_webhook_signing_secret=SecretStr(TEST_SECRET),
    )
    assert enabled.order_webhook_credentials() == ("approved-receiver-alias", TEST_SECRET.encode())
    assert TEST_SECRET not in repr(enabled)


@pytest.mark.parametrize(
    "environment", ["production", "PRODUCTION", "development", "staging", "", "test "]
)
def test_enabling_order_webhooks_outside_test_is_rejected_at_startup(environment):
    with pytest.raises(ValidationError, match="only in the test environment"):
        Settings(
            _env_file=None,
            environment=environment,
            internal_mail_token="synthetic-nondefault-token",
            auth_jwt_issuer="https://issuer.example.invalid",
            invoice_signing_secret="synthetic-invoice-signing-secret-32-bytes",
            order_webhook_enabled=True,
            order_webhook_receiver_id="local-receiver",
            order_webhook_signing_secret=SecretStr(TEST_SECRET),
        )


def test_production_settings_remain_usable_when_webhooks_are_disabled():
    config = Settings(
        _env_file=None,
        environment="production",
        internal_mail_token="synthetic-nondefault-token",
        auth_jwt_issuer="https://issuer.example.invalid",
        invoice_signing_secret="synthetic-invoice-signing-secret-32-bytes",
        order_webhook_enabled=False,
    )
    assert config.order_webhook_credentials() is None


def test_production_environment_variables_cannot_enable_order_webhooks(monkeypatch):
    for name, value in {
        "ENVIRONMENT": "production",
        "INTERNAL_MAIL_TOKEN": "synthetic-nondefault-token",
        "AUTH_JWT_ISSUER": "https://issuer.example.invalid",
        "INVOICE_SIGNING_SECRET": "synthetic-invoice-signing-secret-32-bytes",
        "ORDER_WEBHOOK_ENABLED": "true",
        "ORDER_WEBHOOK_RECEIVER_ID": "local-receiver",
        "ORDER_WEBHOOK_SIGNING_SECRET": TEST_SECRET,
    }.items():
        monkeypatch.setenv(name, value)
    with pytest.raises(ValidationError, match="only in the test environment") as error:
        Settings(_env_file=None)
    assert TEST_SECRET not in str(error.value)


@pytest.mark.parametrize("environment", ["production", "development", "staging"])
async def test_non_test_runtime_rejects_enqueue_and_dispatch_before_side_effects(
    monkeypatch, environment
):
    monkeypatch.setattr(settings, "environment", environment)
    monkeypatch.setattr(settings, "order_webhook_enabled", True)
    monkeypatch.setattr(settings, "order_webhook_receiver_id", "local-receiver")
    monkeypatch.setattr(settings, "order_webhook_signing_secret", SecretStr(TEST_SECRET))
    session = SimpleNamespace(flush=AsyncMock(), execute=AsyncMock())
    claim = AsyncMock()
    transport = SimpleNamespace(deliver=AsyncMock())
    monkeypatch.setattr(order_webhook, "_claim_order_webhook", claim)

    with pytest.raises(ValueError, match="only in the test environment"):
        await order_webhook.queue_order_status_event(
            session, history=SimpleNamespace(), order_reference="AT-X"
        )
    with pytest.raises(ValueError, match="only in the test environment"):
        await order_webhook.process_order_webhook_once(transport)
    session.flush.assert_not_awaited()
    session.execute.assert_not_awaited()
    claim.assert_not_awaited()
    transport.deliver.assert_not_awaited()


async def test_disabled_event_capture_and_delivery_do_not_touch_database(monkeypatch):
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "order_webhook_enabled", False)
    session = SimpleNamespace(flush=AsyncMock(), execute=AsyncMock())
    claim = AsyncMock()
    monkeypatch.setattr(order_webhook, "_claim_order_webhook", claim)
    assert (
        await order_webhook.queue_order_status_event(
            session, history=SimpleNamespace(), order_reference="AT-X"
        )
        is None
    )
    assert await order_webhook.process_order_webhook_once(None) is None
    session.flush.assert_not_awaited()
    session.execute.assert_not_awaited()
    claim.assert_not_awaited()


async def test_enabled_delivery_requires_injected_transport_before_claim(monkeypatch):
    monkeypatch.setattr(settings, "environment", "test")
    monkeypatch.setattr(settings, "order_webhook_enabled", True)
    monkeypatch.setattr(settings, "order_webhook_receiver_id", "local-receiver")
    monkeypatch.setattr(settings, "order_webhook_signing_secret", SecretStr(TEST_SECRET))
    claim = AsyncMock()
    monkeypatch.setattr(order_webhook, "_claim_order_webhook", claim)
    with pytest.raises(ValueError, match="explicitly provided"):
        await order_webhook.process_order_webhook_once(None)
    claim.assert_not_awaited()


async def test_invalid_runtime_configuration_fails_before_database_access(monkeypatch):
    monkeypatch.setattr(settings, "environment", "test")
    monkeypatch.setattr(settings, "order_webhook_enabled", True)
    monkeypatch.setattr(settings, "order_webhook_receiver_id", "")
    monkeypatch.setattr(settings, "order_webhook_signing_secret", SecretStr(TEST_SECRET))
    session = SimpleNamespace(flush=AsyncMock(), execute=AsyncMock())
    with pytest.raises(ValueError, match="RECEIVER_ID"):
        await order_webhook.queue_order_status_event(
            session, history=SimpleNamespace(), order_reference="AT-X"
        )
    session.flush.assert_not_awaited()
    session.execute.assert_not_awaited()


@pytest.mark.parametrize("from_status", [None, "rejected"])
async def test_capture_refuses_creation_and_same_status_history(monkeypatch, from_status):
    monkeypatch.setattr(settings, "environment", "test")
    monkeypatch.setattr(settings, "order_webhook_enabled", True)
    monkeypatch.setattr(settings, "order_webhook_receiver_id", "local-receiver")
    monkeypatch.setattr(settings, "order_webhook_signing_secret", SecretStr(TEST_SECRET))
    session = SimpleNamespace(flush=AsyncMock())
    history = SimpleNamespace(from_status=from_status, to_status="rejected")
    with pytest.raises(ValueError, match="real status transition"):
        await order_webhook.queue_order_status_event(
            session, history=history, order_reference="AT-X"
        )
    session.flush.assert_not_awaited()

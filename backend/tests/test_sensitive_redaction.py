from app.modules.notifications import outbox as outbox_service
from app.platform.observability import audit as audit_service
from app.platform.observability.audit import AuditEvent
from app.platform.observability.redaction import redact_sensitive, redact_text

from .conftest import FakeSession


def test_structured_redaction_removes_credentials_from_nested_payloads(monkeypatch):
    monkeypatch.setattr(
        "app.platform.settings.config.settings.internal_mail_token", "mail-token-value"
    )
    payload = {
        "password": "BuyerPassword12!",
        "nested": {
            "otp": "123456",
            "message": "Authorization: Bearer abc.def and token=reset-token",
        },
        "provider": "smtp_password=mail-token-value",
    }

    cleaned = redact_sensitive(payload)
    serialized = str(cleaned)
    for secret in ("BuyerPassword12!", "123456", "abc.def", "reset-token", "mail-token-value"):
        assert secret not in serialized
    assert cleaned["password"] == "[redacted]"
    assert cleaned["nested"]["otp"] == "[redacted]"


async def test_audit_and_outbox_persistence_scrub_sensitive_values(monkeypatch):
    session = FakeSession([])
    await audit_service.record_event(
        session,
        event_type="super_admin_settings_changed",
        new={"smtp_password": "DoNotPersist", "safe": "enabled"},
        reason="reset token=reset-secret",
    )
    event = next(item for item in session.added if isinstance(item, AuditEvent))
    assert event.new_values == {"smtp_password": "[redacted]", "safe": "enabled"}
    assert "reset-secret" not in (event.reason or "")

    async def failed_mail(*_args, **_kwargs):
        raise RuntimeError("SMTP password=DoNotPersist")

    monkeypatch.setattr(outbox_service, "send_business_mail", failed_mail)
    entry = await outbox_service.queue_email(session, "reset-password", "user@example.test", {})
    assert entry is not None
    assert await outbox_service.try_deliver(entry) is False
    assert "DoNotPersist" not in (entry.last_error or "")
    assert "[redacted]" in (entry.last_error or "")


def test_redaction_keeps_non_sensitive_diagnostics_actionable():
    assert (
        redact_text("connection timed out after 5 seconds")
        == "connection timed out after 5 seconds"
    )
    assert redact_sensitive(("token=one-time-value", 7)) == ["token=[redacted]", 7]


def test_redaction_removes_url_credentials_and_invoice_signing_secret(monkeypatch):
    monkeypatch.setattr(
        "app.platform.settings.config.settings.invoice_signing_secret", "invoice-secret-value"
    )
    cleaned = redact_text(
        "postgresql://alphatrade:database-password@db:5432/alphatrade invoice-secret-value"
    )
    assert "database-password" not in cleaned
    assert "invoice-secret-value" not in cleaned
    assert ":[redacted]@db:5432/" in cleaned
    assert cleaned.endswith(" [redacted]")


def test_redaction_removes_email_and_mobile_values_from_free_text():
    cleaned = redact_text("recipient buyer@example.test mobile +94771234567")
    assert "buyer@example.test" not in cleaned
    assert "+94771234567" not in cleaned
    assert cleaned == "recipient [redacted-email] mobile [redacted-phone]"


def test_redaction_removes_signed_invoice_tokens_from_paths():
    token = "eyJhbGciOiJIUzI1NiJ9.eyJ0eXBlIjoiaW52b2ljZV9kb3dubG9hZCJ9.c2lnbmF0dXJl"
    assert redact_text(f"GET /api/v1/invoices/{token}") == "GET /api/v1/invoices/[redacted]"
    assert redact_text(f"/invoices/{token}?download=1") == "/invoices/[redacted]?download=1"
    assert (
        redact_text(f"/api/v1/orders/AT-1/invoice?token={token}")
        == "/api/v1/orders/AT-1/invoice?token=[redacted]"
    )
    # The authenticated download path names an order, not a credential.
    assert redact_text("/api/v1/orders/AT-1/invoice") == "/api/v1/orders/AT-1/invoice"


def test_uvicorn_access_log_never_prints_an_invoice_token():
    import logging

    from app.platform.observability.observability import configure_logging

    configure_logging()
    configure_logging()
    access_logger = logging.getLogger("uvicorn.access")
    record = logging.LogRecord(
        "uvicorn.access",
        logging.INFO,
        __file__,
        1,
        '%s - "%s %s HTTP/%s" %d',
        ("203.0.113.9:443", "GET", "/api/v1/invoices/header.payload.signature", "1.1", 200),
        None,
    )

    assert len(access_logger.filters) == 1
    assert all(log_filter.filter(record) for log_filter in access_logger.filters)
    assert record.getMessage() == '203.0.113.9:443 - "GET /api/v1/invoices/[redacted] HTTP/1.1" 200'

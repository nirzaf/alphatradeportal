from app.platform.observability.audit import AuditEvent, record_event
from app.platform.observability import audit as audit_service
from app.platform.observability.redaction import redact_sensitive, redact_text
from app.modules.notifications import outbox as outbox_service

from .conftest import FakeSession


def test_structured_redaction_removes_credentials_from_nested_payloads(monkeypatch):
    monkeypatch.setattr("app.config.settings.internal_mail_token", "mail-token-value")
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
    assert redact_text("connection timed out after 5 seconds") == "connection timed out after 5 seconds"
    assert redact_sensitive(("token=one-time-value", 7)) == ["token=[redacted]", 7]

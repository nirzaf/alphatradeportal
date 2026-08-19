from datetime import datetime, timezone

from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.notifications import outbox as outbox_service
from .conftest import FakeResult, FakeSession


async def test_outbox_marks_entry_failed_after_retry_budget(monkeypatch):
    async def unavailable_mailer(*_args, **_kwargs):
        raise TimeoutError("SMTP timed out")

    monkeypatch.setattr(outbox_service, "send_business_mail", unavailable_mailer)
    entry = EmailOutbox(
        template="order-confirmation",
        recipient="buyer@example.test",
        data_json={},
        retry_count=0,
        status="pending",
    )

    for attempt in range(outbox_service.MAX_ATTEMPTS):
        assert await outbox_service.try_deliver(entry) is False
        assert entry.retry_count == attempt + 1
        if attempt < outbox_service.MAX_ATTEMPTS - 1:
            assert entry.next_attempt_at is not None
            expected_delay = min(
                outbox_service.RETRY_MAX_SECONDS,
                outbox_service.RETRY_BASE_SECONDS * (2**attempt),
            )
            delay = (entry.next_attempt_at - datetime.now(timezone.utc)).total_seconds()
            assert expected_delay - 1 <= delay <= expected_delay + 1
        else:
            assert entry.next_attempt_at is None

    assert entry.status == "failed"
    assert entry.last_error == "SMTP timed out"
    assert entry.sent_at is None


async def test_sms_outbox_marks_entry_failed_after_retry_budget(monkeypatch):
    async def unavailable_sms(*_args, **_kwargs):
        raise TimeoutError("SMS provider timed out")

    monkeypatch.setattr(outbox_service, "send_transactional_sms", unavailable_sms)
    entry = SmsOutbox(
        recipient="+94770000000",
        message="Order update",
        purpose="order-update",
        retry_count=outbox_service.MAX_ATTEMPTS - 1,
        status="pending",
    )

    assert await outbox_service.try_deliver_sms(entry) is False
    assert entry.retry_count == outbox_service.MAX_ATTEMPTS
    assert entry.status == "failed"
    assert entry.next_attempt_at is None
    assert entry.last_error == "SMS provider timed out"


async def test_outbox_backlog_snapshot_emits_warning(caplog, monkeypatch):
    monkeypatch.setattr("app.config.settings.outbox_pending_warning_threshold", 50)
    monkeypatch.setattr("app.config.settings.outbox_failed_warning_threshold", 1)
    session = FakeSession([
        FakeResult(value=49), FakeResult(value=0), FakeResult(value=3),
        FakeResult(value=2), FakeResult(value=1), FakeResult(value=1),
    ])

    with caplog.at_level("WARNING", logger="alphatrade.outbox"):
        snapshot = await outbox_service.backlog_snapshot(session)

    assert snapshot == {
        "service": "backend",
        "event": "email_outbox_backlog",
        "pending": 49,
        "failed": 0,
        "processing": 3,
        "sms_pending": 2,
        "sms_failed": 1,
        "sms_processing": 1,
        "warning": True,
    }
    assert "email_outbox_backlog" in caplog.text

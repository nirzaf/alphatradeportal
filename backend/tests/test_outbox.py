from app.models.email_outbox import EmailOutbox
from app.services import outbox_service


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

    assert entry.status == "failed"
    assert entry.last_error == "SMTP timed out"
    assert entry.sent_at is None

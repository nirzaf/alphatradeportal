from datetime import datetime, timezone
from unittest.mock import AsyncMock

from app.modules.notifications import outbox as outbox_service
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.sms_outbox import SmsOutbox
from app.platform.observability.observability import get_context
from sqlalchemy.dialects import postgresql

from .conftest import FakeResult, FakeSession


class SessionContext:
    def __init__(self, session):
        self.session = session

    async def __aenter__(self):
        return self.session

    async def __aexit__(self, *_args):
        return False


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


async def test_direct_delivery_telemetry_uses_the_attempt_that_was_sent(monkeypatch):
    events = []

    def capture_event(**kwargs):
        events.append(kwargs)

    async def unavailable_mailer(*_args, **_kwargs):
        raise TimeoutError("SMTP timed out")

    async def unavailable_sms(*_args, **_kwargs):
        raise TimeoutError("SMS provider timed out")

    monkeypatch.setattr(outbox_service, "log_event", capture_event)
    monkeypatch.setattr(outbox_service, "_send_mail_with_delivery_key", unavailable_mailer)
    monkeypatch.setattr(outbox_service, "_send_sms_with_delivery_key", unavailable_sms)

    email_entry = EmailOutbox(
        id=44,
        template="order-status",
        recipient="buyer@example.test",
        data_json={},
        retry_count=0,
        status="pending",
    )
    sms_entry = SmsOutbox(
        id=45,
        recipient="+94770000000",
        message="Order update",
        purpose="order-update",
        retry_count=0,
        status="pending",
    )

    assert await outbox_service.try_deliver(email_entry) is False
    assert await outbox_service.try_deliver_sms(sms_entry) is False

    assert [
        (event["action"], event["attempt"])
        for event in events
        if event["action"] in {"email.delivery.started", "email.delivery.failed"}
    ] == [("email.delivery.started", 1), ("email.delivery.failed", 1)]
    assert [
        (event["action"], event["attempt"])
        for event in events
        if event["action"] in {"sms.delivery.started", "sms.delivery.failed"}
    ] == [("sms.delivery.started", 1), ("sms.delivery.failed", 1)]


async def test_outbox_backlog_snapshot_emits_warning(caplog, monkeypatch):
    monkeypatch.setattr(
        "app.platform.settings.config.settings.outbox_pending_warning_threshold", 50
    )
    monkeypatch.setattr("app.platform.settings.config.settings.outbox_failed_warning_threshold", 1)
    observed_at = datetime(2026, 8, 27, 12, 0, tzinfo=timezone.utc)
    monkeypatch.setattr(outbox_service, "_utcnow", lambda: observed_at)
    oldest_email = observed_at
    oldest_sms = observed_at
    session = FakeSession(
        [
            FakeResult(rows=[(49, 0, 3, 4, oldest_email)]),
            FakeResult(rows=[(2, 1, 1, 1, oldest_sms)]),
        ]
    )

    with caplog.at_level("WARNING", logger="alphatrade.outbox"):
        snapshot = await outbox_service.backlog_snapshot(session)

    assert snapshot == {
        "service": "backend",
        "event": "email_outbox_backlog",
        "pending": 49,
        "failed": 0,
        "processing": 3,
        "retrying": 4,
        "oldest_pending_age_seconds": 0.0,
        "sms_pending": 2,
        "sms_failed": 1,
        "sms_processing": 1,
        "sms_retrying": 1,
        "sms_oldest_pending_age_seconds": 0.0,
        "warning": True,
    }
    assert "email_outbox_backlog" in caplog.text


async def test_claimed_email_propagates_business_correlation_and_worker_parent(monkeypatch):
    claimed_at = datetime.now(timezone.utc)
    entry = outbox_service.ClaimedEmail(
        id=42,
        template="order-status",
        recipient="buyer@example.test",
        data_json="{}",
        retry_count=0,
        entity_type="order",
        entity_id="AT-42",
        correlation_id="business-correlation-42",
        request_id="business-request-42",
        claimed_at=claimed_at,
        claim_token="claim-42",
    )
    session = AsyncMock()
    session.execute = AsyncMock(return_value=FakeResult(value=42))
    monkeypatch.setattr(outbox_service, "async_session", lambda: SessionContext(session))
    captured = {}

    async def capture_mail(*_args, **_kwargs):
        captured["context"] = get_context()

    monkeypatch.setattr(outbox_service, "_send_mail_with_delivery_key", capture_mail)

    assert await outbox_service._deliver_claimed_row(entry, job_id="worker-cycle-42") is True
    assert captured["context"].correlation_id == "business-correlation-42"
    assert captured["context"].request_id == "business-request-42"
    assert captured["context"].parent_correlation_id == "worker-cycle-42"
    session.commit.assert_awaited_once()


async def test_direct_email_delivery_propagates_business_correlation(monkeypatch):
    entry = EmailOutbox(
        id=43,
        template="order-status",
        recipient="buyer@example.test",
        data_json={},
        correlation_id="business-correlation-43",
        request_id="business-request-43",
        status="pending",
    )
    captured = {}

    async def capture_mail(*_args, **_kwargs):
        captured["context"] = get_context()

    monkeypatch.setattr(outbox_service, "_send_mail_with_delivery_key", capture_mail)

    assert await outbox_service.try_deliver(entry, job_id="worker-cycle-43") is True
    assert captured["context"].correlation_id == "business-correlation-43"
    assert captured["context"].request_id == "business-request-43"
    assert captured["context"].parent_correlation_id == "worker-cycle-43"


async def test_due_claims_use_one_atomic_statement_per_channel(monkeypatch):
    email_rows = [
        EmailOutbox(
            id=1,
            template="test",
            recipient="one@example.test",
            data_json={},
            status="pending",
            retry_count=0,
        ),
        EmailOutbox(
            id=2,
            template="test",
            recipient="two@example.test",
            data_json={},
            status="pending",
            retry_count=0,
        ),
    ]
    sms_rows = [
        SmsOutbox(
            id=3,
            recipient="+94770000003",
            message="test",
            purpose="test",
            status="pending",
            retry_count=0,
        )
    ]
    email_session = AsyncMock()
    email_session.execute = AsyncMock(return_value=FakeResult(rows=email_rows))
    sms_session = AsyncMock()
    sms_session.execute = AsyncMock(return_value=FakeResult(rows=sms_rows))
    contexts = [SessionContext(email_session), SessionContext(sms_session)]
    monkeypatch.setattr(outbox_service, "async_session", lambda: contexts.pop(0))

    assert [entry.id for entry in await outbox_service._claim_pending_entries(max_items=20)] == [
        1,
        2,
    ]
    assert [
        entry.id for entry in await outbox_service._claim_pending_sms_entries(max_items=20)
    ] == [3]
    email_session.commit.assert_awaited_once()
    sms_session.commit.assert_awaited_once()
    claim_sql = str(
        email_session.execute.await_args.args[0].compile(dialect=postgresql.dialect())
    ).lower()
    assert "next_attempt_at" in claim_sql
    assert "skip locked" in claim_sql


async def test_stale_claim_recovery_consumes_one_attempt_with_sanitized_reason(monkeypatch):
    email_session = AsyncMock()
    email_session.execute = AsyncMock(return_value=FakeResult(rows=[1]))
    sms_session = AsyncMock()
    sms_session.execute = AsyncMock(return_value=FakeResult(rows=[2]))
    contexts = [SessionContext(email_session), SessionContext(sms_session)]
    monkeypatch.setattr(outbox_service, "async_session", lambda: contexts.pop(0))

    assert await outbox_service._recover_stale_processing_rows() == 1
    assert await outbox_service._recover_stale_sms_processing_rows() == 1
    email_statement = email_session.execute.await_args.args[0]
    sms_statement = sms_session.execute.await_args.args[0]
    for statement in (email_statement, sms_statement):
        compiled = statement.compile(dialect=postgresql.dialect())
        assert outbox_service.STALE_CLAIM_ERROR in compiled.params.values()
        assert "retry_count" in str(statement)
    email_session.commit.assert_awaited_once()
    sms_session.commit.assert_awaited_once()


async def test_flush_pending_delivers_email_and_sms_with_bounded_concurrency(monkeypatch):
    monkeypatch.setattr(outbox_service, "_recover_stale_processing_rows", AsyncMock(return_value=1))
    monkeypatch.setattr(
        outbox_service, "_recover_stale_sms_processing_rows", AsyncMock(return_value=2)
    )
    monkeypatch.setattr(outbox_service, "_claim_pending_entries", AsyncMock(return_value=[10, 11]))
    monkeypatch.setattr(
        outbox_service, "_claim_pending_sms_entries", AsyncMock(return_value=[20, 21])
    )

    active = 0
    peak = 0

    async def delivered(*_args, **_kwargs):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        import asyncio

        await asyncio.sleep(0)
        active -= 1
        return True

    monkeypatch.setattr(outbox_service, "_deliver_claimed_row", delivered)
    monkeypatch.setattr(outbox_service, "_deliver_claimed_sms_row", delivered)

    assert await outbox_service.flush_pending(max_items=20) == 4
    assert peak >= 2

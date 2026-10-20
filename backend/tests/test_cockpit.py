from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from app.modules.catalog.models import ProductImageJob
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.reporting.cockpit_service import (
    _queue_attention_candidates,
    _queue_summary,
    resolve_period,
)

from .conftest import FakeResult, FakeRow, FakeSession


def test_cockpit_defaults_to_current_month_through_today():
    period = resolve_period(None, None, None, now=datetime(2026, 8, 19, 12, tzinfo=timezone.utc))
    assert period.date_from == date(2026, 8, 1)
    assert period.date_to == date(2026, 8, 19)
    assert period.mode == "current_month"


@pytest.mark.parametrize(
    ("date_from", "date_to", "month", "error"),
    [
        (date(2026, 1, 1), None, None, "PERIOD_DATE_RANGE_REQUIRED"),
        (date(2026, 2, 1), date(2026, 1, 31), None, "PERIOD_DATE_RANGE_INVALID"),
        (date(2025, 1, 1), date(2026, 2, 1), None, "PERIOD_RANGE_TOO_LARGE"),
        (date(2026, 1, 1), date(2026, 1, 2), "2026-01", "PERIOD_FILTERS_CONFLICT"),
    ],
)
def test_cockpit_period_validation(date_from, date_to, month, error):
    with pytest.raises(ValueError, match=error):
        resolve_period(date_from, date_to, month, now=datetime(2026, 8, 19, tzinfo=timezone.utc))


def test_cockpit_month_is_inclusive_and_capped_at_today():
    period = resolve_period(None, None, "2026-08", now=datetime(2026, 8, 19, tzinfo=timezone.utc))
    assert period.date_from == date(2026, 8, 1)
    assert period.date_to == date(2026, 8, 19)
    assert period.end.isoformat() == "2026-08-20T00:00:00+00:00"


def test_cockpit_rejects_future_month():
    with pytest.raises(ValueError, match="PERIOD_MONTH_IN_FUTURE"):
        resolve_period(None, None, "2026-09", now=datetime(2026, 8, 19, tzinfo=timezone.utc))


def test_queue_attention_uses_one_precedence_ordered_category_per_queue():
    queues = {
        "email": {"failed": 2, "pending": 30, "status": "critical"},
        "sms": {"failed": 0, "pending": 30, "status": "healthy"},
        "imageEnhancement": {"failed": 1, "pending": 0, "status": "critical"},
        "mediaProcessing": {"failed": 4, "pending": 0, "status": "degraded"},
        "productUpload": {"failed": 0, "pending": 0, "status": "unknown"},
    }

    items = _queue_attention_candidates(queues, pending_threshold=25)

    assert [(item["code"], item["count"], item["severity"]) for item in items] == [
        ("failed_email", 2, "critical"),
        ("sms_backlog", 30, "warning"),
        ("image_failures", 1, "warning"),
        ("media_failures", 4, "warning"),
        ("product_upload_queue_health", 1, "warning"),
    ]
    assert len({item["code"].split("_")[0] for item in items}) == len(items)


def test_new_queue_failure_is_critical_only_when_reported_status_is_critical():
    queues = {
        "email": {"failed": 0, "pending": 0, "status": "healthy"},
        "sms": {"failed": 0, "pending": 0, "status": "healthy"},
        "imageEnhancement": {"failed": 0, "pending": 0, "status": "healthy"},
        "mediaProcessing": {"failed": 1, "pending": 0, "status": "critical"},
        "productUpload": {"failed": 1, "pending": 0, "status": "healthy"},
    }

    items = _queue_attention_candidates(queues, pending_threshold=25)

    assert [(item["code"], item["severity"]) for item in items] == [
        ("media_failures", "critical"),
        ("product_upload_failures", "warning"),
    ]


class QueueSession(FakeSession):
    def get_bind(self):
        return SimpleNamespace(dialect=SimpleNamespace(name="sqlite"))


@pytest.mark.asyncio
async def test_queue_summary_reports_health_metrics_and_completion_latency():
    now = datetime.now(timezone.utc)
    aggregate = FakeRow(
        pending=2,
        processing=1,
        failed=0,
        completed=4,
        provider_pending=0,
        oldest_pending_at=now - timedelta(seconds=10),
        oldest_provider_pending_at=None,
        retrying=0,
        expired_claims=0,
        claim_lost=0,
        last_completed_at=now,
        provider_latency_ms=321.4,
    )
    queue = await _queue_summary(
        QueueSession(
            [
                FakeResult(rows=[("pending", 2), ("processing", 1), ("sent", 4)]),
                FakeResult(rows=[aggregate]),
                FakeResult(value=1250.4),
            ]
        ),
        ProductImageJob,
        statuses=("pending", "processing", "sent", "failed"),
        completed_statuses=("sent",),
        worker_heartbeat_at=now,
    )

    assert queue["status"] == "healthy"
    assert queue["pending"] == 2
    assert queue["processing"] == 1
    assert queue["completed"] == 4
    assert queue["statusCounts"] == {"pending": 2, "processing": 1, "sent": 4}
    assert queue["completionLatencyMs"] == 1250.4
    assert queue["providerLatencyMs"] == 321.4


@pytest.mark.asyncio
async def test_queue_summary_marks_failed_and_claim_lost_work_critical():
    aggregate = FakeRow(
        pending=0,
        processing=1,
        failed=1,
        completed=0,
        provider_pending=1,
        oldest_pending_at=None,
        oldest_provider_pending_at=None,
        retrying=0,
        expired_claims=1,
        claim_lost=1,
        last_completed_at=None,
    )
    queue = await _queue_summary(
        QueueSession(
            [
                FakeResult(rows=[("processing", 1), ("failed", 1), ("provider_pending", 1)]),
                FakeResult(rows=[aggregate]),
                FakeResult(value=None),
            ]
        ),
        EmailOutbox,
        statuses=("pending", "processing", "provider_pending", "failed"),
        processing_statuses=("processing", "provider_pending"),
        worker_heartbeat_at=datetime.now(timezone.utc),
    )

    assert queue["status"] == "critical"
    assert queue["terminalFailed"] == 1
    assert queue["expiredClaims"] == 1
    assert queue["claimLost"] == 1

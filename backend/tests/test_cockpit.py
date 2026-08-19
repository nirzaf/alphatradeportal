from datetime import date, datetime, timezone

import pytest

from app.modules.reporting.cockpit_service import resolve_period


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

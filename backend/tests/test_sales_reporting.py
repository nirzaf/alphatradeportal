"""Pure sales contracts: dates, exact arithmetic, coverage and CSV safety."""

import csv
import io
from datetime import date, datetime, timezone

import pytest
from app.modules.reporting.sales_export import safe_text, serialize_csv
from app.modules.reporting.sales_periods import canonical_target_period, normalize_segment
from app.modules.reporting.sales_schemas import SalesFilters, SalesReport, SalesStaffRow
from app.modules.reporting.sales_service import project_metrics, resolve_period
from fastapi import HTTPException
from pydantic import ValidationError

NOW = datetime(2026, 10, 29, 12, tzinfo=timezone.utc)


def test_colombo_inclusive_dates_and_default_month():
    period = resolve_period(SalesFilters(), NOW)
    assert period.start_utc.isoformat() == "2026-09-30T18:30:00+00:00"
    assert period.end_exclusive_utc.isoformat() == "2026-10-31T18:30:00+00:00"
    assert canonical_target_period("weekly", date(2026, 12, 28)) == date(2027, 1, 4)
    assert canonical_target_period("monthly", date(2028, 2, 1)) == date(2028, 3, 1)


@pytest.mark.parametrize(
    "values",
    [
        {"date_from": "2026-10-01"},
        {"date_from": "2026-10-02", "date_to": "2026-10-01"},
        {"date_from": "2026-01-01", "date_to": "2027-01-02"},
        {"status": ["cancelled"]},
        {"unassigned_only": True, "sales_owner_id": 1},
        {"segment_mode": "value"},
        {"segment_mode": "all", "segment": "retail"},
        {"sales_owner_id": True},
        {"limit": False},
        {"unassigned_only": "yes"},
        {"unassigned_only": 1},
        {"sales_owner_id": 1.5},
        {"sort": "id;DROP TABLE orders"},
    ],
)
def test_invalid_filters(values):
    with pytest.raises(ValidationError):
        SalesFilters(**values)


def test_segment_and_status_normalization():
    assert normalize_segment("  ＲＥＴＡＩＬ   Shop  ") == ("retail   shop", "ＲＥＴＡＩＬ   Shop")
    filters = SalesFilters(
        basis="order_activity",
        status=["submitted", "approved", "submitted"],
        segment_mode="value",
        segment="  RETAIL  ",
        currency="usd",
    )
    assert filters.status == ["approved", "submitted"]
    assert filters.segment == "retail"
    assert filters.currency == "USD"


def test_independent_coverage_and_exact_large_strings():
    metrics, coverage = project_metrics(
        {
            "known_net_sales_value": "9007199254740993.25",
            "known_net_base_pieces": "900719925474099312",
            "unknown_piece_composition_line_count": 1,
        },
        "delivered_sales",
    )
    assert metrics.net_sales_value == "9007199254740993.25"
    assert metrics.net_base_pieces is None
    assert metrics.known_net_base_pieces == "900719925474099312"
    assert coverage.value_complete and not coverage.quantity_complete
    _, quality = project_metrics({"undated_delivered_order_count": 1}, "delivered_sales")
    assert not quality.value_complete


@pytest.mark.parametrize(
    "text", ["=SUM(1,2)", " +cmd", "\t-1", "\ufeff@cmd", "\x00 ＝1", "\u200b＋1", "\r\n@x"]
)
def test_formula_text_is_neutralized(text):
    assert safe_text(text) == "'" + text


def fixture_report():
    metrics, coverage = project_metrics(
        {
            "order_count": 2,
            "delivered_order_count": 2,
            "known_net_sales_value": "200.00",
            "known_net_base_pieces": "14",
        },
        "delivered_sales",
    )
    return SalesReport(
        basis="delivered_sales",
        as_of_utc=NOW,
        currency="LKR",
        period=resolve_period(SalesFilters(), NOW),
        summary=metrics,
        coverage=coverage,
        rows=[
            SalesStaffRow(
                **metrics.model_dump(),
                sales_owner_id=17,
                staff_name='=SUM(1,2) "தமிழ்"\nසිංහල',
                account_status="active",
                coverage=coverage,
            )
        ],
        page=1,
        limit=25,
        total_count=1,
    )


def test_csv_round_trip_and_independent_limits(monkeypatch):
    report = fixture_report()
    parsed = list(csv.DictReader(io.StringIO(serialize_csv(report).decode())))
    assert parsed[0]["staff_name"] == "'" + report.rows[0].staff_name
    assert parsed[0]["known_net_sales_value"] == "200.00"
    report.total_count = 10001
    with pytest.raises(HTTPException) as raised:
        serialize_csv(report)
    assert raised.value.status_code == 413
    report.total_count = 1
    monkeypatch.setattr("app.modules.reporting.sales_export.MAX_EXPORT_BYTES", 100)
    with pytest.raises(HTTPException):
        serialize_csv(report)


def test_csv_empty_has_headers_and_no_data():
    report = fixture_report()
    report.rows = []
    report.total_count = 0
    assert list(csv.DictReader(io.StringIO(serialize_csv(report).decode()))) == []


@pytest.mark.parametrize(
    "dates",
    [
        {"date_from": "9999-12-01", "date_to": "9999-12-31"},
        {"date_from": "9999-12-31", "date_to": "9999-12-31"},
        {"date_from": "0001-01-01", "date_to": "0001-01-01"},
    ],
)
def test_unrepresentable_utc_or_exclusive_calendar_bounds_are_422(dates):
    with pytest.raises(HTTPException) as raised:
        resolve_period(SalesFilters(**dates), NOW)
    assert raised.value.status_code == 422
    assert raised.value.detail == "REPORT_PERIOD_INVALID"


def test_upper_calendar_target_bound_is_422():
    from app.modules.reporting.sales_periods import month_end

    with pytest.raises(HTTPException) as raised:
        month_end(date(9999, 12, 1))
    assert raised.value.status_code == 422
    with pytest.raises(HTTPException):
        canonical_target_period("weekly", date(9999, 12, 27))

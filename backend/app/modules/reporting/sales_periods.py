"""Sales calendar only; existing UTC dashboards deliberately use their own resolver."""

import unicodedata
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import HTTPException

SALES_TIMEZONE = "Asia/Colombo"
COLOMBO = ZoneInfo(SALES_TIMEZONE)


def normalize_segment(value: str | None) -> tuple[str | None, str | None]:
    # Match the captured buyer business-type convention exactly: preserve the
    # bounded display label and normalize its key, including interior spacing.
    label = (value or "").strip()
    key = unicodedata.normalize("NFKC", label).strip().casefold()
    if len(key) > 240:
        raise ValueError("REPORT_SEGMENT_INVALID")
    return (key, label) if key else (None, None)


def utc_boundary(day: date) -> datetime:
    try:
        return datetime.combine(day, time.min, COLOMBO).astimezone(timezone.utc)
    except (ValueError, OverflowError) as exc:
        raise HTTPException(422, "REPORT_PERIOD_INVALID") from exc


def month_end(start: date) -> date:
    try:
        return date(start.year + (start.month == 12), start.month % 12 + 1, 1)
    except (ValueError, OverflowError) as exc:
        raise HTTPException(422, "REPORT_PERIOD_INVALID") from exc


def canonical_target_period(kind: str, start: date) -> date:
    if kind == "weekly" and start.weekday() == 0:
        try:
            return start + timedelta(days=7)
        except (ValueError, OverflowError) as exc:
            raise HTTPException(422, "REPORT_PERIOD_INVALID") from exc
    if kind == "monthly" and start.day == 1:
        return month_end(start)
    raise HTTPException(422, "REPORT_PERIOD_INVALID")


def validate_target_window(start: date, end: date, now: datetime) -> None:
    today = now.astimezone(COLOMBO).date()
    if end <= today:
        raise HTTPException(409, "SALES_TARGET_PERIOD_CLOSED")
    if start > today + timedelta(days=366):
        raise HTTPException(422, "REPORT_PERIOD_TOO_LARGE")

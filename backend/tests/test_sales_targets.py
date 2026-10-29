"""Pure goal validation and deterministic spec fixture progress."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from app.modules.reporting.sales_schemas import TargetCreate, TargetPatch
from app.modules.reporting.target_service import metric_progress, progress_status
from pydantic import ValidationError

NOW = datetime(2026, 10, 29, 12, tzinfo=timezone.utc)


def payload(**changes):
    return (
        dict(
            user_id=17,
            period_kind="monthly",
            period_start="2026-10-01",
            value_target="250.00",
            quantity_target_pieces=20,
            reason="October target agreed with team.",
            operation_id=str(uuid4()),
        )
        | changes
    )


@pytest.mark.parametrize(
    "changes",
    [
        {"value_target": "NaN"},
        {"value_target": "Infinity"},
        {"value_target": "0"},
        {"value_target": "1.001"},
        {"value_target": True},
        {"value_target": 1.25},
        {"value_target": "1000000000000.00"},
        {"quantity_target_pieces": True},
        {"quantity_target_pieces": 1.5},
        {"quantity_target_pieces": "20"},
        {"user_id": True},
        {"quantity_target_pieces": 2147483648},
        {"quantity_target_pieces": 0},
        {"value_target": None, "quantity_target_pieces": None},
        {"currency": "USD"},
        {"reason": " short "},
        {"extra": "no"},
    ],
)
def test_target_rejects_invalid_inputs(changes):
    with pytest.raises(ValidationError):
        TargetCreate(**payload(**changes))


def test_canonical_numeric_hash_input_and_patch_semantics():
    assert TargetCreate(**payload(value_target="250")).value_target == "250.00"
    patch = TargetPatch(
        expected_version=3,
        quantity_target_pieces=None,
        reason="Remove quantity goal after agreement.",
    )
    assert "quantity_target_pieces" in patch.model_fields_set
    assert "value_target" not in patch.model_fields_set
    with pytest.raises(ValidationError):
        TargetPatch(
            expected_version=True, value_target="30", reason="A meaningful reason for editing."
        )
    with pytest.raises(ValidationError):
        TargetPatch(expected_version=1, reason="A meaningful reason for editing.")


def test_return_reversal_fixture_and_status_precedence():
    value = metric_progress(Decimal("250"), "200.00", True)
    quantity = metric_progress(20, "14", True, pieces=True)
    assert value.percent == "80.00" and value.remaining == "50.00"
    assert quantity.percent == "70.00" and quantity.remaining == "6"
    start, end = NOW - timedelta(days=10), NOW + timedelta(days=2)
    assert progress_status("active", start, end, NOW, value, quantity) == "in_progress"
    value = metric_progress(Decimal("250"), "300.00", True)
    quantity = metric_progress(20, "26", True, pieces=True)
    assert value.percent == "120.00" and value.visual_percent == "100.00"
    assert quantity.percent == "130.00" and quantity.visual_percent == "100.00"
    assert progress_status("active", start, end, NOW, value, quantity) == "achieved"
    incomplete = metric_progress(20, "14", False, pieces=True)
    assert (
        incomplete.achieved is None
        and incomplete.percent is None
        and incomplete.known_achieved == "14"
    )
    assert progress_status("cancelled", start, end, NOW, value, incomplete) == "cancelled"
    assert (
        progress_status("active", NOW + timedelta(days=2), end, NOW, value, incomplete)
        == "incomplete_data"
    )
    assert (
        progress_status("active", NOW + timedelta(days=2), end, NOW, value, quantity) == "upcoming"
    )
    assert (
        progress_status(
            "active",
            start,
            NOW - timedelta(seconds=1),
            NOW,
            None,
            metric_progress(20, "14", True, pieces=True),
        )
        == "ended_below_target"
    )
    assert metric_progress(None, "0", True) is None

"""A future 074 continuation must bind the original protected 069 records."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import pytest
from scripts import recovery_release_plan as policy

from tests import test_recovery_074_origin_records as origin
from tests import test_recovery_controlled_release as existing


@pytest.fixture
def operator(monkeypatch):
    return existing.operator.__wrapped__(monkeypatch)


@pytest.fixture
def resume(operator, monkeypatch, tmp_path):
    _old_plan, _old_result, stage, state, _marker, rows = existing.make_resume_fixture(
        operator, tmp_path, monkeypatch
    )
    plan, values = origin.records.__wrapped__()
    stamp = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    plan["created_at"] = stamp
    plan["recovery_point"]["created_at"] = stamp
    plan["validation_job"]["completed_at"] = stamp
    plan["approved_candidate_sha"] = "d" * 40
    plan["resume_from"]["plan_sha256"] = "a" * 64
    values["marker"]["plan_sha256"] = "a" * 64
    values["prepared"]["plan_sha256"] = "a" * 64
    state["db"] = "1" * 64
    state["containers"][0]["id"] = "1" * 64
    state["containers"][1]["id"] = "2" * 64
    rows[0]["Id"] = "1" * 64
    rows[1]["Id"] = "2" * 64
    values["runtime_state"] = state
    raw = origin.bind(plan, values)
    prior = operator.ROOT / ("prepared-" + "a" * 64)
    (prior / "prepared.json").write_bytes(raw["prepared"])
    (prior / "runtime-state.json").write_bytes(raw["runtime_state"])
    operator.PENDING_MARKER.write_bytes(raw["marker"])
    operator.TOOL = Path(__file__).resolve().parents[2] / "scripts/recovery_release_plan.py"

    def run(*args):
        if "diff" in args:
            return "backend/app/migrations/versions/074_promotion_attribution.py"
        return "b" * 40

    monkeypatch.setattr(operator, "run", run)
    return plan, {"plan_sha256": policy.digest(plan)}, stage, raw


def test_original_069_records_are_archived_and_bound_to_074_without_enabling_activation(
    operator, resume
):
    plan, result, stage, raw = resume
    state_path = operator.prepare_activation_resume(plan, result, stage)
    assert json.loads(state_path.read_text())["db"] == "1" * 64
    assert (stage / "superseded-activation-pending.json").read_bytes() == raw["marker"]
    marker = json.loads(operator.PENDING_MARKER.read_text())
    assert marker["target_schema"] == "074_promotion_attribution"
    assert marker["resumed_from"] == {"plan_sha256": "a" * 64, "candidate_sha": "b" * 40}
    assert operator.prepare_activation_resume(plan, result, stage) == state_path
    with pytest.raises(ValueError, match="complete validated isolated evidence"):
        operator.activation_gate(plan, result)


@pytest.mark.parametrize("record", ["marker", "prepared", "runtime_state"])
def test_changed_original_record_is_rejected_before_rebinding(operator, resume, record):
    plan, result, stage, raw = resume
    prior = operator.ROOT / ("prepared-" + "a" * 64)
    path = {
        "marker": operator.PENDING_MARKER,
        "prepared": prior / "prepared.json",
        "runtime_state": prior / "runtime-state.json",
    }[record]
    path.write_bytes(path.read_bytes() + b" ")
    marker_before = operator.PENDING_MARKER.read_bytes()
    with pytest.raises(ValueError, match="digest mismatch"):
        operator.prepare_activation_resume(plan, result, stage)
    assert operator.PENDING_MARKER.read_bytes() == marker_before
    assert not (stage / "runtime-state.json").exists()
    assert not (stage / "superseded-activation-pending.json").exists()


def test_modified_earlier_migration_is_rejected_before_rebinding(operator, resume, monkeypatch):
    plan, result, stage, raw = resume
    monkeypatch.setattr(
        operator,
        "run",
        lambda *args: (
            "backend/app/migrations/versions/063_inventory_ledger.py"
            if "diff" in args
            else "b" * 40
        ),
    )
    with pytest.raises(ValueError, match="earlier migration source changed"):
        operator.prepare_activation_resume(plan, result, stage)
    assert operator.PENDING_MARKER.read_bytes() == raw["marker"]
    assert not (stage / "runtime-state.json").exists()


def test_oversized_original_record_is_rejected_before_rebinding(operator, resume):
    plan, result, stage, raw = resume
    prior = operator.ROOT / ("prepared-" + "a" * 64)
    (prior / "prepared.json").write_bytes(b" " * (policy.MAX_BYTES + 1))
    with pytest.raises(ValueError, match="invalid original record size"):
        operator.prepare_activation_resume(plan, result, stage)
    assert operator.PENDING_MARKER.read_bytes() == raw["marker"]
    assert not (stage / "runtime-state.json").exists()


def test_074_retry_rejects_a_changed_original_reference(operator, resume):
    plan, result, stage, _raw = resume
    operator.prepare_activation_resume(plan, result, stage)
    marker = json.loads(operator.PENDING_MARKER.read_text())
    marker["resumed_from"]["candidate_sha"] = "e" * 40
    operator.PENDING_MARKER.write_text(json.dumps(marker))
    with pytest.raises(ValueError, match="074 retry does not match"):
        operator.prepare_activation_resume(plan, result, stage)

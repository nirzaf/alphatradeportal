"""Current 074 recovery blockers; no operator or database actions are run."""

from __future__ import annotations

import json
import shutil
import types
from pathlib import Path

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from scripts import check_migration_safety
from scripts import recovery_release_plan as policy

from tests.test_recovery_controlled_release import make_resume_fixture

ROOT = Path(__file__).resolve().parents[2]
OPERATOR = ROOT / "scripts/recovery-controlled-release.sh"
TARGET = "074_promotion_attribution"


@pytest.fixture
def operator_module(monkeypatch):
    source = OPERATOR.read_text().split("<<'PY'\n", 1)[1].rsplit("\nPY", 1)[0]
    module = types.ModuleType("operator_074_boundary_test")
    exec(compile(source, str(OPERATOR), "exec"), module.__dict__)

    def forbidden(*_args, **_kwargs):
        pytest.fail("a rejected 074 resume must not access the runtime")

    monkeypatch.setattr(module, "run", forbidden)
    return module


def test_074_resume_without_bound_origin_preserves_pending_069_activation(
    operator_module, monkeypatch, tmp_path
):
    plan, result, stage, _state, old_marker, _rows = make_resume_fixture(
        operator_module, tmp_path, monkeypatch
    )
    plan.update(version=4, target_schema=TARGET)
    old_stage = operator_module.ROOT / ("prepared-" + "a" * 64)
    previous_state = (old_stage / "runtime-state.json").read_bytes()
    previous_prepared = (old_stage / "prepared.json").read_bytes()

    def forbidden(*_args, **_kwargs):
        pytest.fail("a target mismatch must be rejected before runtime inspection")

    monkeypatch.setattr(operator_module, "run", forbidden)
    monkeypatch.setattr(operator_module, "inventory", forbidden)
    with pytest.raises(ValueError, match="074 resume origin is missing"):
        operator_module.prepare_activation_resume(plan, result, stage)

    assert operator_module.PENDING_MARKER.read_bytes() == old_marker
    assert (old_stage / "runtime-state.json").read_bytes() == previous_state
    assert (old_stage / "prepared.json").read_bytes() == previous_prepared
    assert list(stage.iterdir()) == []


def test_relabeling_a_synthetic_069_marker_does_not_create_a_074_resume(
    operator_module, monkeypatch, tmp_path
):
    plan, result, stage, _state, _old_marker, _rows = make_resume_fixture(
        operator_module, tmp_path, monkeypatch
    )
    plan.update(version=4, target_schema=TARGET)
    plan["resume_from"] = {"plan_sha256": "a" * 64, "candidate_sha": "b" * 40}
    marker = json.loads(operator_module.PENDING_MARKER.read_text())
    marker["target_schema"] = TARGET
    tampered = json.dumps(marker, sort_keys=True).encode()
    operator_module.PENDING_MARKER.write_bytes(tampered)

    with pytest.raises(ValueError, match="074 retry does not match the original continuation"):
        operator_module.prepare_activation_resume(plan, result, stage)

    assert operator_module.PENDING_MARKER.read_bytes() == tampered
    assert list(stage.iterdir()) == []


def test_source_graph_cannot_be_accepted_as_the_069_release_profile():
    config = Config(str(ROOT / "backend/alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "backend/app/migrations"))
    revisions = ScriptDirectory.from_config(config)
    assert revisions.get_heads() == [TARGET]
    chain = []
    revision = revisions.get_revision(TARGET)
    while revision is not None:
        chain.append(revision.revision)
        if revision.revision == policy.PRE_SCHEMA:
            break
        revision = revisions.get_revision(revision.down_revision)
    assert chain[-1] == policy.PRE_SCHEMA
    measured = {"head": TARGET, "chain": list(reversed(chain))}
    profile = policy.plan_profile(3)
    plan = {
        "version": 3,
        "pre_schema": profile["pre_schema"],
        "target_schema": profile["target_schema"],
    }
    with pytest.raises(policy.PlanError, match="head or revision chain mismatch"):
        policy.validate_migration_image_graph(plan, json.dumps(measured))


def test_pre_074_source_is_rejected_after_the_actual_074_migration(tmp_path):
    source = ROOT / "backend/app/migrations/versions"
    previous = tmp_path / "backend/app/migrations/versions"
    previous.mkdir(parents=True)
    for path in source.glob("*.py"):
        if path.name[:3].isdigit() and int(path.name[:3]) <= 69:
            shutil.copy2(path, previous / path.name)
    assert (previous / "069_staff_low_stock_alerts.py").is_file()

    result = check_migration_safety.check_database_revision(ROOT, TARGET, tmp_path)
    assert result["status"] == "blocked"
    assert any(
        issue["code"] == "rollback_incompatible_migration"
        and issue["path"].endswith("074_promotion_attribution.py")
        for issue in result["errors"]
    )


def test_074_review_profile_cannot_activate_without_qualified_evidence(operator_module):
    assert policy.plan_profile(4)["name"] == "schema-058-to-074-review-only"
    with pytest.raises(ValueError, match="review-only"):
        operator_module.activation_gate({"version": 4}, {})


def test_074_review_profile_cannot_start_operator_build(operator_module, monkeypatch):
    monkeypatch.setattr(
        operator_module,
        "read_protected",
        lambda _path: {
            "action": "BUILD_IMMUTABLE_RELEASE_INPUTS",
            "profile_version": 4,
            "approved_candidate_sha": "a" * 40,
        },
    )
    with pytest.raises(ValueError, match="root-reviewed candidate build request"):
        operator_module.bootstrap_build()

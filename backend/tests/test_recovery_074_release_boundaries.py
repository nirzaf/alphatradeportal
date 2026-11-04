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
    heads = revisions.get_heads()
    assert len(heads) == 1
    source_head = heads[0]
    chain = []
    revision = revisions.get_revision(source_head)
    while revision is not None:
        chain.append(revision.revision)
        if revision.revision == policy.PRE_SCHEMA:
            break
        revision = revisions.get_revision(revision.down_revision)
    assert chain[-1] == policy.PRE_SCHEMA
    measured = {"head": source_head, "chain": list(reversed(chain))}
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
    assert policy.plan_profile(4)["name"] == "schema-058-to-074"
    with pytest.raises(ValueError, match="complete validated isolated evidence"):
        operator_module.activation_gate({"version": 4}, {})


def test_074_build_rejects_incomplete_candidate_identity(operator_module, monkeypatch):
    monkeypatch.setattr(
        operator_module,
        "read_protected",
        lambda _path: {
            "action": "BUILD_IMMUTABLE_RELEASE_INPUTS",
            "profile_version": 4,
            "approved_candidate_sha": "a" * 39,
        },
    )
    with pytest.raises(ValueError, match="root-reviewed candidate build request"):
        operator_module.bootstrap_build()


@pytest.mark.parametrize("failure", [None, "migration", "schema", "product", "fence", "evidence"])
def test_074_checkpoint_chain_stops_at_first_failure_and_retains_prior_records(
    operator_module, monkeypatch, tmp_path, failure
):
    operator = operator_module
    chain = list(policy.MIGRATION_CHAIN_058_TO_074)
    plan = {"version": 4, "pre_schema": chain[0], "target_schema": chain[-1]}
    result = {"plan_sha256": operator.canonical(plan), "migration_chain": chain}
    identity = {"count": 2, "sha256": "a" * 64}
    database = "b" * 64
    state = {"revision": chain[0], "fences": 0}
    migrations = []
    operator.TOOL = ROOT / "scripts/recovery_release_plan.py"
    operator.STATE_FILE = tmp_path / "runtime-state.json"
    monkeypatch.setattr(operator, "protected", lambda p, **_kw: p)
    monkeypatch.setattr(operator, "runtime_state", lambda: {"db": database})
    monkeypatch.setattr(operator, "verify_503", lambda: None)

    def fence():
        state["fences"] += 1
        if failure == "fence" and state["fences"] == 6:
            raise ValueError("fence failed")

    def query(_db, sql):
        assert _db == database
        if sql == "SELECT version_num FROM alembic_version":
            return state["revision"]
        assert sql == operator.PRODUCT_IDENTITY_SQL
        value = dict(identity)
        if failure == "product" and len(migrations) == 3:
            value["count"] += 1
        return json.dumps(value)

    def migrate(*_args, revision):
        migrations.append(revision)
        if len(migrations) == 3 and failure == "migration":
            raise ValueError("migration failed")
        if not (len(migrations) == 3 and failure == "schema"):
            state["revision"] = revision

    original_write = operator.write_private_file_once

    def write(path, contents):
        if failure == "evidence" and len(migrations) == 3:
            raise OSError("checkpoint write failed")
        return original_write(path, contents)

    monkeypatch.setattr(operator, "collect_fence", fence)
    monkeypatch.setattr(operator, "sql", query)
    monkeypatch.setattr(operator, "isolated_migration", migrate)
    monkeypatch.setattr(operator, "write_private_file_once", write)
    args = (plan, result, tmp_path, tmp_path / "override", {}, database, tmp_path, identity)
    if failure:
        with pytest.raises((ValueError, OSError)):
            operator.migrate_074_revisions(*args)
        assert migrations == chain[1:4]
        expected = chain[1:3]
    else:
        operator.migrate_074_revisions(*args)
        assert migrations == chain[1:]
        expected = chain[1:]
    records = sorted(tmp_path.glob("migration-checkpoint-*.json"))
    assert len(records) == len(expected)
    for path, revision in zip(records, expected):
        record = json.loads(path.read_text())
        assert record["revision"] == revision
        assert record["plan_sha256"] == result["plan_sha256"]
        assert record["product_identity"] == identity
        assert path.stat().st_mode & 0o777 == 0o600


@pytest.mark.parametrize("damage", ["chain", "existing_record", "advanced_schema"])
def test_074_checkpoints_reject_unreviewed_chain_or_attempt_before_migration(
    operator_module, monkeypatch, tmp_path, damage
):
    operator = operator_module
    chain = list(policy.MIGRATION_CHAIN_058_TO_074)
    plan = {"version": 4, "pre_schema": chain[0], "target_schema": chain[-1]}
    result = {"plan_sha256": operator.canonical(plan), "migration_chain": chain}
    database = "b" * 64
    operator.TOOL = ROOT / "scripts/recovery_release_plan.py"
    operator.STATE_FILE = tmp_path / "runtime-state.json"
    monkeypatch.setattr(operator, "runtime_state", lambda: {"db": database})
    monkeypatch.setattr(operator, "protected", lambda path, **_kw: path)
    monkeypatch.setattr(operator, "sql", lambda *_args: chain[2])
    monkeypatch.setattr(
        operator,
        "isolated_migration",
        lambda *_a, **_kw: pytest.fail("must reject before migration"),
    )
    if damage == "chain":
        result["migration_chain"] = chain[:3] + chain[4:]
    elif damage == "existing_record":
        (tmp_path / ("migration-checkpoint-" + chain[1] + ".json")).write_text("original")
    with pytest.raises(ValueError):
        operator.migrate_074_revisions(
            plan, result, tmp_path, tmp_path / "override", {}, database, tmp_path, {}
        )
    if damage == "existing_record":
        assert (tmp_path / ("migration-checkpoint-" + chain[1] + ".json")).read_text() == "original"

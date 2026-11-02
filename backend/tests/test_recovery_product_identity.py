"""The 074 operator records only bounded product identity under a fence."""

from __future__ import annotations

import json

import pytest

from tests import test_recovery_controlled_release as existing

DB = "a" * 64
BASE = {"count": 2, "sha256": "b" * 64}


@pytest.fixture
def operator(monkeypatch):
    return existing.operator.__wrapped__(monkeypatch)


@pytest.fixture
def observation(operator, monkeypatch, tmp_path):
    plan = {"version": 4, "pre_schema": "058", "target_schema": "074"}
    result = {"plan_sha256": operator.canonical(plan)}
    operator.STATE_FILE = tmp_path / "runtime-state.json"
    monkeypatch.setattr(operator, "runtime_state", lambda: {"db": DB})
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator, "verify_503", lambda: None)
    monkeypatch.setattr(operator, "collect_fence", lambda: {})

    def query(_db, statement):
        if statement == "SHOW listen_addresses":
            return "localhost"
        if statement == "SELECT version_num FROM alembic_version":
            return "058"
        assert statement == operator.PRODUCT_IDENTITY_SQL
        return json.dumps(BASE)

    monkeypatch.setattr(operator, "sql", query)
    return plan, result, tmp_path


def test_records_only_plan_bound_count_and_digest(observation, operator):
    plan, result, stage = observation
    assert operator.observe_product_identity(stage, plan, result, DB, "before") == BASE
    path = stage / "product-identity-before.json"
    record = json.loads(path.read_text())
    assert record == {
        "plan_sha256": result["plan_sha256"],
        "database_container": DB,
        "schema": "058",
        "phase": "before",
        "identity": BASE,
    }
    assert path.stat().st_mode & 0o777 == 0o600
    assert operator.observe_product_identity(stage, plan, result, DB, "before") == BASE


@pytest.mark.parametrize(
    "invalid",
    [
        {"count": 100001, "sha256": "b" * 64},
        {"count": True, "sha256": "b" * 64},
        {"count": -1, "sha256": "b" * 64},
        {"count": 2, "sha256": "bad"},
        {"count": 2, "sha256": "b" * 64, "extra": 1},
    ],
)
def test_invalid_or_over_limit_observation_fails_closed(
    observation, operator, monkeypatch, invalid
):
    plan, result, stage = observation
    original = operator.sql
    monkeypatch.setattr(
        operator,
        "sql",
        lambda db, query: (
            json.dumps(invalid) if query == operator.PRODUCT_IDENTITY_SQL else original(db, query)
        ),
    )
    with pytest.raises(ValueError, match="invalid or over-limit"):
        operator.observe_product_identity(stage, plan, result, DB, "before")
    assert not list(stage.glob("product-identity-*.json"))


def test_fence_loss_rejects_observation_before_writing_evidence(observation, operator, monkeypatch):
    plan, result, stage = observation
    calls = []

    def fence():
        calls.append(True)
        if len(calls) == 2:
            raise ValueError("fence lost")
        return {}

    monkeypatch.setattr(operator, "collect_fence", fence)
    with pytest.raises(ValueError, match="fence lost"):
        operator.observe_product_identity(stage, plan, result, DB, "before")
    assert not list(stage.glob("product-identity-*.json"))


def test_schema_change_during_observation_stops_before_writing_evidence(
    observation, operator, monkeypatch
):
    plan, result, stage = observation
    original = operator.sql
    schemas = iter(["058", "074"])
    monkeypatch.setattr(
        operator,
        "sql",
        lambda db, query: (
            next(schemas)
            if query == "SELECT version_num FROM alembic_version"
            else original(db, query)
        ),
    )
    with pytest.raises(ValueError, match="fence or schema changed"):
        operator.observe_product_identity(stage, plan, result, DB, "before")
    assert not list(stage.glob("product-identity-*.json"))


@pytest.mark.parametrize("damage", ["plan", "database", "schema", "existing"])
def test_binding_or_evidence_mismatch_stops_without_overwriting(
    observation, operator, monkeypatch, damage
):
    plan, result, stage = observation
    path = stage / "product-identity-before.json"
    if damage == "plan":
        result["plan_sha256"] = "c" * 64
    elif damage == "database":
        monkeypatch.setattr(operator, "runtime_state", lambda: {"db": "c" * 64})
    elif damage == "schema":
        original = operator.sql
        monkeypatch.setattr(
            operator,
            "sql",
            lambda db, query: (
                "074" if query == "SELECT version_num FROM alembic_version" else original(db, query)
            ),
        )
    else:
        path.write_text('{"existing":true}')
        path.chmod(0o600)
    with pytest.raises(ValueError):
        operator.observe_product_identity(stage, plan, result, DB, "before")
    if damage == "existing":
        assert path.read_text() == '{"existing":true}'
    else:
        assert not path.exists()


@pytest.mark.parametrize("changed_phase", ["after-alembic", "after-auth"])
def test_changed_product_id_set_stops_before_listener_restore(
    operator, monkeypatch, tmp_path, changed_phase
):
    plan = {
        "version": 4,
        "approved_candidate_sha": "c" * 40,
        "target_schema": "074",
    }
    events = []
    monkeypatch.setattr(operator, "runtime_override", lambda *_args: tmp_path / "override")
    monkeypatch.setattr(operator, "collect_fence", lambda: {})
    monkeypatch.setattr(operator, "verify_candidate_migration_image", lambda *_args: None)
    monkeypatch.setattr(operator, "run", lambda *_args: "")
    monkeypatch.setattr(operator, "sql", lambda *_args: "074")
    monkeypatch.setattr(
        operator, "isolated_migration", lambda _s, _o, _p, _db, service: events.append(service)
    )
    monkeypatch.setattr(operator, "migrate_074_revisions", lambda *_args: events.append("migrate"))
    monkeypatch.setattr(
        operator,
        "observe_product_identity",
        lambda _s, _p, _r, _db, phase: (
            {"count": 2, "sha256": "c" * 64} if phase == changed_phase else BASE
        ),
    )
    monkeypatch.setattr(operator, "restore_listener", lambda *_args: events.append("restore"))
    with pytest.raises(ValueError, match="product identities changed"):
        operator.activate_steps(plan, tmp_path, {}, DB, {})
    assert "restore" not in events
    assert events == (
        ["migrate"] if changed_phase == "after-alembic" else ["migrate", "auth-migrate"]
    )

"""Read-only preflight binds the reviewed opening to current host observations."""

import copy
import hashlib
import json
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from tests import test_recovery_controlled_release as existing


@pytest.fixture
def operator(monkeypatch):
    return existing.operator.__wrapped__(monkeypatch)


@pytest.fixture
def observation(operator, monkeypatch, tmp_path):
    root = tmp_path / "recovery"
    app = tmp_path / "app"
    root.mkdir()
    (root / "input").mkdir()
    (root / "source.git").mkdir()
    app.mkdir()
    sha = "a" * 40
    (app / ".deployed-commit").write_text(sha)
    core = {
        "format_version": 2,
        "database": "isolated",
        "schema_revision": "074_promotion_attribution",
        "system_identifier": "123",
        "products": [{"product_id": 1, "initialized": False, "exceptions": []}],
    }
    opening = {**core, "plan_hash": operator.canonical(core), "mode": "read_only"}
    manifest = {
        "version": 1,
        "opening_plan_sha256": opening["plan_hash"],
        "deployed_sha": sha,
        "fallback_sha": "b" * 40,
        "schema_revision": core["schema_revision"],
        "database": core["database"],
        "system_identifier": core["system_identifier"],
        "recovery_point_id": "RP-20261103-154652",
    }
    now = datetime.now(timezone.utc).isoformat()
    rp = {
        "schemaVersion": 2,
        "recoveryPointId": manifest["recovery_point_id"],
        "evidenceScope": "release_checkpoint",
        "status": "verified",
        "applicationReleaseSha": sha,
        "createdAt": now,
        "verification": {
            "mediaReferencesStatus": "success",
            "backupCompletedAt": now,
            "mediaReferencesCompletedAt": now,
            "manifestSha256": "d" * 64,
            "mediaReferencesManifestSha256": "d" * 64,
        },
        "database": {
            "archiveAvailable": True,
            "migrationHead": core["schema_revision"],
            "checksum": "c" * 64,
            "completedAt": now,
        },
        "media": {"appendPreserving": True, "manifestChecksum": "d" * 64, "completedAt": now},
    }
    data = {
        "inventory-activation.json": manifest,
        "inventory-opening.json": opening,
        manifest["recovery_point_id"] + ".json": rp,
    }
    calls = []
    monkeypatch.setattr(operator, "ROOT", root)
    monkeypatch.setattr(operator, "APP", app)
    monkeypatch.setattr(operator, "PENDING_MARKER", root / "activation-pending.json")
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(
        operator, "read_protected", lambda path, **kwargs: copy.deepcopy(data[path.name])
    )
    monkeypatch.setattr(
        operator,
        "inventory",
        lambda: [
            {
                "Id": "app-id",
                "Config": {"Labels": {"com.docker.compose.service": "app"}},
                "State": {"Running": True},
            },
            {
                "Id": "db-id",
                "Config": {"Labels": {"com.docker.compose.service": "db"}},
                "State": {"Running": True},
            },
        ],
    )
    monkeypatch.setattr(operator, "sql", lambda *_args: "1")

    def run(*args):
        calls.append(args)
        if args[:3] == ("docker", "exec", "app-id"):
            return sha if "-c" in args else json.dumps(opening)
        if args[:1] == ("git",):
            return ""
        pytest.fail(f"unexpected command {args}")

    monkeypatch.setattr(operator, "run", run)
    return data, calls


def test_preflight_is_observation_only_and_does_not_claim_fencing(operator, observation):
    data, calls = observation
    result = operator.inventory_preflight()
    assert result["status"] == "preflight_incomplete"
    assert result["operation_sha256"] == operator.canonical(data["inventory-activation.json"])
    assert result["products"] == 1
    assert result["writer_fence"] == "not_checked"
    assert result["activation_authorized"] is False
    assert len(calls) == 3
    assert not operator.PENDING_MARKER.exists()
    assert data["inventory-opening.json"]["products"][0]["initialized"] is False


def test_preflight_command_does_not_create_operator_locks(
    operator, observation, monkeypatch, capsys
):
    monkeypatch.setattr(operator.os, "geteuid", lambda: 0)
    monkeypatch.setattr(
        operator.sys, "argv", ["recovery-controlled-release", "inventory-preflight"]
    )
    assert operator.main() == 0
    assert json.loads(capsys.readouterr().out)["status"] == "preflight_incomplete"
    assert not (operator.ROOT / "operator.lock").exists()
    assert not operator.PENDING_MARKER.exists()


def test_resume_preflight_command_is_read_only(operator, monkeypatch, tmp_path, capsys):
    operator.ROOT = tmp_path
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator.os, "geteuid", lambda: 0)
    monkeypatch.setattr(
        operator.sys, "argv", ["recovery-controlled-release", "inventory-resume-preflight"]
    )
    monkeypatch.setattr(
        operator, "inventory_resume_preflight", lambda: {"status": "refencing_required"}
    )
    assert operator.main() == 0
    assert json.loads(capsys.readouterr().out) == {"status": "refencing_required"}
    assert not (tmp_path / "operator.lock").exists()


@pytest.mark.parametrize(
    "damage", [None, "dropin", "exec", "environment", "template", "type", "killmode"]
)
def test_supervisor_accepts_only_reviewed_systemd_definition(
    operator, monkeypatch, tmp_path, damage
):
    template = tmp_path / "ckc-inventory-activation@.service"
    source = Path(__file__).parents[2] / "infra/systemd/ckc-inventory-activation@.service"
    template.write_bytes(source.read_bytes() + (b"# changed\n" if damage == "template" else b""))
    operator.INVENTORY_SUPERVISOR_TEMPLATE = template
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    fields = {key: "" for key in operator.HOST_UNIT_PROPERTIES}
    fields["FragmentPath"] = str(template)
    executable = str(operator.OPERATOR)
    fields["ExecStart"] = f"{{ path={executable} ; argv[]={executable} inventory-start ; }}"
    fields["ExecStopPost"] = (
        f"{{ path={executable} ; argv[]={executable} inventory-emergency-refence ; }}"
    )
    values = {
        "Type": "oneshot",
        "User": "root",
        "KillMode": "control-group",
        "TimeoutStartUSec": "infinity",
        "TimeoutStopUSec": "infinity",
    }
    if damage == "dropin":
        fields["DropInPaths"] = "/tmp/unreviewed.conf"
    elif damage == "exec":
        fields["ExecStopPost"] = "{ path=/bin/true ; argv[]=/bin/true ; }"
    elif damage == "environment":
        fields["Environment"] = "UNREVIEWED=1"
    elif damage == "type":
        values["Type"] = "simple"
    elif damage == "killmode":
        values["KillMode"] = "process"
    monkeypatch.setattr(operator, "run", lambda *args: values[args[3].split("=", 1)[1]])
    assert operator.inventory_supervisor_is_safe(
        "ckc-inventory-activation@start.service", fields
    ) is (damage is None)


@pytest.mark.parametrize("damage", [None, "definition", "pid", "state"])
def test_activation_requires_the_actual_supervisor_main_process(operator, monkeypatch, damage):
    monkeypatch.setattr(operator, "systemd_property_values", lambda _unit: {})
    monkeypatch.setattr(
        operator, "inventory_supervisor_is_safe", lambda *_args: damage != "definition"
    )
    monkeypatch.setattr(operator.os, "getpid", lambda: 1234)
    monkeypatch.setattr(
        operator,
        "run",
        lambda *args: (
            ("9999" if damage == "pid" else "1234")
            if "--property=MainPID" in args
            else ("failed" if damage == "state" else "activating")
        ),
    )
    if damage:
        with pytest.raises(ValueError, match="reviewed systemd supervisor"):
            operator.require_inventory_supervisor("start")
    else:
        operator.require_inventory_supervisor("start")


@pytest.mark.parametrize("reviewed", [True, False])
def test_host_job_scanner_excludes_only_reviewed_inventory_supervisor(
    operator, monkeypatch, reviewed
):
    unit = "ckc-inventory-activation@start.service"
    monkeypatch.setattr(operator.Path, "exists", lambda _path: False)
    monkeypatch.setattr(operator, "systemd_property_values", lambda _unit: {})
    monkeypatch.setattr(
        operator, "inventory_supervisor_is_safe", lambda name, _props: name == unit and reviewed
    )

    def run(*args):
        if args[1] == "list-unit-files":
            return ""
        if args[1] == "list-units":
            return unit + " loaded activating start inventory"
        pytest.fail("unexpected host operation")

    monkeypatch.setattr(operator, "run", run)
    if reviewed:
        assert operator.observe_host_jobs() == []
    else:
        with pytest.raises(ValueError, match="unreviewed inventory supervisor"):
            operator.observe_host_jobs()


@pytest.mark.parametrize("phase", ["start", "resume"])
def test_supervised_entrypoint_fences_before_restoration(operator, monkeypatch, tmp_path, phase):
    operator.ROOT = tmp_path
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    (tmp_path / "input").mkdir()
    manifest = {"deployed_sha": "a" * 40}
    operation = operator.canonical(manifest)
    stage = tmp_path / ("inventory-" + operation)
    stage.mkdir()
    (stage / "inventory-qualification-verified.json").write_text(
        json.dumps({"reportSha256": "e" * 64})
    )
    (stage / "inventory-qualification-verified.json").chmod(0o600)
    (tmp_path / "input/inventory-activation.json").write_text(json.dumps(manifest))
    (tmp_path / "input/inventory-activation.json").chmod(0o600)
    (stage / "inventory-manifest.json").write_text(json.dumps(manifest))
    operator.PENDING_MARKER.write_text(json.dumps({"plan_sha256": operation}))
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    events = []
    monkeypatch.setattr(
        operator, "require_inventory_supervisor", lambda value: events.append(("supervisor", value))
    )

    def opening(actual, actual_stage, _first, _second, *, resume):
        assert actual == manifest and actual_stage == stage and resume == (phase == "resume")
        events.append(("fence_and_open", resume))
        return {"status": "enabled", "operation_sha256": operation}

    monkeypatch.setattr(operator, "inventory_fence_and_open", opening)
    monkeypatch.setattr(operator, "runtime_state", lambda: {"db": "d" * 64})
    monkeypatch.setattr(
        operator,
        "inventory_restore",
        lambda *_args: events.append(("restore",)) or {"status": "restored"},
    )
    assert operator.inventory_run_supervised(phase, object(), object()) == {
        "status": "restored",
        "qualification_report_sha256": "e" * 64,
    }
    assert events == [("supervisor", phase), ("fence_and_open", phase == "resume"), ("restore",)]


def test_prepare_command_holds_both_locks_and_creates_no_marker(
    operator, monkeypatch, tmp_path, capsys
):
    operator.ROOT = tmp_path
    operator.LOCK = tmp_path / "deployment.lock"
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator.os, "geteuid", lambda: 0)
    monkeypatch.setattr(operator.sys, "argv", ["recovery-controlled-release", "inventory-prepare"])

    def prepare():
        for path in (tmp_path / "operator.lock", operator.LOCK):
            with path.open("w") as contender:
                with pytest.raises(BlockingIOError):
                    operator.fcntl.flock(contender, operator.fcntl.LOCK_EX | operator.fcntl.LOCK_NB)
        return {"status": "prepared_only"}

    monkeypatch.setattr(operator, "inventory_prepare", prepare)
    assert operator.main() == 0
    assert json.loads(capsys.readouterr().out) == {"status": "prepared_only"}
    assert not operator.PENDING_MARKER.exists()


def test_preflight_rejects_missing_or_enabled_inventory_setting(operator, observation, monkeypatch):
    monkeypatch.setattr(operator, "sql", lambda *_args: "0")
    with pytest.raises(ValueError, match="explicit disabled setting"):
        operator.inventory_preflight()
    assert not operator.PENDING_MARKER.exists()


@pytest.mark.parametrize(
    "damage",
    [
        "plan",
        "database",
        "schema",
        "rp",
        "stale",
        "stale_media",
        "future_report",
        "release",
        "scope",
    ],
)
def test_preflight_rejects_mismatched_or_incomplete_evidence(operator, observation, damage):
    data, _ = observation
    manifest = data["inventory-activation.json"]
    opening = data["inventory-opening.json"]
    rp = data[manifest["recovery_point_id"] + ".json"]
    if damage == "plan":
        manifest["opening_plan_sha256"] = "f" * 64
    elif damage == "database":
        manifest["system_identifier"] = "456"
    elif damage == "schema":
        rp["database"]["migrationHead"] = "073_order_webhook_outbox"
    elif damage == "rp":
        rp["status"] = "incomplete"
    elif damage == "stale":
        rp["createdAt"] = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
    elif damage == "stale_media":
        rp["media"]["completedAt"] = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    elif damage == "future_report":
        rp["verification"]["backupCompletedAt"] = (
            datetime.now(timezone.utc) + timedelta(minutes=1)
        ).isoformat()
    elif damage == "release":
        manifest["deployed_sha"] = "f" * 40
    else:
        opening["products"].append(copy.deepcopy(opening["products"][0]))
        core = {
            key: opening[key]
            for key in (
                "format_version",
                "database",
                "schema_revision",
                "system_identifier",
                "products",
            )
        }
        opening["plan_hash"] = manifest["opening_plan_sha256"] = operator.canonical(core)
    with pytest.raises(ValueError):
        operator.inventory_preflight()
    assert not operator.PENDING_MARKER.exists()


def test_opening_plan_reader_accepts_large_private_input_but_rejects_duplicates(
    operator, monkeypatch, tmp_path
):
    operator.ROOT = tmp_path
    directory = tmp_path / "input"
    directory.mkdir()
    path = directory / "inventory-opening.json"
    monkeypatch.setattr(operator, "protected", lambda candidate, **kwargs: candidate)
    path.write_text(json.dumps({"products": ["a" * 700000]}))
    path.chmod(0o600)
    assert len(operator.read_protected(path, max_bytes=16 * 1024 * 1024)["products"][0]) == 700000
    with pytest.raises(ValueError, match="oversized"):
        operator.read_protected(path)
    path.write_text('{"products": [], "products": []}')
    with pytest.raises(ValueError, match="duplicate"):
        operator.read_protected(path, max_bytes=16 * 1024 * 1024)
    path.chmod(0o644)
    with pytest.raises(ValueError, match="mode 0600"):
        operator.read_protected(path, max_bytes=16 * 1024 * 1024)


def test_inventory_marker_cannot_be_resumed_or_cleared_as_a_schema_migration(
    operator, monkeypatch, tmp_path
):
    operator.ROOT = tmp_path
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    plan = {
        "approved_candidate_sha": "a" * 40,
        "pre_change_sha": "a" * 40,
        "target_schema": "074_promotion_attribution",
    }
    result = {"plan_sha256": "c" * 64}
    operator.create_pending_activation_marker(plan, result, operation_kind="inventory_opening")
    marker = json.loads(operator.PENDING_MARKER.read_text())
    assert marker["operation_kind"] == "inventory_opening"
    assert operator.PENDING_MARKER.stat().st_mode & 0o777 == 0o600
    with pytest.raises(ValueError, match="resume procedure"):
        operator.prepare_activation_resume(plan, result, tmp_path)
    with pytest.raises(ValueError, match="marker identity mismatch"):
        operator.clear_pending_activation_marker(plan, result)
    with pytest.raises(ValueError, match="resume marker identity mismatch"):
        operator.create_pending_activation_marker(plan, result, resume=True)
    operator.create_pending_activation_marker(
        plan, result, resume=True, operation_kind="inventory_opening"
    )
    assert operator.PENDING_MARKER.exists()


def test_inventory_checkpoints_are_ordered_immutable_and_bound_to_operation(
    operator, monkeypatch, tmp_path
):
    stage = tmp_path / "stage"
    stage.mkdir(mode=0o700)
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    operation = "a" * 64
    with pytest.raises(FileNotFoundError):
        operator.inventory_checkpoint(stage, operation, "opened", {"count": 1})
    first = operator.inventory_checkpoint(stage, operation, "fenced", {"status": "observed"})
    assert (
        operator.inventory_checkpoint(stage, operation, "fenced", {"status": "observed"}) == first
    )
    with pytest.raises(ValueError, match="conflicts"):
        operator.inventory_checkpoint(stage, operation, "fenced", {"status": "changed"})
    with pytest.raises(ValueError, match="chain mismatch"):
        operator.inventory_checkpoint(stage, "b" * 64, "opened", {"count": 1})
    operator.inventory_checkpoint(stage, operation, "opened", {"count": 1})
    for phase in ("reconciled", "enabled", "restoring", "verified", "restored"):
        operator.inventory_checkpoint(stage, operation, phase, {"status": "verified"})
    assert all(
        (stage / f"inventory-{phase}.json").stat().st_mode & 0o777 == 0o600
        for phase in operator.INVENTORY_CHECKPOINT_PHASES
    )


def test_inventory_checkpoint_rejects_non_private_stage_and_invalid_evidence(
    operator, monkeypatch, tmp_path
):
    stage = tmp_path / "stage"
    stage.mkdir(mode=0o755)
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    with pytest.raises(ValueError, match="mode 0700"):
        operator.inventory_checkpoint(stage, "a" * 64, "fenced", {})
    stage.chmod(0o700)
    with pytest.raises(ValueError, match="invalid inventory operation identity"):
        operator.inventory_checkpoint(stage, "bad", "fenced", {})
    with pytest.raises(ValueError, match="invalid inventory checkpoint"):
        operator.inventory_checkpoint(stage, "a" * 64, "other", {})
    with pytest.raises(ValueError, match="too large"):
        operator.inventory_checkpoint(stage, "a" * 64, "fenced", {"value": "x" * 9000})


def test_inventory_checkpoint_rejects_gap_even_if_a_later_record_exists(
    operator, monkeypatch, tmp_path
):
    stage = tmp_path / "stage"
    stage.mkdir(mode=0o700)
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    (stage / "inventory-reconciled.json").write_text("{}")
    with pytest.raises(ValueError, match="chain has a gap"):
        operator.inventory_checkpoint(stage, "a" * 64, "fenced", {})
    assert not (stage / "inventory-fenced.json").exists()


@pytest.fixture
def fenced_observation(operator, monkeypatch, tmp_path):
    stage = tmp_path / "stage"
    stage.mkdir(mode=0o700)
    operator.STATE_FILE = stage / "runtime-state.json"
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    database_id = "d" * 64
    manifest = {
        "deployed_sha": "a" * 40,
        "schema_revision": "074_promotion_attribution",
        "database": "isolated",
        "system_identifier": "123",
    }
    marker = {
        "status": "activation_in_progress",
        "operation_kind": "inventory_opening",
        "plan_sha256": operator.canonical(manifest),
        "candidate_sha": manifest["deployed_sha"],
        "target_schema": manifest["schema_revision"],
    }
    state = {"db": database_id, "host_units": {"alphatrade-media-backup.timer": {}}}
    events = []
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(operator, "runtime_state", lambda: copy.deepcopy(state))
    monkeypatch.setattr(operator, "assert_inventory_restart_policies", lambda *_args: None)
    monkeypatch.setattr(operator, "observe_host_jobs", lambda: sorted(state["host_units"]))
    monkeypatch.setattr(operator, "read_protected", lambda _path: copy.deepcopy(marker))
    monkeypatch.setattr(operator, "verify_503", lambda: events.append("maintenance"))
    monkeypatch.setattr(operator, "collect_fence", lambda: events.append("collector"))
    monkeypatch.setattr(operator, "verify_mirror_disabled", lambda: events.append("mirror"))
    monkeypatch.setattr(
        operator, "run", lambda *args: "masked" if "--property=LoadState" in args else "inactive"
    )
    values = {
        "SHOW listen_addresses": "localhost",
        "SELECT current_database()": "isolated",
        "SELECT version_num FROM alembic_version": "074_promotion_attribution",
        "SELECT system_identifier::text FROM pg_catalog.pg_control_system()": "123",
    }
    monkeypatch.setattr(operator, "sql", lambda _db, query: values[query])
    return manifest, stage, database_id, marker, state, values, events


def test_inventory_fence_reobserves_live_boundaries(operator, fenced_observation):
    manifest, stage, database_id, _, _, _, events = fenced_observation
    result = operator.assert_inventory_fence(manifest, stage, database_id)
    assert result["status"] == "fenced"
    assert events == ["maintenance", "collector", "mirror", "collector", "maintenance"]


@pytest.mark.parametrize(
    "damage", ["marker", "database", "schema", "listener", "jobs", "mask", "new_job", "stage_mode"]
)
def test_inventory_fence_refuses_lost_or_mismatched_boundary(
    operator, monkeypatch, fenced_observation, damage
):
    manifest, stage, database_id, marker, state, values, _ = fenced_observation
    if damage == "marker":
        marker["operation_kind"] = "schema_migration"
    elif damage == "database":
        values["SELECT system_identifier::text FROM pg_catalog.pg_control_system()"] = "999"
    elif damage == "schema":
        values["SELECT version_num FROM alembic_version"] = "other"
    elif damage == "listener":
        values["SHOW listen_addresses"] = "*"
    elif damage == "jobs":
        state["host_units"] = {}
    elif damage == "new_job":
        monkeypatch.setattr(
            operator, "observe_host_jobs", lambda: ["alphatrade-storage-health.timer"]
        )
    elif damage == "stage_mode":
        stage.chmod(0o755)
    else:
        monkeypatch.setattr(operator, "run", lambda *_args: "loaded")
    with pytest.raises(ValueError):
        operator.assert_inventory_fence(manifest, stage, database_id)


@pytest.mark.parametrize(
    "damage", [None, "marker", "release", "image", "cohort", "schema", "system"]
)
def test_resume_observes_original_identity_without_claiming_a_fence(
    operator, monkeypatch, tmp_path, damage
):
    stage = tmp_path / "stage"
    stage.mkdir(mode=0o700)
    app = tmp_path / "app"
    app.mkdir()
    operator.APP = app
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator, "inventory_stage_plan", lambda *_args: {})
    manifest = {
        "deployed_sha": "a" * 40,
        "schema_revision": "074_test",
        "database": "db",
        "system_identifier": "123",
    }
    marker = {
        "status": "activation_in_progress",
        "operation_kind": "inventory_opening",
        "plan_sha256": operator.canonical(manifest),
        "candidate_sha": manifest["deployed_sha"],
        "pre_change_sha": manifest["deployed_sha"],
        "target_schema": manifest["schema_revision"],
    }
    db_id, image = "d" * 64, "sha256:" + "e" * 64
    state = {
        "db": db_id,
        "listener": {},
        "containers": [
            {
                "id": db_id,
                "service": "db",
                "image": image,
                "running": True,
                "restart_policy": {"Name": "no"},
            }
        ],
    }
    current = [
        {
            "Id": db_id,
            "Image": image,
            "Config": {"Labels": {"com.docker.compose.service": "db"}},
            "State": {"Running": True},
        }
    ]
    values = {
        "SELECT current_database()": "db",
        "SELECT version_num FROM alembic_version": "074_test",
        "SELECT system_identifier::text FROM pg_catalog.pg_control_system()": "123",
    }
    if damage == "marker":
        marker["operation_kind"] = "schema_migration"
    if damage == "image":
        current[0]["Image"] = "sha256:" + "f" * 64
    if damage == "cohort":
        current.clear()
    if damage == "schema":
        values["SELECT version_num FROM alembic_version"] = "other"
    if damage == "system":
        values["SELECT system_identifier::text FROM pg_catalog.pg_control_system()"] = "456"
    operator.PENDING_MARKER.write_text(json.dumps(marker))
    (app / ".deployed-commit").write_text(
        "b" * 40 if damage == "release" else manifest["deployed_sha"]
    )
    path = stage / "runtime-state.json"
    path.write_text(json.dumps(state))
    path.chmod(0o600)
    monkeypatch.setattr(operator, "inventory", lambda: current)
    monkeypatch.setattr(operator, "sql", lambda _db, query: values[query])
    if damage:
        with pytest.raises(ValueError):
            operator.inventory_resume_observation(manifest, stage)
    else:
        result = operator.inventory_resume_observation(manifest, stage)
        assert result["status"] == "refencing_required"
        assert result["writer_fence"] == "not_checked"


def test_resume_preflight_selects_only_the_operation_named_by_the_marker(
    operator, monkeypatch, tmp_path
):
    operator.ROOT = tmp_path
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    manifest = {"deployed_sha": "a" * 40}
    operation = operator.canonical(manifest)
    stage = tmp_path / ("inventory-" + operation)
    stage.mkdir(mode=0o700)
    (stage / "inventory-manifest.json").write_text(json.dumps(manifest))
    operator.PENDING_MARKER.write_text(
        json.dumps({"operation_kind": "inventory_opening", "plan_sha256": operation})
    )
    monkeypatch.setattr(
        operator,
        "inventory_resume_observation",
        lambda actual, directory: {"manifest": actual, "stage": directory},
    )
    assert operator.inventory_resume_preflight() == {"manifest": manifest, "stage": stage}
    (stage / "inventory-manifest.json").write_text(json.dumps({"deployed_sha": "b" * 40}))
    with pytest.raises(ValueError, match="manifest mismatch"):
        operator.inventory_resume_preflight()


@pytest.mark.parametrize("damage", [None, "marker", "release", "cohort", "image", "refence"])
def test_emergency_refence_preserves_marker_and_rejects_changed_cohort(
    operator, monkeypatch, tmp_path, damage
):
    operator.ROOT = tmp_path
    operator.APP = tmp_path / "app"
    operator.APP.mkdir()
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator, "inventory_stage_plan", lambda *_args: {})
    monkeypatch.setattr(operator, "inventory_validate_source", lambda *_args: tmp_path)
    monkeypatch.setattr(operator, "maintenance_image", lambda *_args: "pinned")
    manifest = {"deployed_sha": "a" * 40, "schema_revision": "074_test"}
    operation = operator.canonical(manifest)
    marker = {
        "status": "activation_in_progress",
        "operation_kind": "inventory_opening",
        "plan_sha256": operation,
        "candidate_sha": manifest["deployed_sha"],
        "pre_change_sha": manifest["deployed_sha"],
        "target_schema": manifest["schema_revision"],
    }
    if damage == "marker":
        marker["operation_kind"] = "schema_migration"
    operator.PENDING_MARKER.write_text(json.dumps(marker))
    (operator.APP / ".deployed-commit").write_text(
        "b" * 40 if damage == "release" else manifest["deployed_sha"]
    )
    stage = tmp_path / ("inventory-" + operation)
    stage.mkdir()
    (stage / "inventory-manifest.json").write_text(json.dumps(manifest))
    db, image = "d" * 64, "sha256:" + "e" * 64
    state_path = stage / "runtime-state.json"
    state_path.write_text(
        json.dumps({"db": db, "containers": [{"id": db, "image": image, "service": "db"}]})
    )
    state_path.chmod(0o600)
    rows = [{"Id": db, "Image": image, "Config": {"Labels": {"com.docker.compose.service": "db"}}}]
    if damage == "cohort":
        rows.clear()
    elif damage == "image":
        rows[0]["Image"] = "sha256:" + "f" * 64
    monkeypatch.setattr(operator, "inventory", lambda: rows)
    events = []
    monkeypatch.setattr(
        operator, "refence", lambda: events.append("refence") or damage != "refence"
    )
    monkeypatch.setattr(operator, "hold_maintenance", lambda: events.append("hold"))
    monkeypatch.setattr(operator.signal, "signal", lambda *_args: None)
    if damage:
        with pytest.raises(ValueError):
            operator.inventory_emergency_refence()
        assert events == (["refence", "hold"] if damage == "refence" else [])
    else:
        result = operator.inventory_emergency_refence()
        assert result["status"] == "refence_completed"
        assert result["operation_sha256"] == operation
        assert events == ["refence"]
    assert json.loads(operator.PENDING_MARKER.read_text()) == marker


def test_emergency_refence_with_no_marker_is_noop(operator, monkeypatch, tmp_path):
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    monkeypatch.setattr(operator, "refence", lambda: pytest.fail("unexpected refence"))
    assert operator.inventory_emergency_refence() == {"status": "no_pending_inventory_operation"}


@pytest.mark.parametrize("damage", [None, "operation", "image", "network", "command", "duplicate"])
def test_emergency_recognizes_only_its_exact_interrupted_opening_container(
    operator, monkeypatch, tmp_path, damage
):
    operator.ROOT = tmp_path
    operator.APP = tmp_path / "app"
    operator.APP.mkdir()
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator, "inventory_stage_plan", lambda *_args: {})
    monkeypatch.setattr(operator, "inventory_validate_source", lambda *_args: tmp_path)
    monkeypatch.setattr(operator, "maintenance_image", lambda *_args: "pinned")
    manifest = {
        "deployed_sha": "a" * 40,
        "schema_revision": "074_test",
        "opening_plan_sha256": "b" * 64,
    }
    operation = operator.canonical(manifest)
    marker = {
        "status": "activation_in_progress",
        "operation_kind": "inventory_opening",
        "plan_sha256": operation,
        "candidate_sha": manifest["deployed_sha"],
        "pre_change_sha": manifest["deployed_sha"],
        "target_schema": manifest["schema_revision"],
    }
    operator.PENDING_MARKER.write_text(json.dumps(marker))
    (operator.APP / ".deployed-commit").write_text(manifest["deployed_sha"])
    stage = tmp_path / ("inventory-" + operation)
    stage.mkdir()
    (stage / "inventory-manifest.json").write_text(json.dumps(manifest))
    db, app, image = "d" * 64, "a" * 64, "sha256:" + "e" * 64
    saved = [
        {"id": db, "image": image, "service": "db", "running": True},
        {"id": app, "image": image, "service": "app", "running": True},
    ]
    path = stage / "runtime-state.json"
    path.write_text(json.dumps({"db": db, "containers": saved}))
    path.chmod(0o600)
    rows = [
        {
            "Id": item["id"],
            "Image": item["image"],
            "Config": {"Labels": {"com.docker.compose.service": item["service"]}},
        }
        for item in saved
    ]
    extra = {
        "Id": "f" * 64,
        "Image": image,
        "HostConfig": {"NetworkMode": "container:" + db},
        "Config": {
            "Entrypoint": ["/usr/local/bin/python"],
            "Cmd": [
                "/code/scripts/initialize_inventory_ledger.py",
                "--apply",
                "--plan-file",
                "/run/approved-inventory-opening.json",
                "--expected-plan-hash",
                manifest["opening_plan_sha256"],
                "--writer-drain-confirmed",
            ],
            "Labels": {
                "com.docker.compose.project": "ckc",
                "com.docker.compose.service": "migrate",
                "alphatrade.inventory.operation": operation,
                "alphatrade.inventory.phase": "apply",
            },
        },
    }
    if damage == "operation":
        extra["Config"]["Labels"]["alphatrade.inventory.operation"] = "0" * 64
    elif damage == "image":
        extra["Image"] = "sha256:" + "f" * 64
    elif damage == "network":
        extra["HostConfig"]["NetworkMode"] = "host"
    elif damage == "command":
        extra["Config"]["Cmd"] = ["/bin/sh"]
    rows.append(extra)
    if damage == "duplicate":
        rows.append(copy.deepcopy(extra))
    monkeypatch.setattr(operator, "inventory", lambda: rows)
    events = []
    monkeypatch.setattr(operator, "refence", lambda: events.append("refence") or True)
    if damage:
        with pytest.raises(ValueError):
            operator.inventory_emergency_refence()
        assert events == []
    else:
        assert operator.inventory_emergency_refence()["status"] == "refence_completed"
        assert events == ["refence"]
    assert operator.PENDING_MARKER.exists()


@pytest.mark.parametrize("resume", [False, True])
@pytest.mark.parametrize("offline", [False, True])
@pytest.mark.parametrize("failure", [None, "fence", "open"])
def test_coordinator_holds_both_locks_and_refences_failures(
    operator, monkeypatch, tmp_path, resume, offline, failure
):
    operator.ROOT = tmp_path
    operator.LOCK = tmp_path / "deployment.lock"
    (tmp_path / "source.git").mkdir()
    manifest = {"deployed_sha": "a" * 40, "schema_revision": "074_test"}
    stage = tmp_path / ("inventory-" + operator.canonical(manifest))
    source = stage / "candidate" / manifest["deployed_sha"] / "nginx"
    source.mkdir(parents=True)
    (source / "Dockerfile").write_text("reviewed")
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator, "inventory_stage_plan", lambda *_args: {})
    monkeypatch.setattr(operator, "inventory_require_qualification", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(operator, "inventory_validate_source", lambda *_args: source.parent)
    monkeypatch.setattr(operator, "maintenance_image", lambda *_args: "pinned-image")
    monkeypatch.setattr(
        operator,
        "inventory_preflight",
        lambda: {
            "operation_sha256": operator.canonical(manifest),
            "status": "preflight_incomplete",
        },
    )
    events = []

    def resume_observation(*_args, **_kwargs):
        first = "resume" not in events
        events.append("resume")
        if offline and first:
            return {"status": "offline_database_recovery_required", "database_container": "db-id"}
        return {"status": "refencing_required"}

    monkeypatch.setattr(operator, "inventory_resume_observation", resume_observation)
    monkeypatch.setattr(
        operator,
        "inventory_emergency_refence",
        lambda: events.append("emergency") or {"status": "refence_completed"},
    )
    monkeypatch.setattr(
        operator,
        "inventory_recover_offline_database",
        lambda *_args: events.append("offline_recovery"),
    )
    monkeypatch.setattr(operator, "preflight_listener", lambda: events.append("listener"))
    monkeypatch.setattr(operator, "assert_inventory_fence", lambda *_args: events.append("verify"))
    monkeypatch.setattr(operator, "refence", lambda: events.append("refence"))
    monkeypatch.setattr(operator, "hold_maintenance", lambda: events.append("hold"))
    monkeypatch.setattr(operator.signal, "signal", lambda *_args: None)

    def fence(plan, _stage, result, **kwargs):
        events.append("fence")
        assert plan["pre_schema"] == plan["target_schema"] == manifest["schema_revision"]
        assert result["plan_sha256"] == operator.canonical(manifest)
        assert kwargs == {"resume": resume, "operation_kind": "inventory_opening"}
        if failure == "fence":
            raise ValueError("fence failed")
        return "db-id"

    def opening(*_args):
        events.append("open")
        if failure == "open":
            raise ValueError("opening failed")
        return {"status": "enabled"}

    monkeypatch.setattr(operator, "fence", fence)
    monkeypatch.setattr(operator, "inventory_open_and_enable", opening)
    with (tmp_path / "operator.lock").open("w") as first, operator.LOCK.open("w") as second:
        if failure:
            with pytest.raises(ValueError):
                operator.inventory_fence_and_open(manifest, stage, first, second, resume=resume)
            assert events[-2:] == ["refence", "hold"]
            if failure == "fence":
                assert "open" not in events
        else:
            assert operator.inventory_fence_and_open(
                manifest, stage, first, second, resume=resume
            ) == {"status": "enabled"}
            assert events[-3:] == ["fence", "verify", "open"]
        assert ("resume" in events) == resume
        assert ("emergency" in events) == resume
        assert ("offline_recovery" in events) == (resume and offline)
        if resume and offline:
            assert (
                events.index("emergency") < events.index("offline_recovery") < events.index("fence")
            )


@pytest.mark.parametrize("contended", ["operator", "deployment"])
def test_coordinator_rejects_real_lock_contention_before_any_fence(
    operator, monkeypatch, tmp_path, contended
):
    operator.ROOT = tmp_path
    operator.LOCK = tmp_path / "deployment.lock"
    operator_path = tmp_path / "operator.lock"
    operator_path.touch()
    operator.LOCK.touch()
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(
        operator,
        "inventory_stage_plan",
        lambda *_args: pytest.fail("opened before acquiring both locks"),
    )
    held_path = operator_path if contended == "operator" else operator.LOCK
    with (
        held_path.open("w") as held,
        operator_path.open("w") as first,
        operator.LOCK.open("w") as second,
    ):
        operator.fcntl.flock(held, operator.fcntl.LOCK_EX | operator.fcntl.LOCK_NB)
        with pytest.raises(BlockingIOError):
            operator.inventory_fence_and_open({}, tmp_path / "stage", first, second)


def _qualification_fixture(operator, monkeypatch, tmp_path):
    root = tmp_path / "recovery"
    recovery_points = tmp_path / "recovery-points"
    app = tmp_path / "app"
    for directory in (root, recovery_points, app):
        directory.mkdir(mode=0o700)
    operator.ROOT = root
    operator.APP = app
    operator.INVENTORY_RECOVERY_POINT_DIRECTORY = recovery_points
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    identity_paths = {
        "operator": tmp_path / "operator.py",
        "release_plan": tmp_path / "release-plan.py",
        "writer_fence": tmp_path / "writer-fence.py",
        "supervisor_template": tmp_path / "inventory.service",
        "inventory_opening": app / "scripts/initialize_inventory_ledger.py",
    }
    for path in identity_paths.values():
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        path.write_text(path.name)
        path.chmod(0o600)
    operator.OPERATOR = identity_paths["operator"]
    operator.TOOL = identity_paths["release_plan"]
    operator.COLLECTOR = identity_paths["writer_fence"]
    operator.INVENTORY_SUPERVISOR_TEMPLATE = identity_paths["supervisor_template"]
    operator.INVENTORY_OPENING_TOOL = identity_paths["inventory_opening"]
    monkeypatch.setattr(
        operator,
        "inventory_host_profile",
        lambda: {
            "os_id": "ubuntu",
            "os_version_id": "24.04",
            "kernel_release": "6.8.0-test",
            "architecture": "x86_64",
            "systemd_version": "systemd 255",
            "docker_engine_version": "29.7.1",
            "docker_api_version": "1.55",
            "docker_storage_driver": "overlayfs",
            "docker_cgroup_driver": "systemd",
            "docker_cgroup_version": "2",
            "docker_compose_version": "2.40.3",
            "supervisor_unit_sha256": hashlib.sha256(
                identity_paths["supervisor_template"].read_bytes()
            ).hexdigest(),
        },
    )
    phases = []
    monkeypatch.setattr(
        operator, "require_inventory_supervisor", lambda phase: phases.append(phase)
    )

    manifest = {
        "version": 1,
        "opening_plan_sha256": "",
        "deployed_sha": "a" * 40,
        "fallback_sha": "b" * 40,
        "schema_revision": "075_meta_facebook_publishing",
        "database": "alphatrade",
        "system_identifier": "123456789",
        "recovery_point_id": "RP-20261106-123456",
    }
    opening_core = {
        "format_version": 2,
        "database": manifest["database"],
        "schema_revision": manifest["schema_revision"],
        "system_identifier": manifest["system_identifier"],
        "products": [{"product_id": 1, "initialized": False, "exceptions": []}],
    }
    manifest["opening_plan_sha256"] = operator.canonical(opening_core)
    operation = operator.canonical(manifest)
    stage = root / ("inventory-" + operation)
    stage.mkdir(mode=0o700)
    (stage / "inventory-manifest.json").write_text(json.dumps(manifest))
    (stage / "inventory-manifest.json").chmod(0o600)
    opening = {**opening_core, "plan_hash": manifest["opening_plan_sha256"]}
    (stage / "inventory-opening.json").write_text(json.dumps(opening))
    (stage / "inventory-opening.json").chmod(0o600)

    now = datetime.now(timezone.utc)
    timestamp = now.isoformat()
    manifest_checksum = "d" * 64
    recovery_point = {
        "schemaVersion": 2,
        "evidenceScope": "release_checkpoint",
        "status": "verified",
        "recoveryPointId": manifest["recovery_point_id"],
        "applicationReleaseSha": manifest["deployed_sha"],
        "createdAt": timestamp,
        "database": {
            "archiveAvailable": True,
            "migrationHead": manifest["schema_revision"],
            "checksum": "c" * 64,
            "completedAt": timestamp,
        },
        "media": {
            "appendPreserving": True,
            "manifestChecksum": manifest_checksum,
            "completedAt": timestamp,
        },
        "verification": {
            "mediaReferencesStatus": "success",
            "manifestSha256": manifest_checksum,
            "mediaReferencesManifestSha256": manifest_checksum,
            "backupCompletedAt": timestamp,
            "mediaReferencesCompletedAt": timestamp,
        },
    }
    recovery_path = recovery_points / (manifest["recovery_point_id"] + ".json")
    recovery_bytes = json.dumps(recovery_point, sort_keys=True).encode()
    recovery_path.write_bytes(recovery_bytes)
    recovery_path.chmod(0o600)

    directory = stage / "qualification"
    artifacts = directory / "artifacts"
    directory.mkdir(mode=0o700)
    artifacts.mkdir(mode=0o700)
    scenarios = []
    for scenario_id in operator.INVENTORY_QUALIFICATION_SCENARIOS:
        contents = ("unit test fixture; not rehearsal evidence: " + scenario_id + "\n").encode()
        digest = hashlib.sha256(contents).hexdigest()
        artifact = artifacts / (digest + ".log")
        artifact.write_bytes(contents)
        artifact.chmod(0o600)
        scenarios.append(
            {"id": scenario_id, "status": "passed", "exitCode": 0, "artifactSha256": digest}
        )
    report = {
        "schemaVersion": 1,
        "status": "passed",
        "operationSha256": operation,
        "openingPlanSha256": manifest["opening_plan_sha256"],
        "deployedSha": manifest["deployed_sha"],
        "fallbackSha": manifest["fallback_sha"],
        "schemaRevision": manifest["schema_revision"],
        "database": manifest["database"],
        "systemIdentifier": manifest["system_identifier"],
        "recoveryPointId": manifest["recovery_point_id"],
        "recoveryPointSha256": hashlib.sha256(recovery_bytes).hexdigest(),
        "recoveryArchiveSha256": recovery_point["database"]["checksum"],
        "hostProfile": operator.inventory_host_profile(),
        "toolSha256": operator.inventory_tool_identities(),
        "executorId": "operator@example.invalid",
        "completedAt": timestamp,
        "scenarios": scenarios,
    }
    report_path = directory / "report.json"
    report_path.write_text(json.dumps(report, sort_keys=True))
    report_path.chmod(0o600)
    review = {
        "schemaVersion": 1,
        "status": "approved",
        "operationSha256": operation,
        "reportSha256": hashlib.sha256(report_path.read_bytes()).hexdigest(),
        "executorId": report["executorId"],
        "reviewerId": "reviewer@example.invalid",
        "reviewedAt": timestamp,
    }
    review_path = directory / "review.json"
    review_path.write_text(json.dumps(review, sort_keys=True))
    review_path.chmod(0o600)
    return manifest, stage, directory, artifacts, report, review, phases


def test_inventory_qualification_requires_complete_bound_evidence_and_supports_resume(
    operator, monkeypatch, tmp_path
):
    manifest, stage, _directory, _artifacts, _report, _review, phases = _qualification_fixture(
        operator, monkeypatch, tmp_path
    )

    result = operator.inventory_require_qualification(manifest, stage)

    assert result["operationSha256"] == operator.canonical(manifest)
    assert (stage / "inventory-qualification-verified.json").exists()
    assert operator.inventory_require_qualification(manifest, stage, resume=True) == result
    assert phases == ["start", "resume"]


def test_inventory_host_profile_reads_os_systemd_and_docker_identity(
    operator, monkeypatch, tmp_path
):
    release = tmp_path / "os-release"
    release.write_text('ID=ubuntu\nVERSION_ID="24.04"\n')
    unit = tmp_path / "inventory.service"
    unit.write_text("reviewed unit template\n")
    unit.chmod(0o600)
    monkeypatch.setattr(operator, "INVENTORY_SUPERVISOR_TEMPLATE", unit)
    monkeypatch.setattr(
        operator,
        "protected",
        lambda path, **_kwargs: release if path == Path("/etc/os-release") else path,
    )

    def run(*args):
        if args == ("systemd", "--version"):
            return "systemd 255 (255.4-1ubuntu8)\n+PAM"
        if args[0:3] == ("docker", "version", "--format"):
            return "29.7.1|1.55"
        if args[0:3] == ("docker", "info", "--format"):
            return "overlayfs|systemd|2"
        if args == ("docker", "compose", "version", "--short"):
            return "2.40.3"
        pytest.fail(f"unexpected host identity command: {args}")

    monkeypatch.setattr(operator, "run", run)

    profile = operator.inventory_host_profile()

    assert profile["os_id"] == "ubuntu"
    assert profile["os_version_id"] == "24.04"
    assert profile["systemd_version"] == "systemd 255 (255.4-1ubuntu8)"
    assert profile["docker_engine_version"] == "29.7.1"
    assert profile["docker_api_version"] == "1.55"
    assert profile["docker_storage_driver"] == "overlayfs"
    assert profile["docker_cgroup_driver"] == "systemd"
    assert profile["docker_cgroup_version"] == "2"
    assert profile["docker_compose_version"] == "2.40.3"
    assert profile["supervisor_unit_sha256"] == hashlib.sha256(unit.read_bytes()).hexdigest()


@pytest.mark.parametrize(
    "damage",
    ["operation", "stale", "fallback", "reviewer", "scenario", "host", "tools", "artifact"],
)
def test_inventory_qualification_rejects_changed_or_incomplete_evidence(
    operator, monkeypatch, tmp_path, damage
):
    manifest, stage, directory, artifacts, report, review, _phases = _qualification_fixture(
        operator, monkeypatch, tmp_path
    )
    if damage == "operation":
        report["operationSha256"] = "e" * 64
    elif damage == "stale":
        report["completedAt"] = (datetime.now(timezone.utc) - timedelta(days=31)).isoformat()
    elif damage == "fallback":
        report["fallbackSha"] = "e" * 40
    elif damage == "reviewer":
        review["reviewerId"] = review["executorId"]
        review["reportSha256"] = ""
    elif damage == "scenario":
        report["scenarios"][-1]["status"] = "failed"
    elif damage == "host":
        report["hostProfile"]["docker_api_version"] = "1.52"
    elif damage == "tools":
        report["toolSha256"]["operator"] = "e" * 64
    elif damage == "artifact":
        artifact = artifacts / (report["scenarios"][0]["artifactSha256"] + ".log")
        artifact.write_text("altered rehearsal output\n")
    report_path = directory / "report.json"
    report_path.write_text(json.dumps(report, sort_keys=True))
    report_path.chmod(0o600)
    review_path = directory / "review.json"
    if damage != "reviewer":
        review["reportSha256"] = hashlib.sha256(report_path.read_bytes()).hexdigest()
    review_path.write_text(json.dumps(review, sort_keys=True))
    review_path.chmod(0o600)

    with pytest.raises(ValueError):
        operator.inventory_require_qualification(manifest, stage)
    assert not (stage / "inventory-qualification-verified.json").exists()


def test_inventory_qualification_rejects_missing_supervisor_and_resume_receipt(
    operator, monkeypatch, tmp_path
):
    manifest, stage, _directory, _artifacts, _report, _review, _phases = _qualification_fixture(
        operator, monkeypatch, tmp_path
    )
    monkeypatch.setattr(
        operator,
        "require_inventory_supervisor",
        lambda _phase: (_ for _ in ()).throw(ValueError("inventory supervisor unavailable")),
    )
    with pytest.raises(ValueError, match="supervisor unavailable"):
        operator.inventory_require_qualification(manifest, stage)
    monkeypatch.setattr(operator, "require_inventory_supervisor", lambda _phase: None)
    with pytest.raises(ValueError, match="resume qualification receipt missing"):
        operator.inventory_require_qualification(manifest, stage, resume=True)


def test_coordinator_cannot_fence_without_activation_qualification(operator, monkeypatch, tmp_path):
    operator.ROOT = tmp_path
    operator.LOCK = tmp_path / "deployment.lock"
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    manifest = {"deployed_sha": "a" * 40}
    stage = tmp_path / ("inventory-" + operator.canonical(manifest))
    stage.mkdir()
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator, "inventory_stage_plan", lambda *_args: {})
    monkeypatch.setattr(operator, "require_inventory_supervisor", lambda _phase: None)
    monkeypatch.setattr(operator, "fence", lambda *_args, **_kwargs: pytest.fail("fence reached"))
    with (tmp_path / "operator.lock").open("w") as first, operator.LOCK.open("w") as second:
        with pytest.raises(ValueError, match="qualification evidence unavailable"):
            operator.inventory_fence_and_open(manifest, stage, first, second)
    assert not operator.PENDING_MARKER.exists()


@pytest.mark.parametrize("damage", [None, "source", "archive", "plan"])
def test_preparation_freezes_and_revalidates_real_git_source_without_fencing(
    operator, monkeypatch, tmp_path, damage
):
    repo = tmp_path / "work"
    repo.mkdir()
    subprocess.run(["git", "init", "-q", str(repo)], check=True)
    (repo / "nginx").mkdir()
    (repo / "nginx/Dockerfile").write_text("FROM example\n")
    subprocess.run(["git", "-C", str(repo), "add", "nginx/Dockerfile"], check=True)
    subprocess.run(
        [
            "git",
            "-C",
            str(repo),
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "-qm",
            "fixture",
        ],
        check=True,
    )
    sha = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
    root = tmp_path / "root"
    root.mkdir()
    (root / "input").mkdir()
    subprocess.run(
        ["git", "clone", "--bare", "-q", str(repo), str(root / "source.git")], check=True
    )
    operator.ROOT = root
    operator.PENDING_MARKER = root / "activation-pending.json"
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)

    def git_run(*args):
        assert args[0] == "git" and args[1] == "--git-dir=" + str(root / "source.git")
        return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()

    monkeypatch.setattr(operator, "run", git_run)
    opening = {
        "format_version": 2,
        "database": "test",
        "schema_revision": "074_test",
        "system_identifier": "123",
        "products": [{"product_id": 1}],
    }
    plan_hash = operator.canonical(opening)
    opening["plan_hash"] = plan_hash
    manifest = {
        "deployed_sha": sha,
        "database": "test",
        "schema_revision": "074_test",
        "system_identifier": "123",
        "opening_plan_sha256": plan_hash,
    }
    for name, value in (
        ("inventory-activation.json", manifest),
        ("inventory-opening.json", opening),
    ):
        path = root / "input" / name
        path.write_text(json.dumps(value))
        path.chmod(0o600)
    operation = operator.canonical(manifest)
    monkeypatch.setattr(
        operator,
        "inventory_preflight",
        lambda: {"status": "preflight_incomplete", "operation_sha256": operation},
    )
    result = operator.inventory_prepare()
    assert result == {
        "status": "prepared_only",
        "operation_sha256": operation,
        "activation_authorized": False,
        "writer_fence": "not_checked",
    }
    stage = root / ("inventory-" + operation)
    assert not operator.PENDING_MARKER.exists()
    if damage == "source":
        (stage / "candidate" / sha / "nginx/Dockerfile").write_text("changed")
    elif damage == "archive":
        (stage / "candidate" / (sha + ".tar")).write_bytes(b"changed")
    elif damage == "plan":
        (root / "input/inventory-opening.json").write_text("{}")
    if damage:
        with pytest.raises(ValueError):
            operator.inventory_prepare()
    else:
        assert operator.inventory_prepare() == result
        assert not operator.PENDING_MARKER.exists()


def test_staged_plan_is_immutable_and_independent_of_mutable_input(operator, monkeypatch, tmp_path):
    root = tmp_path / "recovery"
    root.mkdir()
    (root / "input").mkdir()
    stage = root / "stage"
    stage.mkdir(mode=0o700)
    operator.ROOT = root
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    opening = {
        "format_version": 2,
        "database": "isolated",
        "schema_revision": "074_test",
        "system_identifier": "123",
        "products": [{"product_id": 1}],
    }
    manifest = {key: opening[key] for key in ("database", "schema_revision", "system_identifier")}
    manifest["opening_plan_sha256"] = operator.canonical(opening)
    opening["plan_hash"] = manifest["opening_plan_sha256"]
    source = root / "input/inventory-opening.json"
    source.write_text(json.dumps(opening))
    source.chmod(0o600)
    assert operator.inventory_stage_plan(manifest, stage, prepare=True) == opening
    source.write_text("{}")
    assert operator.inventory_stage_plan(manifest, stage) == opening
    with pytest.raises(ValueError):
        operator.inventory_stage_plan(manifest, stage, prepare=True)
    changed = dict(manifest, database="other")
    with pytest.raises(ValueError):
        operator.inventory_stage_plan(changed, stage)
    staged = stage / "inventory-opening.json"
    staged.chmod(0o644)
    with pytest.raises(ValueError):
        operator.inventory_stage_plan(manifest, stage)
    staged.chmod(0o600)
    tampered = dict(opening, products=[{"product_id": 2}])
    staged.write_text(json.dumps(tampered))
    with pytest.raises(ValueError):
        operator.inventory_stage_plan(manifest, stage)


@pytest.fixture
def opening_runner(operator, monkeypatch, fenced_observation):
    manifest, stage, database_id, _, state, _, _ = fenced_observation
    image = "sha256:" + "e" * 64
    app_id = "f" * 64
    state["containers"] = [{"id": app_id, "image": image, "service": "app", "running": True}]
    opening = {
        "format_version": 2,
        "database": "isolated",
        "schema_revision": "074_promotion_attribution",
        "system_identifier": "123",
        "products": [{"product_id": 1}],
    }
    manifest["opening_plan_sha256"] = operator.canonical(opening)
    opening["plan_hash"] = manifest["opening_plan_sha256"]
    fences = []
    commands = []
    monkeypatch.setattr(operator, "assert_inventory_fence", lambda *args: fences.append(args))
    monkeypatch.setattr(
        operator, "read_protected", lambda *_args, **_kwargs: copy.deepcopy(opening)
    )
    monkeypatch.setattr(operator, "inventory_stage_plan", lambda *_args: copy.deepcopy(opening))
    monkeypatch.setattr(operator, "sql", lambda *_args: "false")

    def run(*args):
        commands.append(args)
        if args[:4] == ("docker", "inspect", "--format", "{{.Image}}"):
            return image
        if args[:4] == ("docker", "inspect", "--format", "{{json .Config.Env}}"):
            return json.dumps(
                [
                    "DATABASE_URL=postgresql+asyncpg://test:secret@db/isolated",
                    "RELEASE_SHA=" + manifest["deployed_sha"],
                    "PYTHONPATH=/code",
                ]
            )
        if args[:2] == ("docker", "run"):
            env_file = stage / next(
                p.name for p in stage.iterdir() if p.name.startswith(".inventory-env-")
            )
            delivery = stage / next(
                p.name for p in stage.iterdir() if p.name.startswith(".inventory-plan-")
            )
            assert env_file.stat().st_mode & 0o777 == 0o600
            assert delivery.stat().st_mode & 0o777 == 0o644
            assert json.loads(delivery.read_text())["plan_hash"] == manifest["opening_plan_sha256"]
            assert "@127.0.0.1:5432/isolated" in env_file.read_text()
            assert "--read-only" in args and "--cap-drop=ALL" in args
            if "--apply" in args:
                return json.dumps(
                    {
                        "status": "success",
                        "mode": "applied",
                        "activation": "not_performed",
                        "plan_hash": manifest["opening_plan_sha256"],
                        "recorded": 1,
                        "replayed": 0,
                        "already_initialized": 0,
                    }
                )
            return json.dumps(
                {
                    "status": "reconciled",
                    "writer_fence": "not_checked",
                    "products": 1,
                    "plan_hash": manifest["opening_plan_sha256"],
                }
            )
        pytest.fail(f"unexpected command {args}")

    monkeypatch.setattr(operator, "run", run)
    return manifest, stage, database_id, fences, commands


@pytest.mark.parametrize("phase", ["apply", "reconcile"])
def test_opening_runner_rechecks_fence_and_cleans_private_files(operator, opening_runner, phase):
    manifest, stage, database_id, fences, commands = opening_runner
    result = operator.inventory_run_opening(manifest, stage, database_id, phase)
    assert result["status"] == ("success" if phase == "apply" else "reconciled")
    assert len(fences) == 2
    assert not list(stage.iterdir())
    command = next(args for args in commands if args[:2] == ("docker", "run"))
    assert ("--writer-drain-confirmed" in command) is (phase == "apply")
    assert "alphatrade.inventory.operation=" + operator.canonical(manifest) in command
    assert "alphatrade.inventory.phase=" + phase in command


def test_opening_runner_cleans_files_and_propagates_uncertain_failure(
    operator, monkeypatch, opening_runner
):
    manifest, stage, database_id, fences, _ = opening_runner
    original = operator.run

    def fail(*args):
        if args[:2] == ("docker", "run"):
            raise subprocess.CalledProcessError(1, args)
        return original(*args)

    monkeypatch.setattr(operator, "run", fail)
    with pytest.raises(subprocess.CalledProcessError):
        operator.inventory_run_opening(manifest, stage, database_id, "apply")
    assert len(fences) == 1
    assert not list(stage.iterdir())


@pytest.mark.parametrize("damage", ["image", "environment", "target", "enabled", "fence"])
def test_opening_runner_stops_before_launch_for_unsafe_state(
    operator, monkeypatch, opening_runner, damage
):
    manifest, stage, database_id, _, commands = opening_runner
    original = operator.run

    def damaged(*args):
        if args[:4] == ("docker", "inspect", "--format", "{{.Image}}") and damage == "image":
            return "sha256:" + "b" * 64
        if args[:4] == ("docker", "inspect", "--format", "{{json .Config.Env}}"):
            values = json.loads(original(*args))
            if damage == "environment":
                values.append("PYTHONSTARTUP=/tmp/unsafe")
            elif damage == "target":
                values[0] = "DATABASE_URL=postgresql+asyncpg://test:secret@other/isolated"
            return json.dumps(values)
        return original(*args)

    monkeypatch.setattr(operator, "run", damaged)
    if damage == "enabled":
        monkeypatch.setattr(operator, "sql", lambda *_args: "true")
    if damage == "fence":

        def failed_fence(*_args):
            raise ValueError("fence lost")

        monkeypatch.setattr(operator, "assert_inventory_fence", failed_fence)
    with pytest.raises(ValueError):
        operator.inventory_run_opening(manifest, stage, database_id, "apply")
    assert not any(args[:2] == ("docker", "run") for args in commands)
    assert not list(stage.iterdir())


@pytest.fixture
def enable_observation(operator, monkeypatch, fenced_observation):
    manifest, stage, database_id, _, _, _, _ = fenced_observation
    manifest["opening_plan_sha256"] = "e" * 64
    operation = operator.canonical(manifest)
    for phase in ("fenced", "opened", "reconciled"):
        path = stage / f"inventory-{phase}.json"
        path.write_text(json.dumps({"operation_sha256": operation, "phase": phase, "evidence": {}}))
        path.chmod(0o600)
    monkeypatch.setattr(operator, "read_protected", lambda path: json.loads(path.read_text()))
    fences = []
    monkeypatch.setattr(operator, "assert_inventory_fence", lambda *args: fences.append(args))
    monkeypatch.setattr(
        operator,
        "inventory_run_opening",
        lambda *_args: {"status": "reconciled", "plan_hash": manifest["opening_plan_sha256"]},
    )
    return manifest, stage, database_id, fences


@pytest.mark.parametrize("replay", [False, True])
def test_enable_requires_fresh_reconciliation_and_is_replay_safe(
    operator, monkeypatch, enable_observation, replay
):
    manifest, stage, database_id, fences = enable_observation
    queries = []
    result = (
        {"changed": 0, "recorded": 0, "previous": 1, "valid_previous": 1}
        if replay
        else {"changed": 1, "recorded": 1, "previous": 0, "valid_previous": 0}
    )

    def sql(_db, query):
        queries.append(query)
        return json.dumps(result) if query.startswith("WITH previous") else "true"

    monkeypatch.setattr(operator, "sql", sql)
    response = operator.inventory_enable(manifest, stage, database_id)
    assert response["replayed"] is replay
    assert len(fences) == 3
    assert len(queries) == 2
    assert "INSERT INTO audit_events" in queries[0]
    assert operator.canonical(manifest) in queries[0]


@pytest.mark.parametrize(
    "failure", ["checkpoint", "reconciliation", "conflicting_audit", "disabled"]
)
def test_enable_fails_closed_when_evidence_or_database_conflicts(
    operator, monkeypatch, enable_observation, failure
):
    manifest, stage, database_id, _ = enable_observation
    if failure == "checkpoint":
        (stage / "inventory-reconciled.json").unlink()
    if failure == "reconciliation":
        monkeypatch.setattr(operator, "inventory_run_opening", lambda *_args: {"status": "partial"})
    result = {"changed": 0, "recorded": 0, "previous": 1, "valid_previous": 0}
    if failure == "disabled":
        result["valid_previous"] = 1
    calls = []

    def sql(_db, query):
        calls.append(query)
        return json.dumps(result) if query.startswith("WITH previous") else "false"

    monkeypatch.setattr(operator, "sql", sql)
    with pytest.raises((ValueError, FileNotFoundError)):
        operator.inventory_enable(manifest, stage, database_id)
    if failure in {"checkpoint", "reconciliation"}:
        assert not calls


@pytest.fixture
def opening_sequence(operator, monkeypatch, tmp_path):
    stage = tmp_path / "stage"
    stage.mkdir(mode=0o700)
    root = tmp_path / "recovery"
    root.mkdir()
    (root / "input").mkdir()
    operator.ROOT = root
    manifest = {"opening_plan_sha256": "a" * 64, "deployed_sha": "b" * 40}
    opening = {"plan_hash": manifest["opening_plan_sha256"], "products": [{"id": 1}]}
    monkeypatch.setattr(operator, "inventory_stage_plan", lambda *_args: copy.deepcopy(opening))
    path = root / "input/inventory-opening.json"
    path.write_text(json.dumps(opening))
    path.chmod(0o600)
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator, "assert_inventory_fence", lambda *_args: None)
    state = {"flag": "false", "audit_count": "0", "calls": []}

    def sql(_db, query):
        return state["audit_count"] if "count(*) FROM audit_events" in query else state["flag"]

    monkeypatch.setattr(operator, "sql", sql)

    def run(_manifest, _stage, _db, phase):
        state["calls"].append(phase)
        return {"status": "reconciled" if phase == "reconcile" else "success"}

    monkeypatch.setattr(operator, "inventory_run_opening", run)

    def enable(_manifest, _stage, _db):
        state["calls"].append("enable")
        replayed = state["flag"] == "true"
        state["flag"] = "true"
        state["audit_count"] = "1"
        return {"status": "enabled", "replayed": replayed}

    monkeypatch.setattr(operator, "inventory_enable", enable)
    return manifest, stage, state


def test_opening_sequence_orders_phases_and_leaves_restoration_to_caller(
    operator, opening_sequence
):
    manifest, stage, state = opening_sequence
    result = operator.inventory_open_and_enable(manifest, stage, "db-id")
    assert result == {"status": "enabled", "replayed": False}
    assert state["calls"] == ["apply", "reconcile", "enable"]
    assert all(
        (stage / f"inventory-{phase}.json").exists()
        for phase in ("fenced", "opened", "reconciled", "enabled")
    )
    assert not (stage / "inventory-restored.json").exists()


def test_opening_sequence_resumes_after_enable_before_checkpoint(
    operator, monkeypatch, opening_sequence
):
    manifest, stage, state = opening_sequence
    enable = operator.inventory_enable

    def crash(*args):
        enable(*args)
        raise RuntimeError("simulated interruption after committed enable")

    monkeypatch.setattr(operator, "inventory_enable", crash)
    with pytest.raises(RuntimeError, match="simulated interruption"):
        operator.inventory_open_and_enable(manifest, stage, "db-id")
    assert state["flag"] == "true"
    assert not (stage / "inventory-enabled.json").exists()
    monkeypatch.setattr(operator, "inventory_enable", enable)
    state["calls"].clear()
    assert operator.inventory_open_and_enable(manifest, stage, "db-id")["replayed"] is True
    assert state["calls"] == ["enable"]
    assert (stage / "inventory-enabled.json").exists()


def test_opening_sequence_refuses_ambiguous_enabled_or_disabled_state(operator, opening_sequence):
    manifest, stage, state = opening_sequence
    state["flag"] = "true"
    with pytest.raises(ValueError, match="resume checkpoint missing"):
        operator.inventory_open_and_enable(manifest, stage, "db-id")
    assert state["calls"] == []
    state["flag"] = "false"
    state["audit_count"] = "1"
    with pytest.raises(ValueError, match="prior inventory enable"):
        operator.inventory_open_and_enable(manifest, stage, "db-id")
    assert state["calls"] == []


@pytest.fixture
def restore_observation(operator):
    services = [
        "db",
        "nginx",
        "auth-service",
        "app",
        "worker",
        "worker-media",
        "worker-maintenance",
        "rustfs",
        "loki",
        "vector",
    ]
    prior = []
    observed = []
    for index, service in enumerate(services):
        identifier = f"{index + 1:064x}"
        image = "sha256:" + f"{index + 11:064x}"
        prior.append(
            {
                "id": identifier,
                "service": service,
                "running": True,
                "image": image,
                "restart_policy": {"Name": "unless-stopped", "MaximumRetryCount": 0},
            }
        )
        observed.append(
            {
                "Id": identifier,
                "Image": image,
                "Config": {
                    "Labels": {
                        "com.docker.compose.project": operator.PROJECT,
                        "com.docker.compose.service": service,
                    }
                },
                "State": {"Running": service == "db"},
            }
        )
    return {"db": prior[0]["id"], "containers": prior}, observed


def test_inventory_restore_plan_starts_only_original_services_in_safe_order(
    operator, restore_observation
):
    state, observed = restore_observation
    plan = operator.inventory_restore_plan(state, observed)
    assert [row["service"] for row in plan] == [
        "rustfs",
        "loki",
        "auth-service",
        "app",
        "worker",
        "worker-media",
        "worker-maintenance",
        "vector",
        "nginx",
    ]


@pytest.mark.parametrize("damage", [None, "database", "app", "cohort", "retry_count"])
def test_restart_fence_covers_database_and_every_original_container(
    operator, monkeypatch, restore_observation, damage
):
    state, observed = restore_observation
    for row in observed:
        row["HostConfig"] = {"RestartPolicy": {"Name": "no", "MaximumRetryCount": 0}}
    if damage == "database":
        observed[0]["HostConfig"]["RestartPolicy"]["Name"] = "always"
    elif damage == "app":
        observed[3]["HostConfig"]["RestartPolicy"]["Name"] = "unless-stopped"
    elif damage == "cohort":
        observed.pop()
    elif damage == "retry_count":
        observed[-1]["HostConfig"]["RestartPolicy"]["MaximumRetryCount"] = 1
    monkeypatch.setattr(operator, "inventory", lambda: observed)
    if damage:
        with pytest.raises(ValueError):
            operator.assert_inventory_restart_policies(state)
    else:
        operator.assert_inventory_restart_policies(state)


@pytest.mark.parametrize(
    "damage", [None, "mode", "endpoint", "aliases", "ipv6", "id", "label", "address"]
)
def test_database_network_snapshot_rejects_unreviewed_topology(operator, monkeypatch, damage):
    network_id = "a" * 64
    endpoint = {
        "NetworkID": network_id,
        "IPAddress": "172.20.0.4",
        "Gateway": "172.20.0.1",
        "Aliases": ["alphatrade-db", "db"],
        "IPAMConfig": None,
        "Links": None,
        "DriverOpts": None,
        "GwPriority": 0,
        "GlobalIPv6Address": "",
        "GlobalIPv6PrefixLen": 0,
    }
    row = {
        "HostConfig": {"NetworkMode": "ckc_default"},
        "NetworkSettings": {"Networks": {"ckc_default": endpoint}},
    }
    details = {
        "Id": network_id,
        "Driver": "bridge",
        "Scope": "local",
        "EnableIPv6": False,
        "Internal": False,
        "Labels": {"com.docker.compose.project": "ckc", "com.docker.compose.network": "default"},
        "IPAM": {
            "Driver": "default",
            "Config": [{"Subnet": "172.20.0.0/16", "Gateway": "172.20.0.1"}],
        },
    }
    if damage == "mode":
        row["HostConfig"]["NetworkMode"] = "host"
    elif damage == "endpoint":
        endpoint["DriverOpts"] = {"unexpected": "value"}
    elif damage == "aliases":
        endpoint["Aliases"] = ["db", "db"]
    elif damage == "ipv6":
        details["EnableIPv6"] = True
    elif damage == "id":
        details["Id"] = "b" * 64
    elif damage == "label":
        details["Labels"]["com.docker.compose.project"] = "other"
    elif damage == "address":
        endpoint["IPAddress"] = "172.21.0.4"
    monkeypatch.setattr(operator, "run", lambda *_args: json.dumps(details))
    if damage:
        with pytest.raises(ValueError):
            operator.inventory_capture_database_network(row)
    else:
        assert operator.inventory_capture_database_network(row) == {
            "name": "ckc_default",
            "id": network_id,
            "address": "172.20.0.4",
            "aliases": ["alphatrade-db", "db"],
            "subnet": "172.20.0.0/16",
            "gateway": "172.20.0.1",
            "internal": False,
        }


@pytest.mark.parametrize(
    "failure", [None, "version", "disconnect", "start", "identity", "restart", "connect", "fence"]
)
def test_offline_database_recovery_isolated_start_and_failure_stop(
    operator, monkeypatch, tmp_path, failure
):
    db = "d" * 64
    image = "sha256:" + "e" * 64
    network = {
        "name": "ckc_default",
        "id": "a" * 64,
        "address": "172.20.0.4",
        "aliases": ["alphatrade-db", "db"],
        "subnet": "172.20.0.0/16",
        "gateway": "172.20.0.1",
        "internal": False,
    }
    manifest = {"database": "isolated", "schema_revision": "074_test", "system_identifier": "123"}
    state = {"running": False, "connected": True, "events": []}

    def row():
        endpoint = {
            "NetworkID": network["id"],
            "IPAddress": network["address"],
            "Aliases": network["aliases"],
        }
        return {
            "Id": db,
            "Image": image,
            "State": {"Running": state["running"]},
            "NetworkSettings": {
                "Networks": {network["name"]: endpoint} if state["connected"] else {},
                "Ports": {},
            },
        }

    monkeypatch.setattr(
        operator, "inventory_offline_fence_observation", lambda *_args: (row(), network)
    )
    monkeypatch.setattr(operator, "inventory", lambda: [row()])

    def run(*args):
        if args[:2] == ("docker", "version"):
            return "other" if failure == "version" else "29.7.1 1.55"
        if args[:3] == ("docker", "network", "disconnect"):
            state["events"].append("disconnect")
            if failure == "disconnect":
                raise ValueError("disconnect failed")
            state["connected"] = False
        elif args[:2] == ("docker", "start"):
            state["events"].append("start")
            if failure == "start":
                raise ValueError("start failed")
            state["running"] = True
        elif args[:3] == ("docker", "network", "connect"):
            state["events"].append("connect")
            assert args[-4:] == ("--ip", network["address"], network["name"], db)
            if failure == "connect":
                raise ValueError("connect failed")
            state["connected"] = True
        elif args[:2] == ("docker", "stop"):
            state["events"].append("stop")
            state["running"] = False
        else:
            pytest.fail(f"unexpected command {args}")
        return ""

    def sql(_db, query):
        if query == "SELECT current_database()":
            return "wrong" if failure == "identity" else "isolated"
        if query == "SELECT version_num FROM alembic_version":
            return "074_test"
        if query == "SELECT system_identifier::text FROM pg_catalog.pg_control_system()":
            return "123"
        if query.startswith("ALTER SYSTEM"):
            state["events"].append("restrict")
            return ""
        if query == "SHOW listen_addresses":
            return "localhost"
        pytest.fail(f"unexpected query {query}")

    def restart(_db):
        state["events"].append("restart")
        return "wrong" if failure == "restart" else "localhost"

    def fence(*_args):
        state["events"].append("fence")
        if failure == "fence":
            raise ValueError("fence failed")

    monkeypatch.setattr(operator, "run", run)
    monkeypatch.setattr(operator, "sql", sql)
    monkeypatch.setattr(operator, "restart_database", restart)
    monkeypatch.setattr(operator, "assert_inventory_fence", fence)
    if failure:
        with pytest.raises(ValueError):
            operator.inventory_recover_offline_database(manifest, tmp_path, db)
        assert ("stop" in state["events"]) is (failure != "version")
    else:
        assert (
            operator.inventory_recover_offline_database(manifest, tmp_path, db)["status"]
            == "fenced"
        )
        assert state["events"] == ["disconnect", "start", "restrict", "restart", "connect", "fence"]


@pytest.mark.parametrize(
    "damage",
    [None, "writer", "restart", "network", "port", "peer", "job", "storage", "missing_storage"],
)
def test_offline_observation_requires_a_fenced_scoped_cohort(
    operator, monkeypatch, tmp_path, restore_observation, damage
):
    state, rows = restore_observation
    stage = tmp_path / "stage"
    stage.mkdir()
    operator.STATE_FILE = stage / "runtime-state.json"
    operator.APP = tmp_path / "app"
    operator.APP.mkdir()
    manifest = {"deployed_sha": "a" * 40, "schema_revision": "074_test"}
    (operator.APP / ".deployed-commit").write_text(manifest["deployed_sha"])
    marker = {
        "status": "activation_in_progress",
        "operation_kind": "inventory_opening",
        "plan_sha256": operator.canonical(manifest),
        "candidate_sha": manifest["deployed_sha"],
        "pre_change_sha": manifest["deployed_sha"],
        "target_schema": manifest["schema_revision"],
    }
    db = state["db"]
    state["listener"] = {"published_ports": {}}
    state["db_network"] = {"name": "ckc_default", "id": "a" * 64}
    state["host_units"] = {"alphatrade-media-backup.timer": {}}
    for row in rows:
        row["HostConfig"] = {"RestartPolicy": {"Name": "no", "MaximumRetryCount": 0}}
        row["State"]["Running"] = False
    database = rows[0]
    database["HostConfig"].update({"NetworkMode": "ckc_default", "PortBindings": {}})
    database["NetworkSettings"] = {"Networks": {"ckc_default": {"NetworkID": "a" * 64}}}
    database["Mounts"] = [{"Source": "/test/db", "RW": True}]
    if damage == "writer":
        rows[3]["State"]["Running"] = True
    elif damage == "restart":
        rows[0]["HostConfig"]["RestartPolicy"]["Name"] = "always"
    elif damage == "network":
        database["NetworkSettings"]["Networks"]["ckc_default"]["NetworkID"] = "b" * 64
    elif damage == "port":
        database["HostConfig"]["PortBindings"] = {"5432/tcp": []}
    elif damage == "missing_storage":
        database["Mounts"] = []
    monkeypatch.setattr(operator, "inventory_stage_plan", lambda *_args: {})
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator, "read_protected", lambda *_args, **_kwargs: copy.deepcopy(marker))
    monkeypatch.setattr(operator, "runtime_state", lambda: copy.deepcopy(state))
    monkeypatch.setattr(operator, "inventory_validate_saved_database_network", lambda value: value)
    monkeypatch.setattr(operator, "inventory", lambda: copy.deepcopy(rows))
    monkeypatch.setattr(operator, "observe_host_jobs", lambda: list(state["host_units"]))
    monkeypatch.setattr(operator, "verify_503", lambda: None)
    monkeypatch.setattr(operator, "verify_mirror_disabled", lambda: None)

    def run(*args):
        if args[:3] == ("docker", "network", "inspect"):
            return json.dumps({"foreign": {}} if damage == "peer" else {})
        if args[:3] == ("docker", "ps", "-q"):
            return "foreign" if damage == "storage" else ""
        if args[:2] == ("docker", "inspect"):
            return json.dumps(
                [{"Id": "foreign", "HostConfig": {}, "Mounts": [{"Source": "/test/db/child"}]}]
            )
        if "--property=LoadState" in args:
            return "loaded" if damage == "job" else "masked"
        if "--property=ActiveState" in args:
            return "inactive"
        pytest.fail(f"unexpected command {args}")

    monkeypatch.setattr(operator, "run", run)
    if damage:
        with pytest.raises(ValueError):
            operator.inventory_offline_fence_observation(manifest, stage, db)
    else:
        result, network = operator.inventory_offline_fence_observation(manifest, stage, db)
        assert result["Id"] == db and network["name"] == "ckc_default"


@pytest.mark.parametrize("kind", ["inventory_opening", "schema_migration"])
def test_emergency_refence_disables_database_restart_only_for_inventory(
    operator, monkeypatch, tmp_path, kind
):
    operator.STATE_FILE = tmp_path / "runtime-state.json"
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    operator.PENDING_MARKER.write_text(json.dumps({"operation_kind": kind}))
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator, "runtime_state", lambda: {"db": "d" * 64})
    events = []
    monkeypatch.setattr(operator, "run", lambda *args: events.append(args))
    operator.refence_inventory_database_policy()
    assert events == (
        [("docker", "update", "--restart=no", "d" * 64)] if kind == "inventory_opening" else []
    )


@pytest.mark.parametrize("case", ["inventory", "schema", "running", "policy", "signal"])
def test_listener_refence_accepts_only_a_confirmed_stopped_inventory_database(
    operator, monkeypatch, tmp_path, case
):
    db = "d" * 64
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    operator.PENDING_MARKER.write_text(
        json.dumps(
            {"operation_kind": "schema_migration" if case == "schema" else "inventory_opening"}
        )
    )
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator, "runtime_state", lambda: {"db": db})
    events = []

    def run(*args):
        if args[:4] == ("docker", "inspect", "--format", "{{.State.Running}}"):
            return "true" if not events or case == "running" else "false"
        if args[:2] == ("docker", "stop"):
            events.append("stop")
            return ""
        if args[:4] == ("docker", "inspect", "--format", "{{json .HostConfig.RestartPolicy}}"):
            return json.dumps(
                {"Name": "always" if case == "policy" else "no", "MaximumRetryCount": 0}
            )
        pytest.fail(f"unexpected command {args}")

    def collect():
        raise InterruptedError("signal") if case == "signal" else ValueError("not ready")

    monkeypatch.setattr(operator, "run", run)
    monkeypatch.setattr(operator, "collect_fence", collect)
    if case == "inventory":
        operator.refence_listener()
    else:
        with pytest.raises(InterruptedError if case == "signal" else ValueError):
            operator.refence_listener()
    assert events == ["stop"]


@pytest.mark.parametrize(
    "damage", ["missing", "extra", "running", "image", "role", "policy", "cohort"]
)
def test_inventory_restore_plan_rejects_unreviewed_or_changed_state(
    operator, restore_observation, damage
):
    state, observed = restore_observation
    if damage == "missing":
        observed.pop()
    elif damage == "extra":
        observed.append(copy.deepcopy(observed[-1]))
    elif damage == "running":
        observed[-1]["State"]["Running"] = True
    elif damage == "image":
        observed[-1]["Image"] = "sha256:" + "f" * 64
    elif damage == "role":
        observed[-1]["Config"]["Labels"]["com.docker.compose.project"] = "other"
    elif damage == "policy":
        state["containers"][-1]["restart_policy"]["Name"] = "unexpected"
    else:
        state["containers"][1]["running"] = False
    with pytest.raises(ValueError):
        operator.inventory_restore_plan(state, observed)


@pytest.mark.parametrize("failure", [None, "worker", "health", "image", "heartbeat", "restart"])
def test_inventory_core_readiness_requires_stable_original_services_and_fresh_workers(
    operator, monkeypatch, restore_observation, failure
):
    state, observed = restore_observation
    plan = operator.inventory_restore_plan(state, observed)
    for row in observed:
        row["State"] = {"Running": True, "Health": {"Status": "healthy"}}
        row["RestartCount"] = 0
    worker = next(
        row for row in observed if row["Config"]["Labels"]["com.docker.compose.service"] == "worker"
    )
    app = next(
        row for row in observed if row["Config"]["Labels"]["com.docker.compose.service"] == "app"
    )
    if failure == "worker":
        worker["State"]["Running"] = False
    elif failure == "health":
        app["State"]["Health"]["Status"] = "unhealthy"
    elif failure == "image":
        app["Image"] = "sha256:" + "f" * 64
    counter = {"value": 0}

    def inventory():
        snapshot = copy.deepcopy(observed)
        if failure == "restart":
            counter["value"] += 1
            next(row for row in snapshot if row["Id"] == app["Id"])["RestartCount"] = counter[
                "value"
            ]
        return snapshot

    monkeypatch.setattr(operator, "inventory", inventory)
    monkeypatch.setattr(operator, "sql", lambda *_args: "2" if failure == "heartbeat" else "3")
    monkeypatch.setattr(operator.time, "sleep", lambda *_args: None)
    if failure is None:
        operator.inventory_wait_core(state["db"], 1, plan)
    else:
        with pytest.raises(ValueError, match="not healthy"):
            operator.inventory_wait_core(state["db"], 1, plan)


@pytest.fixture
def restore_sequence(operator, monkeypatch, tmp_path, restore_observation):
    state, observed = restore_observation
    state["host_units"] = {}
    stage = tmp_path / "stage"
    stage.mkdir(mode=0o700)
    root = tmp_path / "recovery"
    root.mkdir()
    (root / "input").mkdir()
    operator.ROOT = root
    operator.PENDING_MARKER = root / "activation-pending.json"
    manifest = {
        "opening_plan_sha256": "a" * 64,
        "deployed_sha": "b" * 40,
        "schema_revision": "074_promotion_attribution",
    }
    operation = operator.canonical(manifest)
    opening = {"plan_hash": manifest["opening_plan_sha256"], "products": [{"id": 1}]}
    monkeypatch.setattr(operator, "inventory_stage_plan", lambda *_args: copy.deepcopy(opening))
    opening_path = root / "input/inventory-opening.json"
    opening_path.write_text(json.dumps(opening))
    opening_path.chmod(0o600)
    marker = {
        "status": "activation_in_progress",
        "operation_kind": "inventory_opening",
        "plan_sha256": operation,
        "candidate_sha": manifest["deployed_sha"],
        "target_schema": manifest["schema_revision"],
    }
    operator.PENDING_MARKER.write_text(json.dumps(marker))
    operator.PENDING_MARKER.chmod(0o600)
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    common = {"plan_sha256": manifest["opening_plan_sha256"], "products": 1}
    operator.inventory_checkpoint(stage, operation, "fenced", {"database_container": state["db"]})
    for phase in ("opened", "reconciled", "enabled"):
        operator.inventory_checkpoint(stage, operation, phase, common)
    events = []
    monkeypatch.setattr(operator, "assert_inventory_fence", lambda *_args: events.append("fence"))
    monkeypatch.setattr(
        operator, "inventory_enable", lambda *_args: {"status": "enabled", "replayed": True}
    )
    monkeypatch.setattr(operator, "runtime_state", lambda: copy.deepcopy(state))
    monkeypatch.setattr(operator, "inventory", lambda: copy.deepcopy(observed))
    monkeypatch.setattr(operator, "restore_listener", lambda *_args: events.append("listener"))
    monkeypatch.setattr(operator, "inventory_wait_core", lambda *_args: events.append("core"))
    monkeypatch.setattr(operator, "wait_public_release", lambda *_args: events.append("public"))
    monkeypatch.setattr(operator, "restore_host_jobs", lambda: events.append("host_jobs"))
    monkeypatch.setattr(
        operator, "verify_inventory_restored_host_jobs", lambda: events.append("host_jobs_checked")
    )
    monkeypatch.setattr(
        operator,
        "inventory_verify_restored_policies",
        lambda *_args: events.append("policies_checked"),
    )
    monkeypatch.setattr(operator, "refence", lambda: events.append("refence"))
    monkeypatch.setattr(operator.signal, "signal", lambda *_args: None)
    monkeypatch.setattr(operator, "sql", lambda _db, query: "0" if "count(*)" in query else "true")

    def run(*args):
        events.append(args)
        if args[:4] == ("docker", "inspect", "--format", "{{json .Config.Env}}"):
            return json.dumps(["BASE_DOMAIN=example.test"])
        if args[:1] == ("curl",):
            return json.dumps({"keys": [{"kid": "test"}]}) if "--fail" in args else "401"
        return ""

    monkeypatch.setattr(operator, "run", run)
    return manifest, stage, state, events


def test_inventory_restore_records_success_before_clearing_marker(operator, restore_sequence):
    manifest, stage, state, events = restore_sequence
    result = operator.inventory_restore(manifest, stage, state["db"])
    assert result["status"] == "restored"
    assert (stage / "inventory-restoring.json").exists()
    assert (stage / "inventory-verified.json").exists()
    assert (stage / "inventory-restored.json").exists()
    assert not operator.PENDING_MARKER.exists()
    assert events.index("listener") < events.index("core") < events.index("public")
    assert events.index("host_jobs") < max(i for i, event in enumerate(events) if event == "public")
    assert ("docker", "update", "--restart=unless-stopped", state["db"]) in events
    updates = [
        event for event in events if isinstance(event, tuple) and event[:2] == ("docker", "update")
    ]
    assert updates[-1][-1] == state["db"]
    assert events.index("host_jobs") < events.index("host_jobs_checked") < events.index(updates[0])
    assert events.index(updates[-1]) < events.index("policies_checked")


@pytest.mark.parametrize("failure_index", range(10))
def test_restart_policy_failure_never_advances_past_failed_container(
    operator, monkeypatch, restore_observation, failure_index
):
    state, _ = restore_observation
    attempted = []

    def run(*args):
        attempted.append(args[-1])
        if len(attempted) == failure_index + 1:
            raise ValueError("injected policy failure")

    monkeypatch.setattr(operator, "run", run)
    with pytest.raises(ValueError, match="injected policy failure"):
        operator.inventory_restore_restart_policies(state)
    assert len(attempted) == failure_index + 1
    if failure_index < len(state["containers"]) - 1:
        assert state["db"] not in attempted


@pytest.mark.parametrize("damage", ["late_policy", "duplicate"])
def test_restart_policy_preflight_rejects_invalid_snapshot_before_any_update(
    operator, monkeypatch, restore_observation, damage
):
    state, _ = restore_observation
    if damage == "late_policy":
        state["containers"][0]["restart_policy"]["Name"] = "invalid"
    else:
        state["containers"][-1]["id"] = state["containers"][-2]["id"]
    monkeypatch.setattr(operator, "run", lambda *_args: pytest.fail("unexpected policy update"))
    with pytest.raises(ValueError):
        operator.inventory_restore_restart_policies(state)


@pytest.mark.parametrize(
    "damage",
    [None, "missing", "extra", "image", "project", "service", "running", "policy", "retry"],
)
def test_restored_policies_require_the_exact_observed_cohort(
    operator, monkeypatch, restore_observation, damage
):
    state, observed = restore_observation
    for saved, row in zip(state["containers"], observed):
        row["State"]["Running"] = saved["running"]
        row["HostConfig"] = {"RestartPolicy": copy.deepcopy(saved["restart_policy"])}
    if damage == "missing":
        observed.pop()
    elif damage == "extra":
        observed.append(copy.deepcopy(observed[-1]))
    elif damage == "image":
        observed[-1]["Image"] = "sha256:" + "f" * 64
    elif damage == "project":
        observed[-1]["Config"]["Labels"]["com.docker.compose.project"] = "other"
    elif damage == "service":
        observed[-1]["Config"]["Labels"]["com.docker.compose.service"] = "other"
    elif damage == "running":
        observed[-1]["State"]["Running"] = False
    elif damage == "policy":
        observed[-1]["HostConfig"]["RestartPolicy"]["Name"] = "no"
    elif damage == "retry":
        observed[-1]["HostConfig"]["RestartPolicy"]["MaximumRetryCount"] = 1
    monkeypatch.setattr(operator, "inventory", lambda: observed)
    if damage:
        with pytest.raises(ValueError):
            operator.inventory_verify_restored_policies(state)
    else:
        operator.inventory_verify_restored_policies(state)


@pytest.mark.parametrize(
    "damage", [None, "timer_inactive", "file_state", "unexpected_active", "neon_unmasked"]
)
def test_host_job_restoration_verifies_observed_states(operator, monkeypatch, damage):
    timer = "alphatrade-media-backup.timer"
    service = "alphatrade-recovery-controller.service"
    neon = "alphatrade-neon-mirror.timer"
    units = {
        timer: {"active": "active", "unit_file_state": "enabled", "type": "timer"},
        service: {"active": "inactive", "unit_file_state": "enabled", "type": "simple"},
        neon: {"active": "inactive", "unit_file_state": "enabled", "type": "timer"},
    }
    observed = {
        timer: {"LoadState": "loaded", "ActiveState": "active", "UnitFileState": "enabled"},
        service: {"LoadState": "loaded", "ActiveState": "inactive", "UnitFileState": "enabled"},
        neon: {"LoadState": "masked", "ActiveState": "inactive", "UnitFileState": "masked"},
    }
    if damage == "timer_inactive":
        observed[timer]["ActiveState"] = "inactive"
    elif damage == "file_state":
        observed[timer]["UnitFileState"] = "disabled"
    elif damage == "unexpected_active":
        observed[service]["ActiveState"] = "active"
    elif damage == "neon_unmasked":
        observed[neon]["LoadState"] = "loaded"
    monkeypatch.setattr(operator, "runtime_state", lambda: {"host_units": units})
    monkeypatch.setattr(operator, "run", lambda *args: observed[args[2]][args[3].split("=", 1)[1]])
    if damage:
        with pytest.raises(ValueError):
            operator.verify_inventory_restored_host_jobs()
    else:
        operator.verify_inventory_restored_host_jobs()


@pytest.mark.parametrize(
    "failure",
    [
        "listener",
        "core",
        "nginx",
        "public",
        "auth",
        "host_jobs",
        "host_jobs_check",
        "policy",
        "policy_check",
        "marker_sync",
    ],
)
def test_inventory_restore_failure_refences_and_preserves_marker(
    operator, monkeypatch, restore_sequence, failure
):
    manifest, stage, state, events = restore_sequence
    if failure in {"listener", "core", "public", "host_jobs", "host_jobs_check", "policy_check"}:
        name = {
            "listener": "restore_listener",
            "core": "inventory_wait_core",
            "public": "wait_public_release",
            "host_jobs": "restore_host_jobs",
            "host_jobs_check": "verify_inventory_restored_host_jobs",
            "policy_check": "inventory_verify_restored_policies",
        }[failure]

        def fail(*_args):
            raise ValueError("injected restore failure")

        monkeypatch.setattr(operator, name, fail)
    elif failure == "marker_sync":

        def fail_after_unlink(*_args, **_kwargs):
            operator.PENDING_MARKER.unlink()
            raise OSError("injected marker durability failure")

        monkeypatch.setattr(operator, "clear_pending_activation_marker", fail_after_unlink)
    else:
        original = operator.run

        def run(*args):
            if (
                failure == "nginx"
                and args[:2] == ("docker", "start")
                and args[2] == state["containers"][1]["id"]
            ):
                raise ValueError("injected nginx failure")
            if failure == "auth" and args[:1] == ("curl",):
                return "{}"
            if failure == "policy" and args[:2] == ("docker", "update"):
                raise ValueError("injected policy failure")
            return original(*args)

        monkeypatch.setattr(operator, "run", run)
    with pytest.raises((ValueError, OSError)):
        operator.inventory_restore(manifest, stage, state["db"])
    assert "refence" in events
    assert operator.PENDING_MARKER.exists()
    assert (stage / "inventory-restoring.json").exists()
    assert (stage / "inventory-verified.json").exists() is (
        failure in {"policy", "policy_check", "marker_sync"}
    )
    assert (stage / "inventory-restored.json").exists() is (failure == "marker_sync")

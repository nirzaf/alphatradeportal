"""Operator preparation contracts; no Docker or production operations executed."""

from __future__ import annotations

import ast
import hashlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tarfile
import types
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

SCRIPT = Path(__file__).parents[2] / "scripts/recovery-controlled-release.sh"
PROBE_069 = Path(__file__).parents[2] / "scripts/recovery-forward-probe-058-to-069.py"
RUNTIME_069 = Path(__file__).parents[2] / "scripts/recovery-forward-runtime-058-to-069.py"
RUNTIME_068 = Path(__file__).parents[2] / "scripts/recovery-forward-runtime-058-to-068.py"
RUNTIME_077 = Path(__file__).parents[2] / "scripts/recovery-forward-runtime-076-to-077.py"
POLICY = Path(__file__).parents[2] / "scripts/recovery_release_plan.py"


def test_schema_069_auth_migrations_reuse_one_ephemeral_secret():
    tree = ast.parse(RUNTIME_069.read_text())
    main = next(
        node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "main"
    )
    migration = next(
        node
        for node in ast.walk(main)
        if isinstance(node, ast.FunctionDef) and node.name == "run_auth_migration"
    )
    migration_scope = next(
        node.body for node in ast.walk(main) if isinstance(node, ast.Try) and migration in node.body
    )
    migration_index = migration_scope.index(migration)
    secret_bindings = [
        node
        for node in migration_scope[:migration_index]
        if isinstance(node, ast.Assign)
        and any(
            isinstance(target, ast.Name) and target.id == "better_auth_secret"
            for target in node.targets
        )
    ]
    assert len(secret_bindings) == 1
    assert "uuid.uuid4()" in ast.unparse(secret_bindings[0].value)

    auth_environment = next(
        node.value
        for node in migration.body
        if isinstance(node, ast.Assign)
        and any(isinstance(target, ast.Name) and target.id == "auth_env" for target in node.targets)
    )
    assert isinstance(auth_environment, ast.Dict)
    secret_value = next(
        value
        for key, value in zip(auth_environment.keys, auth_environment.values)
        if isinstance(key, ast.Constant) and key.value == "BETTER_AUTH_SECRET"
    )
    assert isinstance(secret_value, ast.Name)
    assert secret_value.id == "better_auth_secret"
    assert not any(
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and isinstance(node.func.value, ast.Name)
        and node.func.value.id == "uuid"
        and node.func.attr == "uuid4"
        for node in ast.walk(migration)
    )
    migration_calls = sorted(
        (
            node
            for node in ast.walk(main)
            if isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == "run_auth_migration"
        ),
        key=lambda node: node.lineno,
    )
    assert [ast.literal_eval(node.args[0]) for node in migration_calls] == [
        "-auth-migrate-initial",
        "-auth-migrate-post-schema",
    ]


def test_schema_069_probe_rejects_unknown_mode_before_database_configuration():
    environment = os.environ.copy()
    environment.pop("DATABASE_URL", None)

    help_result = subprocess.run(
        [sys.executable, str(PROBE_069), "--help"],
        check=False,
        capture_output=True,
        text=True,
        env=environment,
        timeout=15,
    )
    assert help_result.returncode == 0
    assert "migrate058" in help_result.stdout
    assert "candidate_post_auth_migrate" in help_result.stdout

    invalid_result = subprocess.run(
        [sys.executable, str(PROBE_069), "unknown-mode"],
        check=False,
        capture_output=True,
        text=True,
        env=environment,
        timeout=15,
    )
    assert invalid_result.returncode == 2
    assert "invalid choice" in invalid_result.stderr
    assert "DATABASE_URL" not in invalid_result.stderr
    assert "Traceback" not in invalid_result.stderr


@pytest.fixture
def operator(monkeypatch):
    source = SCRIPT.read_text().split("<<'PY'\n", 1)[1].rsplit("\nPY", 1)[0]
    module = types.ModuleType("operator_under_test")
    exec(compile(source, str(SCRIPT), "exec"), module.__dict__)
    module.run_under_test = module.run

    def forbidden(*args, **kwargs):
        pytest.fail(f"unexpected external command: {args}")

    monkeypatch.setattr(module, "run", forbidden)
    return module


@pytest.mark.parametrize("require_receipt", [False, True])
def test_079_root_operator_stops_before_prepare_receipt_or_host_evidence(
    operator, monkeypatch, require_receipt
):
    monkeypatch.setattr(operator, "TOOL", POLICY)
    monkeypatch.setattr(operator, "protected", lambda path: path)

    def local_input(path, _module):
        assert path.name == "plan.json"
        return {"version": 6, "resume_post_schema": True}

    monkeypatch.setattr(operator, "load_json", local_input)
    with pytest.raises(ValueError, match="local rehearsal only"):
        operator.evidence(require_receipt=require_receipt)


def test_079_bootstrap_and_trusted_runner_are_not_enabled(operator, monkeypatch):
    request = {
        "action": "BUILD_IMMUTABLE_RELEASE_INPUTS",
        "profile_version": 6,
        "approved_candidate_sha": "c" * 40,
    }
    monkeypatch.setattr(operator, "read_protected", lambda path: request)
    with pytest.raises(ValueError, match="build request required"):
        operator.bootstrap_build()
    with pytest.raises(ValueError, match="unsupported recovery runner profile"):
        operator.verify_runner_provenance(6, {}, SCRIPT.parent)


def test_schema_077_rehearsal_uses_authoritative_alembic_current_output():
    spec = importlib.util.spec_from_file_location("recovery_runtime_077", RUNTIME_077)
    assert spec is not None and spec.loader is not None
    runtime = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(runtime)

    runtime.require_schema_077("077_facebook_publication_history (head)")
    with pytest.raises(RuntimeError, match="database did not reach schema 077"):
        runtime.require_schema_077("076_coordinated_pwa_updates (head)")


def test_schema_077_rehearsal_diagnostics_include_safe_operation_and_exit_code(monkeypatch):
    spec = importlib.util.spec_from_file_location("recovery_runtime_077", RUNTIME_077)
    assert spec is not None and spec.loader is not None
    runtime = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(runtime)
    sentinel = "sentinel-rehearsal-password"
    result = subprocess.CompletedProcess(
        args=["docker", "run"],
        returncode=17,
        stdout="",
        stderr=(
            "connection failed at postgresql+asyncpg://rehearsal:"
            + sentinel
            + "@test-db/forward_test password="
            + sentinel
        ),
    )
    monkeypatch.setattr(runtime.subprocess, "run", lambda *args, **kwargs: result)

    with pytest.raises(RuntimeError) as error:
        runtime.command(
            "docker",
            "run",
            "--env",
            "DATABASE_URL=postgresql+asyncpg://rehearsal:synthetic@test-db/forward_test",
            "sha256:" + "a" * 64,
            "alembic",
            "-c",
            "/code/alembic.ini",
            "upgrade",
            "head",
        )

    message = str(error.value)
    assert "operation=docker run sha256:aaaaaaaaaaaa alembic upgrade head" in message
    assert "exit_code=17" in message
    assert "connection failed" in message
    assert sentinel not in message
    assert "[REDACTED]" in message


@pytest.mark.parametrize("version", [1, 2, 3])
@pytest.mark.parametrize(
    "failure",
    [
        None,
        "unbound",
        "wrong_head",
        "missing_revision",
        "malformed",
        "wrong_directory",
        "entrypoint",
        "inspect_failure",
        "probe_failure",
    ],
)
def test_preflight_checks_the_actual_plan_bound_migration_image(
    operator, monkeypatch, version, failure
):
    from scripts import recovery_release_plan as policy

    profile = policy.plan_profile(version)
    app_image = "sha256:" + "a" * 64
    migration_image = app_image if version == 1 else "sha256:" + "b" * 64
    candidate_images = {"app": app_image}
    if version >= 2:
        candidate_images["migrate"] = migration_image
    plan = {
        "version": version,
        "pre_schema": profile["pre_schema"],
        "target_schema": profile["target_schema"],
        "source_images": {"candidate": candidate_images},
    }
    actual_image = "sha256:" + "c" * 64 if failure == "unbound" else migration_image
    prepared = {"sources": {"candidate": {"images": {"migrate": actual_image}}}}
    observed = {"head": profile["target_schema"], "chain": list(profile["migration_chain"])}
    if failure == "wrong_head":
        observed["head"] = "072_promotion_approvals"
    elif failure == "missing_revision":
        observed["chain"].pop(1)
    calls = []
    operator.TOOL = POLICY
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)

    def run(*args):
        calls.append(args)
        if args[:3] == ("docker", "image", "inspect"):
            assert args[-1] == actual_image
            if failure == "inspect_failure":
                raise subprocess.CalledProcessError(1, args)
            config = {"WorkingDir": "/code"}
            if failure == "wrong_directory":
                config["WorkingDir"] = "/other"
            elif failure == "entrypoint":
                config["Entrypoint"] = ["unreviewed"]
            return json.dumps(config)
        assert args[:3] == ("docker", "run", "--rm")
        assert args[args.index("--network") + 1] == "none"
        assert args[args.index("--entrypoint") + 2] == actual_image
        assert "--read-only" in args and "--pull=never" in args
        if failure == "probe_failure":
            raise subprocess.CalledProcessError(1, args)
        return "not-json" if failure == "malformed" else json.dumps(observed)

    monkeypatch.setattr(operator, "run", run)
    if failure is None:
        operator.verify_candidate_migration_image(plan, prepared)
        assert len(calls) == 2
    else:
        with pytest.raises((ValueError, subprocess.CalledProcessError)):
            operator.verify_candidate_migration_image(plan, prepared)
        if failure == "unbound":
            assert calls == []


def test_activation_stops_before_migration_when_the_image_graph_fails(
    operator, monkeypatch, tmp_path
):
    events = []
    plan = {"approved_candidate_sha": "a" * 40}
    monkeypatch.setattr(operator, "runtime_override", lambda *args: tmp_path / "override")
    monkeypatch.setattr(operator, "collect_fence", lambda: events.append("fence observed"))

    def reject(*args):
        events.append("image rejected")
        raise ValueError("candidate migration image head or revision chain mismatch")

    monkeypatch.setattr(operator, "verify_candidate_migration_image", reject)
    monkeypatch.setattr(operator, "isolated_migration", lambda *args: events.append("migration"))
    monkeypatch.setattr(operator, "run", lambda *args: events.append("command"))
    with pytest.raises(ValueError, match="head or revision chain mismatch"):
        operator.activate_steps(plan, tmp_path, {}, "db", {})
    assert events == ["fence observed", "image rejected"]


def test_operator_rejects_a_later_image_head_before_fencing_or_marker_creation(
    operator, monkeypatch, tmp_path
):
    from scripts import recovery_release_plan as policy

    profile = policy.plan_profile(3)
    candidate, pre_change, fallback = "a" * 40, "b" * 40, "c" * 40
    plan_hash = "d" * 64
    image = "sha256:" + "e" * 64
    plan = {
        "version": 3,
        "recovery_mode": "forward_only_no_database_restore",
        "approved_candidate_sha": candidate,
        "pre_change_sha": pre_change,
        "post_schema_fallback_sha": fallback,
        "pre_schema": profile["pre_schema"],
        "target_schema": profile["target_schema"],
        "source_images": {
            "candidate": {"migrate": image},
            "pre_change": {"app": image},
            "post_schema_fallback": {"app": image},
        },
    }
    result = {
        "plan_sha256": plan_hash,
        "receipt_sha256": "f" * 64,
        "review_action": profile["review_action"],
    }
    operator.ROOT = tmp_path
    operator.LOCK = tmp_path / "deploy.lock"
    operator.TOOL = POLICY
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    inputs = tmp_path / "input"
    runner = inputs / "runner"
    runner.mkdir(parents=True)
    reviewed_code = runner / "reviewed.py"
    reviewed_code.write_bytes(b"synthetic reviewed code")
    reviewed_code.chmod(0o600)
    ci = {
        "head_sha": candidate,
        "status": "completed",
        "conclusion": "success",
        "path": ".github/workflows/release-gate.yml",
        "id": 1,
    }
    review = {
        "action": result["review_action"],
        "plan_sha256": plan_hash,
        "receipt_sha256": result["receipt_sha256"],
        "release_gate_sha256": operator.canonical(ci),
        "project": "ckc",
        "recovery_mode": "forward_only_no_database_restore",
        "data_recovery_acknowledgment": "FORWARD_ONLY_NO_DATABASE_RESTORE_RECOVERY_POINT_RETAINED_RESTORE_UNTESTED",
        "runner_code_sha256": {
            reviewed_code.name: hashlib.sha256(reviewed_code.read_bytes()).hexdigest()
        },
    }
    for name, value in (
        ("receipt.json", {}),
        ("release-gate.json", ci),
        ("activation-review.json", review),
    ):
        path = inputs / name
        path.write_text(json.dumps(value))
        path.chmod(0o600)

    stage = tmp_path / ("prepared-" + plan_hash)
    sources = {}
    for role, sha in (
        ("candidate", candidate),
        ("pre_change", pre_change),
        ("post_schema_fallback", fallback),
    ):
        directory = stage / role
        directory.mkdir(parents=True)
        archive = directory / (sha + ".tar")
        with tarfile.open(archive, "w"):
            pass
        sources[role] = {
            "sha": sha,
            "archive_sha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
            "images": plan["source_images"][role],
        }
    (stage / "prepared.json").write_text(json.dumps({"plan_sha256": plan_hash, "sources": sources}))
    monkeypatch.setattr(operator.os, "geteuid", lambda: 0)
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(operator, "evidence", lambda **kwargs: (plan, result))
    monkeypatch.setattr(operator, "assert_post_schema_fallback_boundary", lambda *args: None)
    monkeypatch.setattr(operator, "verify_runner_provenance", lambda *args: None)
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), "activate"])
    events = []
    monkeypatch.setattr(operator, "preflight_listener", lambda: events.append("listener"))
    monkeypatch.setattr(operator, "fence", lambda *args, **kwargs: events.append("fence"))

    def run(*args):
        if args[:3] == ("docker", "image", "inspect"):
            if args[4] == "{{.Id}}":
                return args[-1]
            return json.dumps({"WorkingDir": "/code", "Entrypoint": None})
        assert args[:3] == ("docker", "run", "--rm")
        events.append("image probed")
        return json.dumps(
            {"head": "072_promotion_approvals", "chain": list(profile["migration_chain"])}
        )

    monkeypatch.setattr(operator, "run", run)
    with pytest.raises(ValueError, match="head or revision chain mismatch"):
        operator.main()
    assert events == ["image probed"]
    assert not operator.PENDING_MARKER.exists()


@pytest.mark.parametrize("runtime_path", [RUNTIME_068, RUNTIME_069])
def test_rehearsal_rejects_migration_image_drift_before_creating_database(
    runtime_path, monkeypatch, tmp_path
):
    spec = importlib.util.spec_from_file_location("recovery_runtime_under_test", runtime_path)
    runtime = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(runtime)
    version = 2 if runtime_path == RUNTIME_068 else 3
    profile = runtime.validator.plan_profile(version)
    app_image = "sha256:" + "a" * 64
    migration_image = "sha256:" + "b" * 64
    plan = {
        "version": version,
        "pre_schema": profile["pre_schema"],
        "target_schema": profile["target_schema"],
        "source_images": {
            "candidate": {
                "app": app_image,
                "migrate": migration_image,
                "auth-migrate": "sha256:" + "c" * 64,
                "nginx": "sha256:" + "d" * 64,
            },
            "pre_change": {},
            "post_schema_fallback": {"app": "sha256:" + "e" * 64},
        },
    }
    root = tmp_path / "recovery"
    (root / "input").mkdir(parents=True)
    plan_path = root / "input/plan.json"
    plan_path.write_text(json.dumps(plan))
    monkeypatch.setattr(
        runtime.validator, "prepare_validation", lambda value: {"plan_sha256": "f" * 64}
    )
    monkeypatch.setattr(
        runtime,
        "image",
        lambda image: {"Id": image, "Config": {"WorkingDir": "/code", "Entrypoint": None}},
    )
    monkeypatch.setattr(runtime, "HERE", tmp_path)
    monkeypatch.delenv("DOCKER_HOST", raising=False)
    monkeypatch.delenv("DOCKER_CONTEXT", raising=False)
    monkeypatch.setattr(
        sys, "argv", [str(runtime_path), "--plan", str(plan_path), "--recovery-root", str(root)]
    )
    calls = []

    def command(*args, **kwargs):
        calls.append(args)
        if args == ("docker", "context", "inspect"):
            return json.dumps(
                [{"Endpoints": {"docker": {"Host": "unix:///tmp/docker.sock"}}}]
            ).encode()
        assert args[:3] == ("docker", "run", "--rm")
        checked_image = args[args.index("--entrypoint") + 2]
        observed = {"head": profile["target_schema"], "chain": list(profile["migration_chain"])}
        if checked_image == migration_image:
            observed["head"] = "072_promotion_approvals"
        else:
            assert checked_image == app_image
        return json.dumps(observed).encode()

    monkeypatch.setattr(runtime, "command", command)
    with pytest.raises(ValueError, match="head or revision chain mismatch"):
        runtime.main()
    assert len(calls) == 3  # local context, app graph, migration-image graph
    assert not list(tmp_path.glob("runtime-recovery-rehearsal-*"))


def systemd_properties(operator, **overrides):
    values = {name: "" for name in operator.HOST_UNIT_PROPERTIES}
    values.update(overrides)
    return "\n".join(f"{name}={values[name]}" for name in operator.HOST_UNIT_PROPERTIES)


def test_systemd_property_reader_defaults_omitted_empty_values(operator, monkeypatch):
    returned = {
        "FragmentPath": "/usr/lib/systemd/system/docker.service",
        "ExecStart": "{ path=/usr/bin/dockerd ; argv[]=/usr/bin/dockerd }",
    }
    monkeypatch.setattr(
        operator,
        "run",
        lambda *args: "\n".join(f"{key}={value}" for key, value in returned.items()),
    )

    values = operator.systemd_property_values("docker.service")

    assert values["FragmentPath"] == returned["FragmentPath"]
    assert values["ExecStart"] == returned["ExecStart"]
    assert values["ExecCondition"] == ""
    assert values["EnvironmentFiles"] == ""
    assert set(values) == set(operator.HOST_UNIT_PROPERTIES)


def test_activation_requires_root(operator, monkeypatch):
    monkeypatch.setattr(operator.os, "geteuid", lambda: 1000)
    monkeypatch.setattr(operator.sys, "argv", [str(SCRIPT), "activate"])
    with pytest.raises(ValueError, match="root operator"):
        operator.main()


def test_steps_are_available_without_root_or_runtime_commands(operator, monkeypatch, capsys):
    monkeypatch.setattr(operator.sys, "argv", [str(SCRIPT), "steps"])
    assert operator.main() == 0
    output = capsys.readouterr().out
    assert "measured forward migration" in output
    assert "exact 076 release" in output
    assert "schema-077 profile" in output
    assert "all writers fenced" in output
    assert "Database restore is NOT implemented" in output


def test_evidence_keeps_review_policy_when_measured_receipt_is_validated(
    operator, tmp_path, monkeypatch
):
    now = datetime.now(timezone.utc)
    created_at = (now - timedelta(seconds=30)).isoformat().replace("+00:00", "Z")
    plan = {
        "version": 3,
        "recovery_mode": "forward_only_no_database_restore",
        "pre_change_sha": operator.PRE,
        "pre_schema": "058_explicit_fulfillment",
        "post_schema_fallback_sha": "f" * 40,
        "recovery_point": {
            "id": "RP-20261101-063126",
            "database_checksum": "d" * 64,
            "media_manifest_checksum": "e" * 64,
        },
    }
    metadata = {
        "schemaVersion": 2,
        "status": "verified",
        "evidenceScope": "release_checkpoint",
        "applicationReleaseSha": operator.PRE,
        "createdAt": created_at,
        "database": {
            "archiveAvailable": True,
            "migrationHead": "058_explicit_fulfillment",
            "checksum": "d" * 64,
            "completedAt": created_at,
        },
        "media": {
            "manifestChecksum": "e" * 64,
            "completedAt": created_at,
        },
        "verification": {
            "backupCompletedAt": created_at,
            "mediaReferencesCompletedAt": created_at,
            "mediaReferencesStatus": "success",
            "manifestSha256": "e" * 64,
            "mediaReferencesManifestSha256": "e" * 64,
        },
    }
    app = tmp_path / "app"
    app.mkdir()
    (app / ".deployed-commit").write_text(operator.PRE + "\n")
    operator.ROOT = tmp_path
    operator.APP = app
    operator.TOOL = tmp_path / "recovery_release_plan.py"
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)

    class FakePolicy:
        MAX_BYTES = 4096

        @staticmethod
        def prepare_validation(_plan):
            return {
                "plan_sha256": "a" * 64,
                "required_checks": ["writer_fence"],
                "review_action": "RECOVERY_CONTROLLED_RELEASE_058_TO_069",
            }

        @staticmethod
        def validate_evidence(_plan, _receipt, _outputs):
            return {
                "plan_sha256": "a" * 64,
                "receipt_sha256": "b" * 64,
                "evidence_status": "validated_isolated_outputs",
            }

        @staticmethod
        def plan_profile(_version):
            return {"post_schema_fallback_sha": "f" * 40}

    class Loader:
        @staticmethod
        def exec_module(module):
            module.__dict__.update(FakePolicy.__dict__)

    spec = types.SimpleNamespace(loader=Loader())
    monkeypatch.setattr(operator.importlib.util, "spec_from_file_location", lambda *_: spec)
    monkeypatch.setattr(
        operator.importlib.util, "module_from_spec", lambda _spec: types.ModuleType("fake")
    )

    def load_json(path, _validator):
        if path.name == "plan.json":
            return plan
        if path.name == "receipt.json":
            return {"synthetic": True}
        return metadata

    monkeypatch.setattr(operator, "load_json", load_json)
    output = tmp_path / "input" / "writer_fence.json"
    output.parent.mkdir()
    output.write_text("{}")
    output.chmod(0o600)

    _, result = operator.evidence()

    assert result["review_action"] == "RECOVERY_CONTROLLED_RELEASE_058_TO_069"
    assert result["receipt_sha256"] == "b" * 64


def test_protected_rejects_symlink_before_read(operator, tmp_path):
    target = tmp_path / "receipt.json"
    target.write_text("{}")
    link = tmp_path / "link.json"
    link.symlink_to(target)
    with pytest.raises(ValueError, match="symlink forbidden"):
        operator.protected(link)


def test_protected_rejects_writable_path(operator, tmp_path, monkeypatch):
    path = tmp_path / "receipt.json"
    path.write_text("{}")
    path.chmod(0o666)
    original = Path.lstat

    def root_stat(self):
        info = original(self)
        return types.SimpleNamespace(st_mode=info.st_mode, st_uid=0)

    monkeypatch.setattr(Path, "lstat", root_stat)
    with pytest.raises(ValueError, match="protected mode"):
        operator.protected(path)


def test_pending_activation_marker_is_bound_to_the_exact_reviewed_candidate(
    operator, tmp_path, monkeypatch
):
    operator.ROOT = tmp_path
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(operator, "sync_directory", lambda path: None)
    plan = {
        "approved_candidate_sha": "a" * 40,
        "pre_change_sha": "b" * 40,
        "target_schema": "069_staff_low_stock_alerts",
    }
    result = {"plan_sha256": "c" * 64}

    operator.create_pending_activation_marker(plan, result)
    marker = json.loads(operator.PENDING_MARKER.read_text(encoding="utf-8"))
    assert marker == {
        "status": "activation_in_progress",
        "plan_sha256": "c" * 64,
        "candidate_sha": "a" * 40,
        "pre_change_sha": "b" * 40,
        "target_schema": "069_staff_low_stock_alerts",
        "started_at": marker["started_at"],
    }
    assert operator.PENDING_MARKER.stat().st_mode & 0o777 == 0o600

    with pytest.raises(ValueError, match="earlier controlled activation"):
        operator.create_pending_activation_marker(plan, result)
    with pytest.raises(ValueError, match="marker identity mismatch"):
        operator.clear_pending_activation_marker(plan, {"plan_sha256": "d" * 64})

    operator.clear_pending_activation_marker(plan, result)
    assert not operator.PENDING_MARKER.exists()


def test_runtime_compose_keeps_bind_mounts_anchored_to_the_live_app_directory(
    operator, tmp_path, monkeypatch
):
    operator.APP = tmp_path / "live-app"
    source = tmp_path / "recovery-stage" / "candidate"
    override = tmp_path / "candidate-runtime.json"
    calls = []
    monkeypatch.setattr(operator, "run", lambda *args: calls.append(args) or "")

    operator.compose(source, override, "config", "--format", "json")

    assert calls[0][:4] == (
        "docker",
        "compose",
        "--project-directory",
        str(operator.APP),
    )
    assert str(source / ".release.env") in calls[0]


def test_candidate_source_sync_precedes_restore_and_identity_commit_is_last():
    source = SCRIPT.read_text(encoding="utf-8").split("<<'PY'\n", 1)[1].rsplit("\nPY", 1)[0]
    activation = source.split("def activate_steps(", 1)[1].split("\ndef restore_observability(", 1)[
        0
    ]

    health = activation.index("wait_public_release(candidate, domain)")
    observability = activation.index("restore_observability(stage, source, override)")
    host_jobs = activation.index("restore_host_jobs()")
    source_sync = activation.index("run('rsync', '-a', '--delete'")
    deployed_identity = activation.index("os.replace(identity_temp, APP / '.deployed-commit')")
    clear_marker = activation.index("clear_pending_activation_marker(plan, result)")

    assert health < source_sync < observability < host_jobs < deployed_identity < clear_marker
    assert "--exclude=.deployed-commit" in activation
    assert "pending marker continues to block automatic CD" in activation
    assert "previous identity still makes a later automatic CD reject migration 069" in activation
    # Production Cloudflare Tunnel terminates TLS and forwards HTTPS over the
    # local HTTP origin. The release probes must reproduce that header or
    # Nginx correctly redirects them instead of returning the health response.
    helper = source.split("def wait_public_release(", 1)[1].split("\ndef start_compatible(", 1)[0]
    assert helper.count("'X-Forwarded-Proto: https'") == 2


def test_schema_068_runner_provenance_binds_candidate_and_installed_tools(
    operator, tmp_path, monkeypatch
):
    candidate = tmp_path / "candidate"
    runner = tmp_path / "input" / "runner"
    installed = tmp_path / "installed"
    operator.ROOT = tmp_path
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(operator, "OPERATOR", installed / "recovery-controlled-release.sh")
    monkeypatch.setattr(operator, "TOOL", installed / "recovery_release_plan.py")
    monkeypatch.setattr(operator, "COLLECTOR", installed / "recovery_writer_fence.py")

    contents = {
        "recovery-controlled-release.sh": b"operator-v2",
        "recovery-forward-probe-058-to-068.py": b"probe-v2",
        "recovery-forward-runtime-058-to-068.py": b"runtime-v2",
        "recovery_release_plan.py": b"plan-v2",
        "recovery_writer_fence.py": b"fence-v2",
    }
    code_hashes = {}
    for name, content in contents.items():
        candidate_path = candidate / "scripts" / name
        candidate_path.parent.mkdir(parents=True, exist_ok=True)
        candidate_path.write_bytes(content)
        runner_path = runner / name
        runner_path.parent.mkdir(parents=True, exist_ok=True)
        runner_path.write_bytes(content)
        code_hashes[name] = operator.hashlib.sha256(content).hexdigest()
        if name in {
            "recovery-controlled-release.sh",
            "recovery_release_plan.py",
            "recovery_writer_fence.py",
        }:
            installed_path = installed / name
            installed_path.parent.mkdir(parents=True, exist_ok=True)
            installed_path.write_bytes(content)

    operator.verify_v2_runner_provenance(code_hashes, candidate)

    (runner / "recovery-forward-probe-058-to-068.py").write_bytes(b"stale probe")
    with pytest.raises(ValueError, match="reviewed runner code is not from the exact candidate"):
        operator.verify_v2_runner_provenance(code_hashes, candidate)


@pytest.mark.parametrize("version", [3, 4, 5])
def test_runner_provenance_binds_the_exact_transitive_toolchain(
    operator, tmp_path, monkeypatch, version
):
    candidate = tmp_path / "candidate"
    runner = tmp_path / "input" / "runner"
    installed = tmp_path / "installed"
    operator.ROOT = tmp_path
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(operator, "OPERATOR", installed / "recovery-controlled-release.sh")
    monkeypatch.setattr(operator, "TOOL", installed / "recovery_release_plan.py")
    monkeypatch.setattr(operator, "COLLECTOR", installed / "recovery_writer_fence.py")

    names = (
        "recovery-controlled-release.sh",
        "recovery_release_plan.py",
        "recovery_writer_fence.py",
    )
    if version in (3, 4):
        names += (
            "recovery-forward-probe-058-to-069.py",
            "recovery-forward-runtime-058-to-069.py",
        )
    if version == 4:
        names += (
            "recovery-forward-probe-058-to-074.py",
            "recovery-forward-runtime-058-to-074.py",
            "recovery_preservation_070_to_073.py",
            "check_migration_safety.py",
        )
    if version == 5:
        names += (
            "recovery-forward-probe-076-to-077.py",
            "recovery-forward-runtime-076-to-077.py",
        )
    code_hashes = {}
    for name in names:
        content = ("schema-069-" + name).encode()
        for root in (candidate / "scripts", runner):
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        code_hashes[name] = operator.hashlib.sha256(content).hexdigest()
        if name in {
            "recovery-controlled-release.sh",
            "recovery_release_plan.py",
            "recovery_writer_fence.py",
        }:
            path = installed / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)

    operator.verify_runner_provenance(version, code_hashes, candidate)
    for name in names:
        incomplete = {key: value for key, value in code_hashes.items() if key != name}
        with pytest.raises(ValueError, match="exact rehearsal and operator code set"):
            operator.verify_runner_provenance(version, incomplete, candidate)
    if version == 4:
        helper = runner / "recovery_preservation_070_to_073.py"
        original = helper.read_bytes()
        helper.write_bytes(b"changed")
        with pytest.raises(ValueError, match="not from the exact candidate"):
            operator.verify_runner_provenance(version, code_hashes, candidate)
        helper.write_bytes(original)
    if version == 5:
        helper = runner / "recovery-forward-runtime-076-to-077.py"
        original = helper.read_bytes()
        helper.write_bytes(b"changed")
        with pytest.raises(ValueError, match="not from the exact candidate"):
            operator.verify_runner_provenance(version, code_hashes, candidate)
        helper.write_bytes(original)
    code_hashes["unreviewed-helper.py"] = "0" * 64
    with pytest.raises(ValueError, match="exact rehearsal and operator code set"):
        operator.verify_runner_provenance(version, code_hashes, candidate)


@pytest.mark.parametrize(
    ("changed_path", "accepted"),
    [
        ("scripts/recovery_release_plan.py", True),
        ("scripts/create-release-recovery-point.sh", True),
        ("buyers-frontend/src/components/dashboard/buyer/BuyerOrders.tsx", True),
        ("buyers-frontend/src/test/BuyerRemediation.test.tsx", True),
        ("backend/tests/test_release_checkpoint.py", True),
        ("buyers-frontend/src/App.tsx", False),
        ("backend/app/platform/auth/access.py", False),
        ("backend/app/platform/auth/permissions.py", False),
    ],
)
def test_schema_069_fallback_boundary_is_narrowly_allowlisted(
    operator, tmp_path, monkeypatch, changed_path, accepted
):
    from scripts.recovery_release_plan import plan_profile

    operator.ROOT = tmp_path
    (tmp_path / "source.git").mkdir()
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    profile = plan_profile(3)

    def command(*args):
        if "merge-base" in args:
            return profile["post_schema_fallback_sha"]
        if "diff" in args:
            return changed_path
        pytest.fail(f"unexpected git operation: {args}")

    monkeypatch.setattr(operator, "run", command)
    plan = {
        "approved_candidate_sha": "a" * 40,
        "post_schema_fallback_sha": profile["post_schema_fallback_sha"],
        "target_schema": profile["target_schema"],
    }
    result = {"compatible_source_diff_allowlist": list(profile["compatible_source_diff_allowlist"])}
    if accepted:
        operator.assert_post_schema_fallback_boundary(plan, result)
    else:
        with pytest.raises(ValueError, match="candidate changes application runtime"):
            operator.assert_post_schema_fallback_boundary(plan, result)


@pytest.mark.parametrize("failure", ["non_ancestor", "unapproved_path"])
def test_schema_068_fallback_boundary_rejects_unreviewed_source(
    operator, tmp_path, monkeypatch, failure
):
    from scripts.recovery_release_plan import plan_profile

    operator.ROOT = tmp_path
    repository = tmp_path / "source.git"
    repository.mkdir()
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    profile = plan_profile(2)
    fallback = profile["post_schema_fallback_sha"]
    candidate = "a" * 40
    changed = "scripts/recovery_release_plan.py"
    if failure == "unapproved_path":
        changed = "backend/app/platform/auth/access.py"

    def command(*args):
        if "merge-base" in args:
            return "b" * 40 if failure == "non_ancestor" else fallback
        if "diff" in args:
            return changed
        pytest.fail(f"unexpected git operation: {args}")

    monkeypatch.setattr(operator, "run", command)
    result = {"compatible_source_diff_allowlist": list(profile["compatible_source_diff_allowlist"])}
    plan = {
        "approved_candidate_sha": candidate,
        "post_schema_fallback_sha": fallback,
        "target_schema": profile["target_schema"],
    }

    with pytest.raises(ValueError):
        operator.assert_post_schema_fallback_boundary(plan, result)


@pytest.mark.parametrize("version", [2, 4])
@pytest.mark.parametrize("missing_service", [None, "worker-media"])
def test_schema_068_bootstrap_build_binds_exact_compose_image_set(
    operator, tmp_path, monkeypatch, missing_service, version
):
    from scripts.recovery_release_plan import plan_profile

    profile = plan_profile(version)
    operator.ROOT = tmp_path
    operator.APP = tmp_path / "app"
    operator.APP.mkdir()
    (operator.APP / ".env").write_text("synthetic=true\n")
    repository = tmp_path / "source.git"
    repository.mkdir()
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(
        operator,
        "archive",
        lambda sha, destination: (
            (destination / sha).mkdir() or destination / sha,
            "a" * 64,
        ),
    )
    pre_images = {
        name: "sha256:" + str(index) * 64
        for index, name in enumerate(profile["image_sets"]["pre_change"], start=1)
    }
    commands = []
    build_commands = []

    def run(*args):
        commands.append(args)
        if args[0] == "git" and "merge-base" in args:
            return profile["post_schema_fallback_sha"]
        if args[0] == "git" and "diff" in args:
            return "scripts/recovery_release_plan.py"
        if args[:3] == ("docker", "image", "inspect"):
            image_ref = args[-1]
            if image_ref in pre_images.values():
                return image_ref
            return "sha256:" + operator.hashlib.sha256(image_ref.encode()).hexdigest()
        if "config" in args:
            services = list(profile["image_sets"]["candidate"])
            if missing_service is not None:
                services.remove(missing_service)
            return json.dumps({"services": {name: {"build": {}} for name in services}})
        if args[-1] == "build":
            build_commands.append(args)
            return ""
        return ""

    monkeypatch.setattr(operator, "run", run)
    plan = {
        "version": version,
        "pre_change_sha": operator.PRE,
        "approved_candidate_sha": "c" * 40,
        "target_schema": profile["target_schema"],
        "post_schema_fallback_sha": profile["post_schema_fallback_sha"],
        "source_images": {"pre_change": pre_images},
        "_profile": profile,
    }
    result = {
        "plan_version": version,
        "image_sets": {role: list(services) for role, services in profile["image_sets"].items()},
        "compatible_source_diff_allowlist": list(profile["compatible_source_diff_allowlist"]),
    }

    if missing_service is None:
        operator.prepare(plan, result, bootstrap=True)
        manifest = json.loads(
            (tmp_path / ("build-" + plan["approved_candidate_sha"]) / "build.json").read_text()
        )
        assert set(manifest["sources"]["candidate"]["images"]) == set(
            profile["image_sets"]["candidate"]
        )
        assert set(manifest["sources"]["post_schema_fallback"]["images"]) == set(
            profile["image_sets"]["post_schema_fallback"]
        )
        assert len(build_commands) == 2
    else:
        with pytest.raises(ValueError, match="buildable service image set"):
            operator.prepare(plan, result, bootstrap=True)
        assert build_commands == []


def test_profile5_bootstrap_reuses_only_verified_prior_pre_change_images(
    operator, tmp_path, monkeypatch
):
    from scripts.recovery_release_plan import plan_profile

    profile = plan_profile(5)
    prior_candidate = "a" * 40
    candidate = "c" * 40
    source_archive = b"synthetic exact b887 source archive"
    archive_sha = hashlib.sha256(source_archive).hexdigest()
    prior_images = {
        service: "sha256:" + str(index) * 64
        for index, service in enumerate(profile["image_sets"]["pre_change"], start=1)
    }
    build = tmp_path / ("build-" + prior_candidate)
    pre_change = build / "pre_change"
    pre_change.mkdir(parents=True)
    (pre_change / (profile["pre_change_sha"] + ".tar")).write_bytes(source_archive)
    (build / "build.json").write_text(
        json.dumps(
            {
                "profile_version": 5,
                "candidate_sha": prior_candidate,
                "post_schema_fallback_sha": prior_candidate,
                "sources": {
                    "pre_change": {
                        "sha": profile["pre_change_sha"],
                        "archive_sha256": archive_sha,
                        "images": prior_images,
                    }
                },
            }
        )
    )
    operator.ROOT = tmp_path
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    (tmp_path / "activation-pending.json").write_text(
        json.dumps(
            {
                "status": "activation_in_progress",
                "candidate_sha": prior_candidate,
                "pre_change_sha": profile["pre_change_sha"],
                "target_schema": profile["target_schema"],
            }
        )
    )
    (tmp_path / "source.git").mkdir()
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    missing_observed_image = "sha256:" + "0" * 64
    observed = {
        "app": missing_observed_image,
        "auth-service": missing_observed_image,
        "nginx": missing_observed_image,
    }
    commands = []

    def run(*args):
        commands.append(args)
        if args[0] == "git":
            assert "merge-base" in args
            return ""
        assert args[:3] == ("docker", "image", "inspect")
        image = args[-1]
        if image == missing_observed_image:
            raise subprocess.CalledProcessError(1, args, stderr="Error: No such image")
        return image

    monkeypatch.setattr(operator, "run", run)
    selected, reused_from = operator.verified_prior_pre_change_images(
        5, profile, candidate, observed, archive_sha
    )

    assert selected == prior_images
    assert reused_from == prior_candidate
    assert any("merge-base" in command for command in commands)
    assert sum(command[-1] in prior_images.values() for command in commands) == len(prior_images)


@pytest.mark.parametrize("failure", ["profile", "archive", "ancestry", "missing_image"])
def test_profile5_bootstrap_rejects_unverified_prior_pre_change_images(
    operator, tmp_path, monkeypatch, failure
):
    from scripts.recovery_release_plan import plan_profile

    profile = plan_profile(5)
    prior_candidate = "a" * 40
    candidate = "c" * 40
    source_archive = b"synthetic exact b887 source archive"
    archive_sha = hashlib.sha256(source_archive).hexdigest()
    prior_images = {
        service: "sha256:" + str(index) * 64
        for index, service in enumerate(profile["image_sets"]["pre_change"], start=1)
    }
    build = tmp_path / ("build-" + prior_candidate)
    pre_change = build / "pre_change"
    pre_change.mkdir(parents=True)
    archive_path = pre_change / (profile["pre_change_sha"] + ".tar")
    archive_path.write_bytes(source_archive + (b"changed" if failure == "archive" else b""))
    (build / "build.json").write_text(
        json.dumps(
            {
                "profile_version": 4 if failure == "profile" else 5,
                "candidate_sha": prior_candidate,
                "post_schema_fallback_sha": prior_candidate,
                "sources": {
                    "pre_change": {
                        "sha": profile["pre_change_sha"],
                        "archive_sha256": archive_sha,
                        "images": prior_images,
                    }
                },
            }
        )
    )
    operator.ROOT = tmp_path
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    (tmp_path / "activation-pending.json").write_text(
        json.dumps(
            {
                "status": "activation_in_progress",
                "candidate_sha": prior_candidate,
                "pre_change_sha": profile["pre_change_sha"],
                "target_schema": profile["target_schema"],
            }
        )
    )
    (tmp_path / "source.git").mkdir()
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    missing_observed_image = "sha256:" + "0" * 64
    observed = {service: missing_observed_image for service in profile["image_sets"]["pre_change"]}

    def run(*args):
        if args[0] == "git":
            if failure == "ancestry":
                raise subprocess.CalledProcessError(1, args, stderr="not an ancestor")
            return ""
        image = args[-1]
        if image == missing_observed_image:
            raise subprocess.CalledProcessError(1, args, stderr="Error: No such image")
        if failure == "missing_image" and image == next(iter(prior_images.values())):
            raise subprocess.CalledProcessError(1, args, stderr="Error: No such image")
        return image

    monkeypatch.setattr(operator, "run", run)
    expected_message = {
        "profile": "prior root build does not match",
        "archive": "source archive differs",
    }
    if failure in {"ancestry", "missing_image"}:
        with pytest.raises(subprocess.CalledProcessError):
            operator.verified_prior_pre_change_images(5, profile, candidate, observed, archive_sha)
    else:
        with pytest.raises(ValueError, match=expected_message[failure]):
            operator.verified_prior_pre_change_images(5, profile, candidate, observed, archive_sha)


def test_recovery_command_diagnostic_is_actionable_and_redacted(operator, monkeypatch):
    details = (
        "permission denied; TOKEN=secret-token; Authorization: Bearer secret-bearer; "
        "postgresql://user:secret-password@db.example/recovery; connection refused"
    )
    monkeypatch.setattr(
        operator.subprocess,
        "run",
        lambda *args, **kwargs: subprocess.CompletedProcess(args[0], 23, "", details),
    )

    with pytest.raises(subprocess.CalledProcessError) as failure:
        operator.run_under_test("docker", "compose", "--env-file", "/opt/ckc/.env", "build")

    message = str(failure.value)
    assert "operation=docker compose build" in message
    assert "exit_code=23" in message
    assert "connection refused" in message
    assert "secret-token" not in message
    assert "secret-bearer" not in message
    assert "secret-password" not in message
    assert "/opt/ckc/.env" not in message


@pytest.mark.parametrize("kind", ["symlink", "traversal", "device"])
def test_archive_rejects_unsafe_members(operator, monkeypatch, tmp_path, kind):
    operator.ROOT = tmp_path
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    sha = operator.POST

    def command(*args):
        if "rev-parse" in args:
            return sha
        output = next(arg.removeprefix("--output=") for arg in args if arg.startswith("--output="))
        with tarfile.open(output, "w") as stream:
            member = tarfile.TarInfo("../escape" if kind == "traversal" else "unsafe")
            if kind == "symlink":
                member.type = tarfile.SYMTYPE
                member.linkname = "/opt/ckc/.env"
            elif kind == "device":
                member.type = tarfile.CHRTYPE
            stream.addfile(member, io.BytesIO())
        return ""

    monkeypatch.setattr(operator, "run", command)
    with pytest.raises(ValueError, match="unsafe source"):
        operator.archive(sha, tmp_path)
    assert not (tmp_path.parent / "escape").exists()


def test_build_failure_never_writes_success_receipt(operator, monkeypatch, tmp_path):
    operator.ROOT = tmp_path
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)

    def archive(sha, work):
        source = work / sha
        source.mkdir()
        return source, "a" * 64

    monkeypatch.setattr(operator, "archive", archive)
    expected = "sha256:" + "b" * 64
    calls = []

    def command(*args):
        calls.append(args)
        if args[:3] == ("docker", "image", "inspect"):
            return expected
        if args[-3:] == ("config", "--format", "json"):
            return json.dumps({"services": {"app": {"build": "."}, "nginx": {"build": "."}}})
        if args[-1] == "build":
            raise subprocess.CalledProcessError(1, args)
        return ""

    monkeypatch.setattr(operator, "run", command)
    plan = {
        "version": 1,
        "pre_change_sha": operator.PRE,
        "pre_schema": "058_explicit_fulfillment",
        "target_schema": "060_sales_reporting_targets",
        "post_schema_fallback_sha": operator.POST,
        "approved_candidate_sha": operator.POST,
        "source_images": {"pre_change": {"app": expected}, "candidate": {"app": expected}},
    }
    with pytest.raises(subprocess.CalledProcessError):
        operator.prepare(
            plan,
            {"plan_version": 1, "compatible_source_diff_allowlist": []},
            bootstrap=True,
        )
    assert not list(tmp_path.rglob("prepared.json"))
    assert not any("up" in call or "stop" in call or "restart" in call for call in calls)
    override = next(tmp_path.rglob("images.json"))
    assert "alphatrade-nginx:production" not in override.read_text()


def test_shell_entrypoint_help_and_syntax():
    subprocess.run(["bash", "-n", str(SCRIPT)], check=True)
    result = subprocess.run(["bash", str(SCRIPT), "--help"], capture_output=True, text=True)
    assert result.returncode == 0
    assert "prepare" in result.stdout


def test_no_activation_bypass_argument():
    result = subprocess.run(
        ["bash", str(SCRIPT), "activate", "--force"], capture_output=True, text=True
    )
    assert result.returncode != 0
    assert "unrecognized arguments" in result.stderr


@pytest.mark.parametrize("require_receipt", [False, True])
def test_wrapper_uses_parent_validator_without_fabricating_outputs(
    operator, monkeypatch, tmp_path, require_receipt
):
    operator.ROOT = tmp_path
    operator.APP = tmp_path / "app"
    operator.APP.mkdir()
    (operator.APP / ".deployed-commit").write_text(operator.PRE)
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    artifact = tmp_path / "input/writer_fence.json"
    artifact.parent.mkdir()
    artifact.write_bytes(b'{"captured":"runner output"}')
    artifact.chmod(0o600)
    plan = {
        "version": 1,
        "recovery_mode": "forward_only_no_database_restore",
        "pre_change_sha": operator.PRE,
        "approved_candidate_sha": operator.POST,
        "post_schema_fallback_sha": operator.POST,
        "pre_schema": "058_explicit_fulfillment",
        "recovery_point": {
            "id": "RP-20261029-110000",
            "database_checksum": "a" * 64,
            "media_manifest_checksum": "b" * 64,
        },
    }
    completed_at = operator.datetime.now(operator.timezone.utc).isoformat()
    metadata = {
        "schemaVersion": 2,
        "status": "verified",
        "evidenceScope": "release_checkpoint",
        "createdAt": completed_at,
        "applicationReleaseSha": operator.PRE,
        "database": {
            "completedAt": completed_at,
            "migrationHead": plan["pre_schema"],
            "checksum": "a" * 64,
            "archiveAvailable": True,
        },
        "media": {"completedAt": completed_at, "manifestChecksum": "b" * 64},
        "verification": {
            "backupCompletedAt": completed_at,
            "mediaReferencesCompletedAt": completed_at,
            "mediaReferencesStatus": "success",
            "manifestSha256": "b" * 64,
            "mediaReferencesManifestSha256": "b" * 64,
        },
    }
    calls = []

    def validate(p, receipt, artifacts):
        assert p is plan
        assert receipt == {"actual": "receipt"}
        assert artifacts == {"writer_fence": artifact.read_bytes()}
        calls.append("receipt")
        return {"evidence_status": "validated_isolated_outputs"}

    validator = types.SimpleNamespace(
        MAX_BYTES=262144,
        CHECKS={"writer_fence"},
        plan_profile=lambda version: {"post_schema_fallback_sha": operator.POST},
        prepare_validation=lambda p: {
            "status": "plan_only",
            "plan_version": 1,
            "required_checks": ["writer_fence"],
        },
        validate_evidence=validate,
    )
    spec = types.SimpleNamespace(loader=types.SimpleNamespace(exec_module=lambda module: None))
    monkeypatch.setattr(operator.importlib.util, "spec_from_file_location", lambda *args: spec)
    monkeypatch.setattr(operator.importlib.util, "module_from_spec", lambda spec: validator)

    def load(path, module):
        if path.name == "plan.json":
            return plan
        if path.name == "receipt.json":
            return {"actual": "receipt"}
        return metadata

    monkeypatch.setattr(operator, "load_json", load)
    _, result = operator.evidence(require_receipt=require_receipt)
    assert calls == (["receipt"] if require_receipt else [])
    assert result == (
        {
            "status": "plan_only",
            "plan_version": 1,
            "required_checks": ["writer_fence"],
            "evidence_status": "validated_isolated_outputs",
        }
        if require_receipt
        else {
            "status": "plan_only",
            "plan_version": 1,
            "required_checks": ["writer_fence"],
        }
    )


def test_root_evidence_accepts_only_target_schema_for_explicit_post_schema_resume(
    operator, monkeypatch, tmp_path
):
    operator.ROOT = tmp_path
    operator.APP = tmp_path / "app"
    operator.APP.mkdir()
    (operator.APP / ".deployed-commit").write_text(operator.PRE)
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(operator, "fresh_recovery_point", lambda _metadata, now=None: None)
    plan = {
        "version": 5,
        "resume_post_schema": True,
        "recovery_mode": "forward_only_no_database_restore",
        "pre_change_sha": operator.PRE,
        "approved_candidate_sha": operator.POST,
        "post_schema_fallback_sha": operator.POST,
        "pre_schema": "076_coordinated_pwa_updates",
        "target_schema": "077_facebook_publication_history",
        "recovery_point": {
            "id": "RP-20261211-120000",
            "database_checksum": "a" * 64,
            "media_manifest_checksum": "b" * 64,
        },
    }
    metadata = {
        "schemaVersion": 2,
        "status": "verified",
        "evidenceScope": "release_checkpoint",
        "applicationReleaseSha": operator.PRE,
        "database": {
            "migrationHead": plan["target_schema"],
            "checksum": "a" * 64,
        },
        "media": {"manifestChecksum": "b" * 64},
    }
    validator = types.SimpleNamespace(
        MAX_BYTES=262144,
        plan_profile=lambda _version: {
            "pre_change_sha": operator.PRE,
            "post_schema_fallback_sha": operator.POST,
        },
        prepare_validation=lambda _plan: {"plan_sha256": "c" * 64},
    )
    spec = types.SimpleNamespace(loader=types.SimpleNamespace(exec_module=lambda _module: None))
    monkeypatch.setattr(operator.importlib.util, "spec_from_file_location", lambda *_args: spec)
    monkeypatch.setattr(operator.importlib.util, "module_from_spec", lambda _spec: validator)
    monkeypatch.setattr(
        operator,
        "load_json",
        lambda path, _module: plan if path.name == "plan.json" else metadata,
    )

    assert operator.evidence(require_receipt=False)[0] is plan

    metadata["database"]["migrationHead"] = plan["pre_schema"]
    with pytest.raises(ValueError, match="Recovery Point metadata identity mismatch"):
        operator.evidence(require_receipt=False)


@pytest.mark.parametrize("age_seconds", [0, 1799, 1800, 1801, -1])
def test_live_recovery_point_freshness_requires_recent_components(operator, age_seconds):
    now = operator.datetime(2026, 10, 29, 12, 0, tzinfo=operator.timezone.utc)
    from datetime import timedelta

    completed_at = (now - timedelta(seconds=age_seconds)).isoformat()
    metadata = {
        "schemaVersion": 2,
        "evidenceScope": "release_checkpoint",
        "createdAt": completed_at,
        "database": {"archiveAvailable": True, "completedAt": completed_at},
        "media": {"completedAt": completed_at, "manifestChecksum": "c" * 64},
        "verification": {
            "backupCompletedAt": completed_at,
            "mediaReferencesCompletedAt": completed_at,
            "mediaReferencesStatus": "success",
            "manifestSha256": "c" * 64,
            "mediaReferencesManifestSha256": "c" * 64,
        },
    }
    if 0 <= age_seconds <= 1800:
        operator.fresh_recovery_point(metadata, now=now)
    else:
        with pytest.raises(ValueError):
            operator.fresh_recovery_point(metadata, now=now)


@pytest.mark.parametrize(
    ("section", "field", "max_age"),
    [
        ("database", "completedAt", 5400),
        ("media", "completedAt", 1800),
        ("verification", "backupCompletedAt", 90000),
        ("verification", "mediaReferencesCompletedAt", 90000),
    ],
)
def test_recovery_point_rejects_each_stale_component_report(operator, section, field, max_age):
    from datetime import timedelta

    now = operator.datetime(2026, 10, 29, 12, 0, tzinfo=operator.timezone.utc)
    metadata = {
        "schemaVersion": 2,
        "evidenceScope": "release_checkpoint",
        "createdAt": now.isoformat(),
        "database": {"archiveAvailable": True, "completedAt": now.isoformat()},
        "media": {"completedAt": now.isoformat(), "manifestChecksum": "c" * 64},
        "verification": {
            "backupCompletedAt": now.isoformat(),
            "mediaReferencesCompletedAt": now.isoformat(),
            "mediaReferencesStatus": "success",
            "manifestSha256": "c" * 64,
            "mediaReferencesManifestSha256": "c" * 64,
        },
    }
    metadata[section][field] = (now - timedelta(seconds=max_age + 1)).isoformat()

    with pytest.raises(ValueError, match="stale or future-dated"):
        operator.fresh_recovery_point(metadata, now=now)


@pytest.mark.parametrize("created", [None, "", "invalid", "2026-10-29T12:00:00"])
def test_missing_malformed_or_timezone_naive_rp_timestamp_blocks(operator, created):
    with pytest.raises(ValueError):
        operator.fresh_recovery_point(
            {"createdAt": created, "database": {"archiveAvailable": True}}
        )


@pytest.mark.parametrize("available", [False, None, 1, "true"])
def test_rp_archive_requires_actual_metadata_boolean_true(operator, available):
    with pytest.raises(ValueError, match="archive is unavailable"):
        operator.fresh_recovery_point(
            {
                "schemaVersion": 2,
                "evidenceScope": "release_checkpoint",
                "database": {"archiveAvailable": available},
            }
        )


def containers(operator):
    return [
        {
            "Id": service,
            "Image": "sha256:" + "1" * 64,
            "Config": {
                "Labels": {
                    "com.docker.compose.project": operator.PROJECT,
                    "com.docker.compose.service": service,
                }
            },
            "NetworkSettings": {
                "Networks": {"test-net": {"IPAddress": "172.20.0." + str(index + 2)}}
            },
            "HostConfig": {"PortBindings": {}},
            "Mounts": [],
        }
        for index, service in enumerate(
            (
                "db",
                "nginx",
                "app",
                "auth-service",
                "worker",
                "worker-media",
                "worker-maintenance",
                "health-monitor",
                "seed",
                "seed-auth",
                "grafana",
                "vector",
                "rustfs",
            )
        )
    ]


@pytest.mark.parametrize("published", [False, True])
@pytest.mark.parametrize("operation_kind", ["schema_migration", "inventory_opening"])
def test_fence_stops_all_scoped_writers_before_db_restart(
    operator, monkeypatch, tmp_path, published, operation_kind
):
    operator.ROOT = tmp_path
    rows = containers(operator)
    if published:
        rows[0]["HostConfig"]["PortBindings"] = {
            "5432/tcp": [{"HostIp": "127.0.0.1", "HostPort": "15432"}]
        }
    events = []
    monkeypatch.setattr(operator, "inventory", lambda: rows)
    monkeypatch.setattr(
        operator, "fence_host_jobs", lambda source: events.append("host-jobs") or []
    )
    monkeypatch.setattr(operator, "start_maintenance", lambda: events.append("503-start"))
    monkeypatch.setattr(operator, "verify_503", lambda: events.append("503-check"))
    monkeypatch.setattr(operator, "drain_owned_clients", lambda db, rows: events.append("drain"))
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(
        operator, "inventory_capture_database_network", lambda _db: {"name": "test-net"}
    )
    listener = ["*"]

    def sql(db, statement):
        if "pg_file_settings" in statement:
            return "[]"
        if statement == "SHOW listen_addresses":
            return listener[0]
        if statement.startswith("ALTER SYSTEM SET listen_addresses"):
            listener[0] = "localhost"
            return ""
        if statement.startswith("SELECT source"):
            return "configuration file"
        if statement.startswith("SELECT COALESCE(sourcefile"):
            return "/data/postgresql.conf"
        return "058_explicit_fulfillment"

    monkeypatch.setattr(operator, "sql", sql)

    def collect(allow_owned_clients=False):
        events.append("structural" if allow_owned_clients else "zero-clients")
        return {"status": "fenced"}

    monkeypatch.setattr(operator, "collect_fence", collect)

    def command(*args):
        events.append(args)
        if args[:3] == ("docker", "network", "inspect"):
            return json.dumps({row["Id"]: {} for row in rows})
        if args[:3] == ("docker", "ps", "-q"):
            return "db"
        if args[:2] == ("docker", "inspect"):
            return json.dumps(rows)
        return ""

    monkeypatch.setattr(operator, "run", command)
    plan = {
        "pre_schema": "058_explicit_fulfillment",
        "approved_candidate_sha": "a" * 40,
        "pre_change_sha": "b" * 40,
        "target_schema": "069_staff_low_stock_alerts",
    }
    result = {"plan_sha256": "c" * 64}
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    monkeypatch.setattr(operator, "sync_directory", lambda path: None)
    assert operator.fence(plan, tmp_path, result, operation_kind=operation_kind) == "db"
    marker = json.loads(operator.PENDING_MARKER.read_text())
    assert marker.get("operation_kind", "schema_migration") == operation_kind
    restart = events.index(("docker", "restart", "db"))
    database_restart_fence = ("docker", "update", "--restart=no", "db")
    assert (database_restart_fence in events) is (operation_kind == "inventory_opening")
    if operation_kind == "inventory_opening":
        assert events.index(database_restart_fence) < events.index("host-jobs") < restart
        assert json.loads((tmp_path / "runtime-state.json").read_text())["db_network"] == {
            "name": "test-net"
        }
    for row in rows[1:]:
        assert events.index(("docker", "stop", "--time", "30", row["Id"])) < restart
    assert (
        events.index("structural") < events.index("drain") < events.index("zero-clients") < restart
    )
    assert not any("l4l" in event for event in events if isinstance(event, tuple))


@pytest.mark.parametrize("service", ["migrate", "auth-migrate"])
@pytest.mark.parametrize("failure", [False, True])
@pytest.mark.parametrize("explicit_checkpoint", [False, True])
def test_migrations_use_exact_image_db_namespace_and_private_loopback_env(
    operator, monkeypatch, tmp_path, service, failure, explicit_checkpoint
):
    source = tmp_path / "source"
    source.mkdir()
    key = "DATABASE_URL" if service == "migrate" else "AUTH_DATABASE_URL"
    image = "sha256:" + "1" * 64
    revision = "059_staff_access_policy" if explicit_checkpoint and service == "migrate" else None
    rendered = {
        "services": {
            service: {
                "environment": {
                    key: "postgresql://alphatrade:fixture-secret@db:5432/alphatrade",
                    "OTHER": "retained",
                },
                "command": ["alembic", "-c", "/code/alembic.ini", "upgrade", "head"]
                if service == "migrate"
                else None,
            }
        }
    }
    monkeypatch.setattr(operator, "sql", lambda *args: "localhost")
    monkeypatch.setattr(operator, "collect_fence", lambda: {})
    monkeypatch.setattr(operator, "compose", lambda *args: json.dumps(rendered))
    observed = []

    def run(*args):
        observed.append(args)
        assert args[:3] == ("docker", "run", "--rm")
        assert args[args.index("--network") + 1] == "container:db-id"
        path = Path(args[args.index("--env-file") + 1])
        assert path.stat().st_mode & 0o777 == 0o600
        assert (
            key + "=postgresql://alphatrade:fixture-secret@127.0.0.1:5432/alphatrade"
            in path.read_text()
        )
        assert image in args
        if service == "migrate":
            assert args[-5:] == (
                "alembic",
                "-c",
                "/code/alembic.ini",
                "upgrade",
                revision or "head",
            )
        assert not any("fixture-secret" in arg for arg in args)
        if failure:
            raise subprocess.CalledProcessError(1, args)
        return ""

    monkeypatch.setattr(operator, "run", run)
    prepared = {"sources": {"candidate": {"images": {service: image}}}}
    if failure:
        with pytest.raises(subprocess.CalledProcessError):
            operator.isolated_migration(
                source, tmp_path / "override", prepared, "db-id", service, revision=revision
            )
    else:
        operator.isolated_migration(
            source, tmp_path / "override", prepared, "db-id", service, revision=revision
        )
    assert len(observed) == 1
    assert not (tmp_path / (service + "-loopback.env")).exists()


@pytest.mark.parametrize(
    "command",
    [
        ["alembic", "upgrade", "head"],
        ["alembic", "-c", "/code/alembic.ini", "upgrade", "069_staff_low_stock_alerts"],
    ],
)
def test_migration_rejects_an_unchecked_alembic_command_before_container_run(
    operator, monkeypatch, tmp_path, command
):
    source = tmp_path / "source"
    source.mkdir()
    rendered = {"services": {"migrate": {"environment": {}, "command": command}}}
    monkeypatch.setattr(operator, "sql", lambda *args: "localhost")
    monkeypatch.setattr(operator, "collect_fence", lambda: {})
    monkeypatch.setattr(operator, "compose", lambda *args: json.dumps(rendered))
    with pytest.raises(ValueError, match="migration command differs"):
        operator.isolated_migration(source, tmp_path / "override", {}, "db-id", "migrate")
    assert not (tmp_path / "migrate-loopback.env").exists()


@pytest.mark.parametrize("name", ["PATH", "PYTHONPATH", "PYTHONHOME", "PYTHONUSERBASE"])
def test_migration_rejects_interpreter_environment_overrides(operator, monkeypatch, tmp_path, name):
    source = tmp_path / "source"
    source.mkdir()
    rendered = {
        "services": {
            "migrate": {
                "environment": {name: "unreviewed"},
                "command": ["alembic", "-c", "/code/alembic.ini", "upgrade", "head"],
            }
        }
    }
    monkeypatch.setattr(operator, "sql", lambda *args: "localhost")
    monkeypatch.setattr(operator, "collect_fence", lambda: {})
    monkeypatch.setattr(operator, "compose", lambda *args: json.dumps(rendered))
    with pytest.raises(ValueError, match="migration environment can change"):
        operator.isolated_migration(source, tmp_path / "override", {}, "db-id", "migrate")
    assert not (tmp_path / "migrate-loopback.env").exists()


@pytest.mark.parametrize("auto_override", [None, "*", "127.0.0.1"])
def test_prior_listener_and_override_semantics_are_restored(operator, monkeypatch, auto_override):
    effective = auto_override or "*"
    sourcefile = (
        "/data/postgresql.auto.conf" if auto_override is not None else "/data/postgresql.conf"
    )
    monkeypatch.setattr(
        operator,
        "runtime_state",
        lambda: {
            "listener": {
                "effective": effective,
                "auto_override": auto_override,
                "source": "configuration file",
                "sourcefile": sourcefile,
            }
        },
    )
    events = []
    monkeypatch.setattr(operator, "collect_fence", lambda: events.append("zero-clients"))

    def sql(db, query):
        events.append(query)
        if query.startswith("SELECT source"):
            return "configuration file"
        if query.startswith("SELECT COALESCE(sourcefile"):
            return sourcefile

    monkeypatch.setattr(operator, "sql", sql)
    monkeypatch.setattr(
        operator, "restart_database", lambda db: events.append("restart") or effective
    )
    monkeypatch.setattr(
        operator, "verify_mirror_disabled", lambda: events.append("mirror-disabled")
    )
    operator.restore_listener("db")
    expected = (
        "ALTER SYSTEM RESET listen_addresses"
        if auto_override is None
        else "ALTER SYSTEM SET listen_addresses TO '" + auto_override + "'"
    )
    assert events == [
        "zero-clients",
        expected,
        "restart",
        "SELECT source FROM pg_settings WHERE name='listen_addresses'",
        "SELECT COALESCE(sourcefile,'') FROM pg_settings WHERE name='listen_addresses'",
        "zero-clients",
        "mirror-disabled",
    ]


def test_command_line_listener_rejects_before_any_fence_mutation(operator, monkeypatch, tmp_path):
    monkeypatch.setattr(operator, "inventory", lambda: containers(operator))
    monkeypatch.setattr(operator, "sql", lambda *args: "command line")
    with pytest.raises(ValueError, match="command-line listener override"):
        operator.fence(
            {"approved_candidate_sha": "a" * 40},
            tmp_path,
            {"plan_sha256": "c" * 64},
        )
    assert not list(tmp_path.iterdir())


def test_host_resume_only_unmasks_ours_and_never_replays_oneshots(operator, monkeypatch):
    units = {
        "alphatrade-media-backup.timer": {
            "active": "active",
            "type": "timer",
            "unit_file_state": "enabled",
        },
        "alphatrade-media-backup.service": {
            "active": "activating",
            "type": "oneshot",
            "unit_file_state": "static",
        },
        "alphatrade-recovery-controller.service": {
            "active": "inactive",
            "type": "simple",
            "unit_file_state": "enabled",
        },
        "alphatrade-backup-health.timer": {
            "active": "inactive",
            "type": "timer",
            "unit_file_state": "masked",
        },
        "alphatrade-neon-mirror.timer": {
            "active": "active",
            "type": "timer",
            "unit_file_state": "enabled",
        },
    }
    monkeypatch.setattr(
        operator,
        "runtime_state",
        lambda: {
            "host_units": units,
            "introduced_masks": list(units.keys() - {"alphatrade-backup-health.timer"}),
        },
    )
    commands = []
    monkeypatch.setattr(operator, "run", lambda *args: commands.append(args) or "")
    monkeypatch.setattr(
        operator,
        "unmask_host_unit",
        lambda name: commands.append(("systemctl", "unmask", "--runtime", name)),
    )
    operator.restore_host_jobs()
    assert ("systemctl", "start", "alphatrade-media-backup.timer") in commands
    assert [command for command in commands if command[1] == "start"] == [
        ("systemctl", "start", "alphatrade-media-backup.timer")
    ]
    assert not any(
        "alphatrade-neon-mirror.timer" in command or "alphatrade-backup-health.timer" in command
        for command in commands
    )


def test_refence_stops_db_if_foreign_client_prevents_safe_listener_restart(operator, monkeypatch):
    monkeypatch.setattr(operator, "runtime_state", lambda: {"db": "db-id"})
    commands = []
    monkeypatch.setattr(operator, "run", lambda *args: commands.append(args) or "true")

    def foreign():
        raise ValueError("foreign client")

    monkeypatch.setattr(operator, "collect_fence", foreign)
    with pytest.raises(ValueError, match="foreign client"):
        operator.refence_listener()
    assert commands[-1] == ("docker", "stop", "--time", "30", "db-id")
    assert not any("restart" in command for command in commands)


def test_mirror_timer_pauses_then_cycle_finishes_without_forced_service_stop(operator, monkeypatch):
    names = ["alphatrade-neon-mirror.timer", "alphatrade-neon-mirror.service"]
    state = {
        "host_units": {
            names[0]: {"active": "active", "type": "timer", "unit_file_state": "enabled"},
            names[1]: {"active": "activating", "type": "oneshot", "unit_file_state": "static"},
        }
    }
    commands = []
    mirror_polls = []
    monkeypatch.setattr(operator, "runtime_state", lambda: state)
    monkeypatch.setattr(operator, "save_runtime_state", lambda value: None)
    monkeypatch.setattr(
        operator, "mask_host_unit", lambda name: commands.append(("mask-helper", name))
    )
    monkeypatch.setattr(Path, "rglob", lambda *args: iter(()))
    monkeypatch.setattr(operator.time, "sleep", lambda value: commands.append(("wait",)))
    monkeypatch.setattr(operator, "hold_mirror_lock", lambda: commands.append(("mirror-lock",)))
    monkeypatch.setattr(
        operator, "verify_mirror_disabled", lambda: commands.append(("subscription-disabled",))
    )

    def command(*args):
        commands.append(args)
        if args[1] == "list-unit-files":
            return "\n".join(name + " enabled" for name in names)
        if args[1] == "show":
            if args[2] == names[1]:
                mirror_polls.append(1)
                return "activating" if len(mirror_polls) == 1 else "inactive"
            return "inactive"
        return ""

    monkeypatch.setattr(operator, "run", command)
    operator.fence_host_jobs(None)
    assert ("systemctl", "stop", names[0]) in commands
    assert ("systemctl", "stop", names[1]) not in commands
    assert not any("--now" in command for command in commands)
    assert commands.index(("systemctl", "stop", names[0])) < commands.index(("wait",))
    assert commands[-2:] == [("mirror-lock",), ("subscription-disabled",)]


def test_observability_resumes_only_previously_running_services_and_restart_policies(
    operator, monkeypatch, tmp_path
):
    prior = [
        {
            "id": service,
            "service": service,
            "running": running,
            "restart_policy": {"Name": "unless-stopped"},
        }
        for service, running in [
            ("grafana", True),
            ("health-monitor", True),
            ("vector", False),
            ("app", True),
        ]
    ]
    current = [
        {
            "Id": row["id"] if row["service"] != "app" else "new-app",
            "Config": {"Labels": {"com.docker.compose.service": row["service"]}},
            "State": {"Running": row["running"]},
        }
        for row in prior
    ]
    monkeypatch.setattr(operator, "runtime_state", lambda: {"containers": prior})
    monkeypatch.setattr(operator, "inventory", lambda: current)
    calls = []
    monkeypatch.setattr(operator, "compose", lambda *args: calls.append(args))
    monkeypatch.setattr(operator, "run", lambda *args: calls.append(args))
    operator.restore_observability(tmp_path, tmp_path, tmp_path / "override")
    assert calls[0][-2:] == ("grafana", "health-monitor")
    assert "vector" not in calls[0]
    assert ("docker", "update", "--restart=unless-stopped", "new-app") in calls


@pytest.mark.parametrize("case", ["finished", "active", "queued", "timer-linked", "unknown"])
def test_only_exact_finished_historical_transients_are_ignored(operator, monkeypatch, case):
    name = (
        "alphatrade-unknown.timer"
        if case == "unknown"
        else "alphatrade-hotfix-backup-20261019.service"
    )
    values = {
        "Transient": "yes",
        "ActiveState": "active" if case == "active" else "failed",
        "Job": "42" if case == "queued" else "0",
        "TriggeredBy": "unexpected.timer" if case == "timer-linked" else "",
        "Triggers": "",
    }
    commands = []
    monkeypatch.setattr(operator, "runtime_state", lambda: {"host_units": {}})
    monkeypatch.setattr(operator, "hold_mirror_lock", lambda: None)
    monkeypatch.setattr(operator, "verify_mirror_disabled", lambda: None)
    monkeypatch.setattr(Path, "rglob", lambda *args: iter(()))

    def command(*args):
        commands.append(args)
        if args[1] == "list-unit-files":
            return ""
        if args[1] == "list-units":
            return name + " loaded failed failed historical"
        if args[1] == "show":
            return values[
                next(arg.split("=", 1)[1] for arg in args if arg.startswith("--property="))
            ]
        pytest.fail("historical unit must never be mutated")

    monkeypatch.setattr(operator, "run", command)
    if case == "finished":
        assert operator.fence_host_jobs(None) == {}
    else:
        with pytest.raises(ValueError, match="unreviewed or active"):
            operator.fence_host_jobs(None)
    assert not any(command[1] in {"stop", "mask", "start"} for command in commands)


@pytest.mark.parametrize(
    "case",
    ["finished", "quiet", "recheck", "active", "queued", "triggered", "persistent", "badname"],
)
def test_only_finished_transient_release_checkpoints_are_ignored(operator, monkeypatch, case):
    suffix = {"quiet": "-quiet", "recheck": "-recheck", "badname": "-unknown"}.get(case, "")
    name = "alphatrade-release-checkpoint-9bc1ea59" + suffix + ".service"
    values = {
        "Transient": "no" if case == "persistent" else "yes",
        "ActiveState": "active" if case == "active" else "failed",
        "Job": "7" if case == "queued" else "0",
        "TriggeredBy": "unexpected.timer" if case == "triggered" else "",
        "Triggers": "",
    }
    commands = []
    monkeypatch.setattr(operator.Path, "exists", lambda _path: False)

    def command(*args):
        commands.append(args)
        if args[1] == "list-unit-files":
            return ""
        if args[1] == "list-units":
            return name + " loaded failed failed checkpoint"
        if args[1] == "show":
            return values[
                next(arg.split("=", 1)[1] for arg in args if arg.startswith("--property="))
            ]
        pytest.fail("checkpoint must never be mutated")

    monkeypatch.setattr(operator, "run", command)
    if case in {"finished", "quiet", "recheck"}:
        assert operator.observe_host_jobs() == []
    else:
        with pytest.raises(ValueError, match="unreviewed or active"):
            operator.observe_host_jobs()
    assert not any(command[1] in {"stop", "mask", "start", "reset-failed"} for command in commands)


@pytest.mark.parametrize("reference", ["/opt/ckc/scripts/refresh.py", "DATABASE_URL"])
def test_nonprefixed_host_units_referencing_application_state_block_release(
    operator, monkeypatch, reference
):
    unit = "catalog-maintenance.service"
    commands = []
    monkeypatch.setattr(operator, "runtime_state", lambda: {"host_units": {}})
    monkeypatch.setattr(operator, "save_runtime_state", lambda _state: None)
    monkeypatch.setattr(operator, "hold_mirror_lock", lambda: None)
    monkeypatch.setattr(operator, "verify_mirror_disabled", lambda: None)
    monkeypatch.setattr(operator.Path, "exists", lambda _path: False)

    def command(*args):
        commands.append(args)
        if args[1] == "list-unit-files":
            return unit + " enabled"
        if args[1] == "list-units":
            return unit + " loaded active running catalog maintenance"
        if args[1] == "show" and args[2] == unit:
            return systemd_properties(operator, ExecStart=reference)
        pytest.fail("unexpected host-unit inspection command")

    monkeypatch.setattr(operator, "run", command)

    with pytest.raises(ValueError, match="unreviewed host unit may access AlphaTrade state"):
        operator.fence_host_jobs(None)

    assert not any(args[1] in {"stop", "mask", "start"} for args in commands)


def test_unrelated_nonprefixed_host_unit_is_inspected_without_being_stopped(operator, monkeypatch):
    unit = "ssh.service"
    commands = []
    monkeypatch.setattr(operator, "runtime_state", lambda: {"host_units": {}})
    monkeypatch.setattr(operator, "save_runtime_state", lambda _state: None)
    monkeypatch.setattr(operator, "hold_mirror_lock", lambda: None)
    monkeypatch.setattr(operator, "verify_mirror_disabled", lambda: None)
    monkeypatch.setattr(operator.Path, "exists", lambda _path: False)

    def command(*args):
        commands.append(args)
        if args[1] == "list-unit-files":
            return unit + " enabled"
        if args[1] == "list-units":
            return unit + " loaded active running OpenSSH server"
        if args[1] == "show" and args[2] == unit:
            return systemd_properties(operator, ExecStart="/usr/sbin/sshd -D")
        pytest.fail("unexpected host-unit inspection command")

    monkeypatch.setattr(operator, "run", command)

    assert operator.fence_host_jobs(None) == {}
    assert any(args[:3] == ("systemctl", "show", unit) for args in commands)
    assert not any(args[1] in {"stop", "mask", "start"} for args in commands)


def test_uninstantiated_systemd_template_is_skipped_but_its_instance_is_inspected(
    operator, monkeypatch
):
    template = "autovt@.service"
    instance = "autovt@tty1.service"
    commands = []
    monkeypatch.setattr(operator, "runtime_state", lambda: {"host_units": {}})
    monkeypatch.setattr(operator, "hold_mirror_lock", lambda: None)
    monkeypatch.setattr(operator, "verify_mirror_disabled", lambda: None)
    monkeypatch.setattr(Path, "rglob", lambda *args: iter(()))

    def command(*args):
        commands.append(args)
        if args[1] == "list-unit-files":
            return f"{template} static\n{instance} static"
        if args[1] == "list-units":
            return f"{instance} loaded active running Getty"
        if args[1] == "show" and args[2] == instance:
            return systemd_properties(
                operator,
                FragmentPath="/lib/systemd/system/autovt@.service",
                ExecStart="/sbin/agetty",
            )
        pytest.fail("uninstantiated templates must not be queried or mutated")

    monkeypatch.setattr(operator, "run", command)

    assert operator.fence_host_jobs(None) == {}
    assert any(args[:3] == ("systemctl", "show", instance) for args in commands)
    assert not any(len(args) > 2 and args[2] == template for args in commands)
    assert not any(args[1] in {"stop", "mask", "start"} for args in commands)


def install_test_docker_boot_guard(operator, tmp_path, monkeypatch):
    directory = tmp_path / "etc/ckc-neon-mirror"
    dropin_directory = tmp_path / "etc/systemd/system/docker.service.d"
    fragment_directory = tmp_path / "usr/lib/systemd/system"
    directory.mkdir(parents=True)
    dropin_directory.mkdir(parents=True)
    fragment_directory.mkdir(parents=True)
    operator.DOCKER_BOOT_GUARD_DROPIN = dropin_directory / "90-alphatrade-neon-publisher.conf"
    operator.DOCKER_BOOT_GUARD_FRAGMENT = fragment_directory / "docker.service"
    operator.DOCKER_BOOT_GUARD_RUNTIME = directory / "publisher-runtime.py"
    operator.DOCKER_BOOT_GUARD_DIGEST = directory / "publisher-runtime.sha256"
    operator.DOCKER_BOOT_GUARD_CONFIG = directory / "publisher.json"
    payload = b"reviewed firewall-only pre-daemon helper"
    digest = __import__("hashlib").sha256(payload).hexdigest()
    operator.DOCKER_BOOT_GUARD_SHA256 = digest
    operator.DOCKER_BOOT_GUARD_RUNTIME.write_bytes(payload)
    operator.DOCKER_BOOT_GUARD_DIGEST.write_text(digest + "\n")
    operator.DOCKER_BOOT_GUARD_CONFIG.write_text("{}\n")
    operator.DOCKER_BOOT_GUARD_DROPIN.write_bytes(operator.expected_docker_boot_guard_dropin())
    for path in (
        operator.DOCKER_BOOT_GUARD_RUNTIME,
        operator.DOCKER_BOOT_GUARD_DIGEST,
        operator.DOCKER_BOOT_GUARD_CONFIG,
        operator.DOCKER_BOOT_GUARD_DROPIN,
    ):
        path.chmod(0o600)
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    argv = [
        "/usr/bin/python3",
        str(operator.DOCKER_BOOT_GUARD_RUNTIME),
        "--restore-firewall",
        "--config",
        str(operator.DOCKER_BOOT_GUARD_CONFIG),
    ]
    properties = {
        "FragmentPath": str(operator.DOCKER_BOOT_GUARD_FRAGMENT),
        "DropInPaths": str(operator.DOCKER_BOOT_GUARD_DROPIN),
        "ExecStart": "{ path=/usr/bin/dockerd ; argv[]="
        + " ".join(operator.DOCKER_BOOT_GUARD_EXECSTART)
        + " ; ignore_errors=no ; status=0/0 }",
        "ExecStartPre": "{ path="
        + argv[0]
        + " ; argv[]="
        + " ".join(argv)
        + " ; ignore_errors=no ; status=0/0 }",
    }
    return properties


def test_docker_service_accepts_only_the_verified_firewall_boot_guard(
    operator, monkeypatch, tmp_path
):
    properties = install_test_docker_boot_guard(operator, tmp_path, monkeypatch)
    unit = "docker.service"
    commands = []
    monkeypatch.setattr(operator, "runtime_state", lambda: {"host_units": {}})
    monkeypatch.setattr(operator, "hold_mirror_lock", lambda: None)
    monkeypatch.setattr(operator, "verify_mirror_disabled", lambda: None)
    monkeypatch.setattr(Path, "rglob", lambda *args: iter(()))

    def command(*args):
        commands.append(args)
        if args[1] == "list-unit-files":
            return unit + " static"
        if args[1] == "list-units":
            return unit + " loaded active running Docker"
        if args[1] == "show" and args[2] == unit:
            return systemd_properties(operator, **properties)
        pytest.fail("unexpected host-unit operation")

    monkeypatch.setattr(operator, "run", command)

    assert operator.fence_host_jobs(None) == {}
    assert not any(args[1] in {"stop", "mask", "start"} for args in commands)

    for key, value in (
        ("ExecStartPre", properties["ExecStartPre"] + " ; argv[]=/bin/sh -c /opt/ckc/write"),
        ("ExecStart", properties["ExecStart"].replace("/usr/bin/dockerd", "/tmp/dockerd", 1)),
        ("FragmentPath", str(tmp_path / "docker.service")),
        ("DropInPaths", properties["DropInPaths"] + " /etc/systemd/system/other.conf"),
    ):
        unsafe = dict(properties)
        unsafe[key] = value
        monkeypatch.setattr(
            operator,
            "run",
            lambda *args, unsafe=unsafe: (
                "docker.service static"
                if args[1] == "list-unit-files"
                else "docker.service loaded active running Docker"
                if args[1] == "list-units"
                else systemd_properties(operator, **unsafe)
            ),
        )
        with pytest.raises(ValueError, match="unreviewed Docker host unit"):
            operator.fence_host_jobs(None)

    operator.DOCKER_BOOT_GUARD_DIGEST.write_text("0" * 64 + "\n")
    monkeypatch.setattr(
        operator,
        "run",
        lambda *args: (
            "docker.service static"
            if args[1] == "list-unit-files"
            else "docker.service loaded active running Docker"
            if args[1] == "list-units"
            else systemd_properties(operator, **properties)
        ),
    )
    with pytest.raises(ValueError, match="unreviewed Docker host unit"):
        operator.fence_host_jobs(None)


def test_refence_host_jobs_rechecks_snapshot_without_host_unit_inventory(
    operator, monkeypatch, tmp_path
):
    state_path = tmp_path / "prepared/runtime-state.json"
    state_path.parent.mkdir()
    state_path.write_text(json.dumps({"db": "db-id", "containers": [], "listener": {}}))
    operator.STATE_FILE = state_path
    calls = []
    monkeypatch.setattr(operator, "fence_host_jobs", lambda source: calls.append(source))

    operator.refence_host_jobs()

    assert calls == [state_path.parent]


def make_resume_fixture(operator, tmp_path, monkeypatch, failure=None, *, post_schema=False):
    container_drift = isinstance(failure, str) and failure.startswith("container_drift")
    root = tmp_path / "recovery"
    root.mkdir()
    operator.ROOT = root
    operator.PENDING_MARKER = root / "activation-pending.json"
    operator.APP = tmp_path / "app"
    operator.APP.mkdir()
    (operator.APP / ".deployed-commit").write_text(operator.PRE + "\n")
    operator.STATE_FILE = None
    old_plan_sha = "a" * 64
    old_candidate = "b" * 40
    new_plan_sha = "c" * 64
    new_candidate = "d" * 40
    old_stage = root / ("prepared-" + old_plan_sha)
    old_stage.mkdir(mode=0o700)
    new_stage = root / ("prepared-" + new_plan_sha)
    new_stage.mkdir(mode=0o700)
    (root / "source.git").mkdir(mode=0o700)
    target_schema = (
        "077_facebook_publication_history" if post_schema else "069_staff_low_stock_alerts"
    )
    pre_schema = "076_coordinated_pwa_updates" if post_schema else "058_explicit_fulfillment"
    old_prepared = {
        "plan_sha256": old_plan_sha,
        "target_schema": target_schema,
        "sources": {"candidate": {"sha": old_candidate}},
    }
    (old_stage / "prepared.json").write_text(json.dumps(old_prepared))
    app_was_running = failure != "running_writer"
    db_restart = {"Name": "always", "MaximumRetryCount": 0}
    app_restart = {"Name": "unless-stopped", "MaximumRetryCount": 0}
    containers = [
        {
            "id": "db-id",
            "service": "db",
            "running": True,
            "restart_policy": db_restart,
        },
        {
            "id": "app-id",
            "service": "app",
            "running": app_was_running,
            "restart_policy": app_restart,
        },
    ]
    if failure == "container_drift_nonwriter":
        containers.append(
            {
                "id": "grafana-old-id",
                "service": "grafana",
                "running": True,
                "restart_policy": {"Name": "always", "MaximumRetryCount": 0},
            }
        )
    previous_state = {
        "db": "db-id",
        "listener": {
            "effective": "*",
            "source": "configuration file",
            "sourcefile": "/var/lib/postgresql/data/postgresql.conf",
            "auto_override": None,
            "published_ports": {"5432/tcp": [{"HostIp": "127.0.0.1", "HostPort": "55433"}]},
        },
        "containers": containers,
    }
    (old_stage / "runtime-state.json").write_text(json.dumps(previous_state))
    marker = {
        "status": "activation_in_progress",
        "plan_sha256": old_plan_sha,
        "candidate_sha": old_candidate,
        "pre_change_sha": operator.PRE,
        "target_schema": target_schema,
        "started_at": "2026-11-01T09:30:00Z",
    }
    old_marker_bytes = json.dumps(marker, sort_keys=True).encode()
    operator.PENDING_MARKER.write_bytes(old_marker_bytes)
    plan = {
        "approved_candidate_sha": new_candidate,
        "pre_change_sha": operator.PRE,
        "pre_schema": pre_schema,
        "target_schema": target_schema,
    }
    if post_schema:
        plan.update(version=5, resume_post_schema=True)
    result = {"plan_sha256": new_plan_sha}
    rows = [
        {
            "Id": "db-id",
            "Config": {"Labels": {"com.docker.compose.service": "db"}},
            "State": {"Running": True},
            "HostConfig": {
                "RestartPolicy": db_restart,
                "PortBindings": previous_state["listener"]["published_ports"],
            },
        },
        {
            "Id": ("replacement-app-id" if container_drift else "app-id"),
            "Config": {
                "Labels": {
                    "com.docker.compose.service": (
                        "worker" if failure == "container_drift_service_set" else "app"
                    )
                }
            },
            "State": {
                "Running": failure
                in {
                    "running_writer",
                    "restored",
                    "restart_policy",
                    "container_drift_running",
                }
            },
            "HostConfig": {
                "RestartPolicy": (
                    {"Name": "no", "MaximumRetryCount": 0}
                    if failure == "restart_policy"
                    or ((container_drift or post_schema) and failure != "container_drift_restart")
                    else app_restart
                )
            },
        },
    ]
    if failure == "container_drift_nonwriter":
        rows.append(
            {
                "Id": "replacement-grafana-id",
                "Config": {"Labels": {"com.docker.compose.service": "grafana"}},
                "State": {"Running": False},
                "HostConfig": {"RestartPolicy": {"Name": "no", "MaximumRetryCount": 0}},
            }
        )
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(operator, "inventory", lambda: rows)
    monkeypatch.setattr(
        operator,
        "run",
        lambda *args: old_candidate,
    )

    def sql(_db, statement):
        if statement.startswith("SELECT version_num"):
            if failure == "schema":
                return "057_previous_schema"
            return target_schema if post_schema else "058_explicit_fulfillment"
        if statement == "SHOW listen_addresses":
            if failure == "listener":
                return "0.0.0.0"
            return (
                "*" if failure in {"restored", "running_writer", "restart_policy"} else "localhost"
            )
        pytest.fail("unexpected resume SQL")

    monkeypatch.setattr(operator, "sql", sql)
    observed_listener = {
        key: value for key, value in previous_state["listener"].items() if key != "published_ports"
    }
    if failure == "listener":
        observed_listener["effective"] = "0.0.0.0"
    monkeypatch.setattr(operator, "listener_configuration", lambda _db: observed_listener)
    if failure == "not_503":
        monkeypatch.setattr(
            operator, "verify_503", lambda: (_ for _ in ()).throw(ValueError("not 503"))
        )
    else:
        monkeypatch.setattr(operator, "verify_503", lambda: None)
    monkeypatch.setattr(
        operator,
        "collect_fence",
        lambda: {
            "project": "ckc",
            "faults": [],
            "foreign_database_clients": 0,
            "running_non_database_containers": 0,
        },
    )
    return plan, result, new_stage, previous_state, old_marker_bytes, rows


def test_resume_rebinds_exact_failed_pre_schema_activation_without_losing_snapshot(
    operator, monkeypatch, tmp_path
):
    plan, result, stage, prior_state, old_marker, _rows = make_resume_fixture(
        operator, tmp_path, monkeypatch
    )

    state_path = operator.prepare_activation_resume(plan, result, stage)

    assert state_path == stage / "runtime-state.json"
    assert json.loads(state_path.read_text()) == prior_state
    assert (stage / "superseded-activation-pending.json").read_bytes() == old_marker
    assert json.loads(operator.PENDING_MARKER.read_text()) == {
        "status": "activation_in_progress",
        "plan_sha256": result["plan_sha256"],
        "candidate_sha": plan["approved_candidate_sha"],
        "pre_change_sha": plan["pre_change_sha"],
        "target_schema": plan["target_schema"],
        "started_at": "2026-11-01T09:30:00Z",
        "resumed_at": json.loads(operator.PENDING_MARKER.read_text())["resumed_at"],
        "resumed_from": {
            "plan_sha256": "a" * 64,
            "candidate_sha": "b" * 40,
        },
    }
    assert operator.STATE_FILE == state_path
    assert (
        json.loads((operator.ROOT / ("prepared-" + "a" * 64) / "runtime-state.json").read_text())
        == prior_state
    )


def test_post_schema_resume_rebinds_only_from_existing_077_fence(operator, monkeypatch, tmp_path):
    plan, result, stage, prior_state, old_marker, _rows = make_resume_fixture(
        operator, tmp_path, monkeypatch, post_schema=True
    )

    state_path = operator.prepare_activation_resume(plan, result, stage)

    assert state_path == stage / "runtime-state.json"
    assert json.loads(state_path.read_text()) == prior_state
    assert (stage / "superseded-activation-pending.json").read_bytes() == old_marker
    rebound = json.loads(operator.PENDING_MARKER.read_text())
    assert rebound["candidate_sha"] == plan["approved_candidate_sha"]
    assert rebound["target_schema"] == "077_facebook_publication_history"
    assert rebound["resumed_from"]["candidate_sha"] == "b" * 40


def test_post_schema_resume_rebinds_recreated_stopped_writer_with_fence_evidence(
    operator, monkeypatch, tmp_path
):
    plan, result, stage, prior_state, old_marker, _rows = make_resume_fixture(
        operator,
        tmp_path,
        monkeypatch,
        "container_drift",
        post_schema=True,
    )

    state_path = operator.prepare_activation_resume(plan, result, stage)

    assert json.loads(state_path.read_text()) == prior_state
    assert (stage / "superseded-activation-pending.json").read_bytes() == old_marker
    review = json.loads((stage / "post-schema-container-recreation-review.json").read_text())
    assert review["action"] == "post_schema_fenced_writer_container_recreation_review"
    assert review["recreated_writer_services"] == ["app"]
    assert review["database_container_id"] == "db-id"
    assert review["database_schema"] == "077_facebook_publication_history"
    assert review["maintenance_503_verified"] is True
    assert review["writer_fence_verified"]["foreign_database_clients"] == 0
    assert review["service_inventory"]["app"]["container_id"] == "replacement-app-id"
    assert (
        json.loads(operator.PENDING_MARKER.read_text())["candidate_sha"]
        == plan["approved_candidate_sha"]
    )


def test_post_schema_resume_retry_keeps_original_review_binding(operator, monkeypatch, tmp_path):
    plan, result, stage, _, _, rows = make_resume_fixture(
        operator, tmp_path, monkeypatch, "container_drift", post_schema=True
    )
    operator.prepare_activation_resume(plan, result, stage)
    review_path = stage / "post-schema-container-recreation-review.json"
    reviewed = review_path.read_bytes()
    marker = operator.PENDING_MARKER.read_bytes()

    assert operator.prepare_activation_resume(plan, result, stage) == stage / "runtime-state.json"
    assert review_path.read_bytes() == reviewed
    assert operator.PENDING_MARKER.read_bytes() == marker

    app = next(row for row in rows if row["Id"] == "replacement-app-id")
    app["Id"] = "different-app-id"
    with pytest.raises(ValueError, match="container recreation review changed"):
        operator.prepare_activation_resume(plan, result, stage)


def test_post_schema_resume_retry_rejects_changed_origin(operator, monkeypatch, tmp_path):
    plan, result, stage, _, _, _ = make_resume_fixture(
        operator, tmp_path, monkeypatch, "container_drift", post_schema=True
    )
    operator.prepare_activation_resume(plan, result, stage)
    archive = stage / "superseded-activation-pending.json"
    changed = json.loads(archive.read_text())
    changed["plan_sha256"] = "f" * 64
    archive.write_text(json.dumps(changed))

    with pytest.raises(ValueError, match="superseded activation marker does not match"):
        operator.prepare_activation_resume(plan, result, stage)


@pytest.mark.parametrize(
    "failure",
    [
        "container_drift_running",
        "container_drift_restart",
        "container_drift_nonwriter",
        "container_drift_service_set",
    ],
)
def test_post_schema_resume_rejects_unsafe_container_inventory_drift(
    operator, monkeypatch, tmp_path, failure
):
    plan, result, stage, _prior_state, old_marker, _rows = make_resume_fixture(
        operator, tmp_path, monkeypatch, failure, post_schema=True
    )

    with pytest.raises(ValueError):
        operator.prepare_activation_resume(plan, result, stage)

    assert operator.PENDING_MARKER.read_bytes() == old_marker
    assert not (stage / "runtime-state.json").exists()
    assert not (stage / "superseded-activation-pending.json").exists()
    assert not (stage / "post-schema-container-recreation-review.json").exists()


@pytest.mark.parametrize("failure", ["schema", "listener", "running_writer"])
def test_post_schema_resume_rejects_wrong_schema_or_lost_maintenance_fence(
    operator, monkeypatch, tmp_path, failure
):
    plan, result, stage, _prior_state, old_marker, _rows = make_resume_fixture(
        operator, tmp_path, monkeypatch, failure, post_schema=True
    )

    with pytest.raises(ValueError):
        operator.prepare_activation_resume(plan, result, stage)

    assert operator.PENDING_MARKER.read_bytes() == old_marker
    assert not (stage / "runtime-state.json").exists()
    assert not (stage / "superseded-activation-pending.json").exists()


@pytest.mark.parametrize("failure", ["running_app", "public_listener"])
def test_post_schema_fence_rechecks_maintenance_before_mutating(
    operator, monkeypatch, tmp_path, failure
):
    operator.ROOT = tmp_path
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    rows = [
        {
            "Id": "db-id",
            "Config": {"Labels": {"com.docker.compose.service": "db"}},
            "State": {"Running": True},
            "HostConfig": {"PortBindings": {}},
            "NetworkSettings": {"Networks": {}},
            "Mounts": [],
        },
        {
            "Id": "app-id",
            "Config": {"Labels": {"com.docker.compose.service": "app"}},
            "State": {"Running": failure == "running_app"},
            "HostConfig": {"PortBindings": {}},
            "NetworkSettings": {"Networks": {}},
            "Mounts": [],
        },
    ]
    listener = "*" if failure == "public_listener" else "localhost"
    calls = []
    monkeypatch.setattr(operator, "inventory", lambda: rows)
    monkeypatch.setattr(operator, "listener_configuration", lambda _db: {})
    monkeypatch.setattr(
        operator,
        "sql",
        lambda _db, statement: (
            "077_facebook_publication_history"
            if statement.startswith("SELECT version_num")
            else listener
        ),
    )
    monkeypatch.setattr(operator, "runtime_state", lambda: {})
    monkeypatch.setattr(operator, "run", lambda *args: calls.append(args) or "")
    monkeypatch.setattr(
        operator,
        "verify_503",
        lambda: calls.append(("verify_503",)),
    )
    monkeypatch.setattr(
        operator,
        "collect_fence",
        lambda: calls.append(("collect_fence",)) or {"status": "fenced"},
    )
    plan = {
        "version": 5,
        "resume_post_schema": True,
        "pre_schema": "076_coordinated_pwa_updates",
        "target_schema": "077_facebook_publication_history",
        "approved_candidate_sha": "a" * 40,
        "pre_change_sha": "b" * 40,
    }

    with pytest.raises(ValueError, match="post-schema fence requires"):
        operator.fence(plan, tmp_path, {"plan_sha256": "c" * 64}, resume=True)

    assert calls == []
    assert not operator.PENDING_MARKER.exists()


def test_post_schema_activation_records_target_without_running_main_migration(
    operator, monkeypatch, tmp_path
):
    stage = tmp_path / "prepared"
    stage.mkdir(mode=0o700)
    plan = {
        "version": 5,
        "resume_post_schema": True,
        "approved_candidate_sha": "a" * 40,
        "target_schema": "077_facebook_publication_history",
        "recovery_point": {"id": "RP-20261211-120000"},
    }
    result = {"plan_sha256": "b" * 64}
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(
        operator,
        "sql",
        lambda _db, statement: (
            "077_facebook_publication_history"
            if statement.startswith("SELECT version_num")
            else pytest.fail("unexpected post-schema SQL")
        ),
    )
    monkeypatch.setattr(
        operator,
        "isolated_migration",
        lambda *args, **kwargs: pytest.fail("main migration must not be rerun"),
    )

    record = operator.verify_post_schema_resume(plan, result, "db-id", stage)
    repeated = operator.verify_post_schema_resume(plan, result, "db-id", stage)

    assert repeated == record
    assert record["action"] == "verify_existing_target_schema_without_rerunning_main_migration"
    assert json.loads((stage / "post-schema-resume.json").read_text()) == record


def test_post_schema_activation_stops_if_database_is_not_at_077(operator, monkeypatch, tmp_path):
    stage = tmp_path / "prepared"
    stage.mkdir(mode=0o700)
    plan = {
        "version": 5,
        "resume_post_schema": True,
        "approved_candidate_sha": "a" * 40,
        "target_schema": "077_facebook_publication_history",
        "recovery_point": {"id": "RP-20261211-120000"},
    }
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(
        operator,
        "sql",
        lambda *_args: "076_coordinated_pwa_updates",
    )

    with pytest.raises(ValueError, match="committed target schema"):
        operator.verify_post_schema_resume(plan, {"plan_sha256": "b" * 64}, "db-id", stage)

    assert not (stage / "post-schema-resume.json").exists()


def test_resume_re_fences_exact_restored_pre_schema_release_under_operator_locks(
    operator, monkeypatch, tmp_path
):
    plan, result, stage, prior_state, old_marker, _rows = make_resume_fixture(
        operator, tmp_path, monkeypatch, "restored"
    )
    monkeypatch.setattr(
        operator,
        "verify_503",
        lambda: pytest.fail("restored old release must be fenced by the activation phase"),
    )
    monkeypatch.setattr(
        operator,
        "collect_fence",
        lambda: pytest.fail("live old-release clients are drained by the activation phase"),
    )

    state_path = operator.prepare_activation_resume(plan, result, stage)

    assert state_path == stage / "runtime-state.json"
    assert json.loads(state_path.read_text()) == prior_state
    assert (stage / "superseded-activation-pending.json").read_bytes() == old_marker
    rebound = json.loads(operator.PENDING_MARKER.read_text())
    assert rebound["candidate_sha"] == plan["approved_candidate_sha"]
    assert rebound["resumed_from"]["candidate_sha"] == "b" * 40


@pytest.mark.parametrize("failure", ["schema", "listener", "running_writer", "not_503"])
def test_resume_rejects_changed_or_unfenced_production_state_before_rebinding(
    operator, monkeypatch, tmp_path, failure
):
    plan, result, stage, _prior_state, old_marker, _rows = make_resume_fixture(
        operator, tmp_path, monkeypatch, failure
    )

    with pytest.raises(ValueError):
        operator.prepare_activation_resume(plan, result, stage)

    assert operator.PENDING_MARKER.read_bytes() == old_marker
    assert not (stage / "runtime-state.json").exists()
    assert not (stage / "superseded-activation-pending.json").exists()


def test_resume_rejects_restored_pre_schema_state_with_changed_restart_policy(
    operator, monkeypatch, tmp_path
):
    plan, result, stage, _prior_state, old_marker, _rows = make_resume_fixture(
        operator, tmp_path, monkeypatch, "restart_policy"
    )

    with pytest.raises(ValueError, match="exact restored pre-fence snapshot"):
        operator.prepare_activation_resume(plan, result, stage)

    assert operator.PENDING_MARKER.read_bytes() == old_marker
    assert not (stage / "runtime-state.json").exists()
    assert not (stage / "superseded-activation-pending.json").exists()


@pytest.mark.parametrize("client_kind", ["owned", "walsender", "foreign-ip", "unknown-app"])
def test_only_named_owned_client_can_be_drained(operator, monkeypatch, client_kind):
    rows = containers(operator)
    row = next(row for row in rows if row["Id"] == "app")
    address = row["NetworkSettings"]["Networks"]["test-net"]["IPAddress"]
    client = {
        "pid": 17,
        "usename": "alphatrade",
        "application_name": "alphatrade-api",
        "client_addr": address,
        "backend_type": "client backend",
    }
    if client_kind == "walsender":
        client["backend_type"] = "walsender"
    elif client_kind == "foreign-ip":
        client["client_addr"] = "198.51.100.1"
    elif client_kind == "unknown-app":
        client["application_name"] = "manual-client"
    statements = []

    def sql(db, statement):
        statements.append(statement)
        return "t" if "pg_terminate_backend" in statement else json.dumps([client])

    monkeypatch.setattr(operator, "sql", sql)
    if client_kind == "owned":
        operator.drain_owned_clients("db", rows)
        assert statements[-1] == "SELECT pg_terminate_backend(17)"
    else:
        with pytest.raises(ValueError, match="unowned DB client"):
            operator.drain_owned_clients("db", rows)
        assert len(statements) == 1


@pytest.mark.parametrize("failure", ["rsync", "docker-cp", "SIGINT", "SIGTERM"])
def test_entire_activation_failure_refences_all_writers(operator, monkeypatch, failure):
    events = []

    def activate_steps(*args):
        events.extend(["writers-started", failure])
        if failure.startswith("SIG"):
            operator.interrupted(getattr(operator.signal, failure), None)
        raise subprocess.CalledProcessError(1, failure)

    monkeypatch.setattr(operator, "activate_steps", activate_steps)
    monkeypatch.setattr(operator.signal, "signal", lambda *args: None)
    monkeypatch.setattr(operator, "stop_writers", lambda: events.append("writers-stopped"))
    monkeypatch.setattr(operator, "start_maintenance", lambda: events.append("maintenance"))
    monkeypatch.setattr(operator, "verify_503", lambda: events.append("503"))
    with pytest.raises((subprocess.CalledProcessError, InterruptedError)):
        operator.activate({}, None, {}, "db", {})
    assert events[-3:] == ["writers-stopped", "maintenance", "503"]


def test_refence_does_not_skip_maintenance_if_stop_fails(operator, monkeypatch):
    events = []

    def stop():
        raise subprocess.CalledProcessError(1, "docker stop")

    monkeypatch.setattr(operator, "stop_writers", stop)
    monkeypatch.setattr(operator, "start_maintenance", lambda: events.append("maintenance"))
    monkeypatch.setattr(operator, "verify_503", lambda: events.append("503"))
    assert operator.refence() is False
    assert events == ["maintenance", "503"]


def test_prepare_binds_existing_build_without_rebuilding(operator, monkeypatch, tmp_path):
    operator.ROOT = tmp_path
    candidate = "a" * 40
    image = "sha256:" + "1" * 64
    sources = {}
    built = tmp_path / ("build-" + candidate)
    built.mkdir()
    for role, sha in [
        ("candidate", candidate),
        ("pre_change", operator.PRE),
        ("post_schema_fallback", operator.POST),
    ]:
        (built / role).mkdir()
        sources[role] = {"sha": sha, "images": {"app": image}}
    (built / "build.json").write_text(
        json.dumps(
            {
                "profile_version": 1,
                "candidate_sha": candidate,
                "post_schema_fallback_sha": operator.POST,
                "sources": sources,
            }
        )
    )
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    commands = []

    def command(*args):
        commands.append(args)
        assert args[:3] == ("docker", "image", "inspect")
        return image

    monkeypatch.setattr(operator, "run", command)
    operator.prepare(
        {
            "version": 1,
            "approved_candidate_sha": candidate,
            "pre_change_sha": operator.PRE,
            "post_schema_fallback_sha": operator.POST,
            "source_images": {role: {"app": image} for role in sources},
        },
        {"plan_sha256": "b" * 64, "plan_version": 1},
    )
    assert len(commands) == 3
    assert (tmp_path / ("prepared-" + "b" * 64) / "prepared.json").exists()


@pytest.mark.parametrize(
    "failure",
    ["candidate_startup", "rsync", "cp", "SIGINT", "SIGTERM", "restore_host_jobs"],
)
def test_real_activation_path_refences_on_late_command_or_signal(
    operator, monkeypatch, tmp_path, failure
):
    candidate = "a" * 40
    operator.APP = tmp_path / "app"
    operator.APP.mkdir()
    (operator.APP / ".deployed-commit").write_text(operator.PRE + "\n")
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    pending_marker = json.dumps({"status": "activation_in_progress", "plan_sha256": "c" * 64})
    operator.PENDING_MARKER.write_text(pending_marker)
    stage = tmp_path / "stage"
    source = stage / "candidate" / candidate
    source.mkdir(parents=True)
    images = {"nginx": "sha256:" + "1" * 64, "app": "sha256:" + "2" * 64}
    prepared = {"sources": {"candidate": {"sha": candidate, "images": images}}}
    plan = {
        "approved_candidate_sha": candidate,
        "target_schema": "060_sales_reporting_targets",
        "source_images": {"pre_change": {"nginx": "sha256:" + "3" * 64}},
    }
    result = {"registry_version": 2}
    events = []
    monkeypatch.setattr(operator.signal, "signal", lambda *args: None)
    monkeypatch.setattr(operator, "collect_fence", lambda: {})
    monkeypatch.setattr(operator, "sql", lambda *args: "060_sales_reporting_targets")
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(
        operator,
        "read_protected",
        lambda path: {"services": {"nginx": {"volumes": []}}},
    )

    def compose(*args):
        if "config" in args:
            return json.dumps(
                {"services": {"app": {"environment": {"BASE_DOMAIN": "example.test"}}}}
            )
        return ""

    monkeypatch.setattr(operator, "compose", compose)
    monkeypatch.setattr(operator, "isolated_migration", lambda *args: None)
    monkeypatch.setattr(operator, "verify_candidate_migration_image", lambda *args: None)
    monkeypatch.setattr(operator, "restore_listener", lambda *args: None)
    monkeypatch.setattr(operator, "restore_observability", lambda *args: None)

    def restore_host_jobs():
        if failure == "restore_host_jobs":
            raise subprocess.CalledProcessError(1, ("systemctl", "start", "backup-verify.timer"))

    monkeypatch.setattr(operator, "restore_host_jobs", restore_host_jobs)

    def start(*args):
        if failure == "candidate_startup":
            raise ValueError("candidate readiness failed")
        events.append("writers-started")
        return source, stage / "candidate-runtime.json"

    monkeypatch.setattr(operator, "start_compatible", start)
    monkeypatch.setattr(operator, "stop_writers", lambda: events.append("writers-stopped"))
    monkeypatch.setattr(operator, "start_maintenance", lambda: events.append("maintenance"))
    monkeypatch.setattr(operator, "verify_503", lambda: events.append("503"))

    def command(*args):
        late = (failure in {"rsync", "SIGINT", "SIGTERM"} and args[0] == "rsync") or (
            failure == "cp" and args[:2] == ("docker", "cp")
        )
        if late:
            assert events == ["writers-started"]
            if failure.startswith("SIG"):
                operator.interrupted(getattr(operator.signal, failure), None)
            raise subprocess.CalledProcessError(1, args)
        if args[0] == "curl" and "%{http_code}" in args:
            return "200"
        if args[0] == "curl" and "--fail" in args:
            return json.dumps({"release": candidate})
        return "static-holder" if args[:2] == ("docker", "create") else ""

    monkeypatch.setattr(operator, "run", command)
    with pytest.raises((ValueError, subprocess.CalledProcessError, InterruptedError)):
        operator.activate(plan, stage, prepared, "db", result)
    assert events[-3:] == ["writers-stopped", "maintenance", "503"]
    if failure == "candidate_startup":
        assert "writers-started" not in events
    if failure == "restore_host_jobs":
        assert (operator.APP / ".deployed-commit").read_text() == operator.PRE + "\n"
        assert operator.PENDING_MARKER.read_text() == pending_marker
        assert not (operator.APP / ".deployed-commit.pending").exists()


def test_schema_077_startup_accepts_only_exact_candidate_images(operator, monkeypatch):
    candidate = "a" * 40
    app_image = "sha256:" + "1" * 64
    plan = {
        "version": 5,
        "approved_candidate_sha": candidate,
        "post_schema_fallback_sha": candidate,
        "source_images": {
            "candidate": {"app": app_image},
            "post_schema_fallback": {"app": app_image},
        },
    }
    record = {"sha": candidate, "images": {"app": app_image}}
    prepared = {"sources": {"candidate": record, "post_schema_fallback": record}}
    monkeypatch.setattr(
        operator,
        "sql",
        lambda *args: "077_facebook_publication_history",
    )
    monkeypatch.setattr(
        operator,
        "compose",
        lambda *args: pytest.fail("invalid schema-077 role must be rejected before start"),
    )

    with pytest.raises(ValueError, match="exact reviewed candidate image set"):
        operator.start_compatible(Path("/unused"), "post_schema_fallback", prepared, "db", plan, {})

    bad_prepared = {
        "sources": {
            "candidate": {"sha": candidate, "images": {"app": "sha256:" + "2" * 64}},
            "post_schema_fallback": record,
        }
    }
    with pytest.raises(ValueError, match="exact reviewed candidate image set"):
        operator.start_compatible(Path("/unused"), "candidate", bad_prepared, "db", plan, {})


def test_shared_lock_is_held_during_validation_and_failed_maintenance(
    operator, monkeypatch, tmp_path
):
    operator.ROOT = tmp_path
    operator.LOCK = tmp_path / "shared-deploy.lock"
    monkeypatch.setattr(operator.os, "geteuid", lambda: 0)
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(operator.sys, "argv", [str(SCRIPT), "activate"])
    monkeypatch.setattr(operator.signal, "signal", lambda *args: None)
    observations = []

    def locked(label):
        with operator.LOCK.open("a") as contender:
            with pytest.raises(BlockingIOError):
                operator.fcntl.flock(contender, operator.fcntl.LOCK_EX | operator.fcntl.LOCK_NB)
        observations.append(label)

    def evidence(**kwargs):
        locked("validation")
        return {}, {}

    def failed_fence(*args, **kwargs):
        locked("fence")
        raise ValueError("injected failure")

    def hold():
        locked("failed-maintenance")
        raise RuntimeError("test ends hold")

    monkeypatch.setattr(operator, "evidence", evidence)
    monkeypatch.setattr(operator, "activation_gate", lambda *args: (tmp_path, {}))
    monkeypatch.setattr(operator, "preflight_listener", lambda: None)
    monkeypatch.setattr(operator, "fence", failed_fence)
    monkeypatch.setattr(operator, "refence", lambda: True)
    monkeypatch.setattr(operator, "hold_maintenance", hold)
    with pytest.raises(RuntimeError, match="test ends hold"):
        operator.main()
    assert observations == ["validation", "fence", "failed-maintenance"]


def test_077_host_inventory_failure_stops_before_activation_mutations(
    operator, monkeypatch, tmp_path
):
    operator.ROOT = tmp_path
    operator.LOCK = tmp_path / "shared-deploy.lock"
    operator.PENDING_MARKER = tmp_path / "activation-pending.json"
    monkeypatch.setattr(operator.os, "geteuid", lambda: 0)
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    monkeypatch.setattr(operator.sys, "argv", [str(SCRIPT), "activate"])
    monkeypatch.setattr(operator, "evidence", lambda **kwargs: ({"version": 5}, {}))
    monkeypatch.setattr(operator, "activation_gate", lambda *args: (tmp_path, {}))
    monkeypatch.setattr(operator, "preflight_listener", lambda: None)

    def unreviewed_host_unit():
        raise ValueError("unreviewed or active AlphaTrade host unit")

    monkeypatch.setattr(operator, "observe_host_jobs", unreviewed_host_unit)
    for name in ("fence", "refence", "hold_maintenance"):
        monkeypatch.setattr(operator, name, lambda *args, **kwargs: pytest.fail("fence touched"))

    with pytest.raises(ValueError, match="unreviewed or active AlphaTrade host unit"):
        operator.main()
    assert not operator.PENDING_MARKER.exists()
    with operator.LOCK.open("a") as contender:
        operator.fcntl.flock(contender, operator.fcntl.LOCK_EX | operator.fcntl.LOCK_NB)


@pytest.fixture
def host_mask_fs(operator, monkeypatch, tmp_path):
    """Real atomic filesystem operations; simulated root ownership/systemctl."""
    operator.SYSTEM_UNIT_DIR = tmp_path / "etc/systemd/system"
    operator.RUNTIME_UNIT_DIR = tmp_path / "run/systemd/system"
    operator.SYSTEM_UNIT_DIR.mkdir(parents=True)
    operator.RUNTIME_UNIT_DIR.mkdir(parents=True)
    operator.STATE_FILE = tmp_path / "plan/runtime-state.json"
    operator.STATE_FILE.parent.mkdir(mode=0o700)
    name = "alphatrade-neon-mirror.service"
    original_lstat = Path.lstat

    def root_lstat(path):
        info = list(original_lstat(path))
        info[4] = info[5] = 0
        return operator.os.stat_result(info)

    monkeypatch.setattr(Path, "lstat", root_lstat)

    def protected(path, directory=False):
        operator.require(not path.is_symlink(), "symlink forbidden")
        operator.require(path.is_dir() if directory else path.is_file(), "wrong file type")
        return path

    monkeypatch.setattr(operator, "protected", protected)
    changes = []
    monkeypatch.setattr(operator.os, "fchown", lambda fd, uid, gid: changes.append((uid, gid)))
    operator.save_runtime_state(
        {
            "host_units": {
                name: {"active": "inactive", "unit_file_state": "static", "type": "oneshot"}
            }
        }
    )
    context = {
        "module": operator,
        "name": name,
        "commands": [],
        "owners": changes,
        "force_loaded": False,
        "local": operator.SYSTEM_UNIT_DIR / name,
        "runtime": operator.RUNTIME_UNIT_DIR / name,
    }

    def command(*args):
        context["commands"].append(args)
        local, runtime = context["local"], context["runtime"]
        if args[1] == "mask":
            runtime.symlink_to("/dev/null")
        elif args[1] == "unmask":
            if runtime.is_symlink():
                runtime.unlink()
        elif args[1] == "show":
            effective = local if local.exists() or local.is_symlink() else runtime
            masked = effective.is_symlink() and operator.os.readlink(effective) == "/dev/null"
            if "--property=LoadState" in args:
                return "masked" if masked and not context["force_loaded"] else "loaded"
            if "--property=UnitFileState" in args:
                return "masked" if masked else "static"
        return ""

    monkeypatch.setattr(operator, "run", command)
    return context


def test_local_unit_atomic_mask_backup_and_exact_restore(host_mask_fs, monkeypatch):
    f = host_mask_fs
    m, name, local = f["module"], f["name"], f["local"]
    original = b"[Service]\nType=oneshot\nExecStart=/bin/true\n"
    local.write_bytes(original)
    local.chmod(0o640)
    original_replace = m.os.replace
    replacements = []

    def replace(source, target):
        if target == local:
            state = m.runtime_state()
            record = state["unit_masks"][name]
            assert record["sha256"] == m.hashlib.sha256(original).hexdigest()
            assert m.unit_backup(name, record) == original
            assert name in state["introduced_masks"]
            replacements.append(target)
        original_replace(source, target)

    monkeypatch.setattr(m.os, "replace", replace)
    m.mask_host_unit(name)
    assert local.is_symlink() and m.os.readlink(local) == "/dev/null"
    state = m.runtime_state()
    assert state["unit_masks"][name]["phase"] == "masked"
    assert state["unit_masks"][name]["mode"] == 0o640
    assert state["unit_masks"][name]["uid"] == state["unit_masks"][name]["gid"] == 0
    assert not any(command[1] == "mask" for command in f["commands"])
    backup = m.STATE_FILE.parent / "host-unit-definitions" / (name + ".unit")
    assert backup.stat().st_mode & 0o777 == 0o600
    assert backup.parent.stat().st_mode & 0o777 == 0o700
    m.unmask_host_unit(name)
    assert local.read_bytes() == original and not local.is_symlink()
    assert local.stat().st_mode & 0o777 == 0o640
    assert f["owners"] == [(0, 0)]
    assert len(replacements) == 2
    assert m.runtime_state()["unit_masks"][name]["phase"] == "restored"
    assert ("systemctl", "daemon-reload") in f["commands"]
    assert ("systemctl", "unmask", "--runtime", name) in f["commands"]


def test_vendor_unit_uses_verified_runtime_mask(host_mask_fs):
    f = host_mask_fs
    m, name = f["module"], f["name"]
    m.mask_host_unit(name)
    assert f["runtime"].is_symlink() and not f["local"].exists()
    assert ("systemctl", "mask", "--runtime", name) in f["commands"]
    assert m.runtime_state()["unit_masks"][name]["kind"] == "runtime"
    m.unmask_host_unit(name)
    assert not f["runtime"].is_symlink()
    assert m.runtime_state()["unit_masks"][name]["phase"] == "restored"


def test_refence_reuses_original_backup_after_idempotent_mask_and_restore(host_mask_fs):
    f = host_mask_fs
    m, name = f["module"], f["name"]
    f["local"].write_bytes(b"original unit\n")
    f["local"].chmod(0o644)
    m.mask_host_unit(name)
    backup = m.STATE_FILE.parent / "host-unit-definitions" / (name + ".unit")
    inode = backup.stat().st_ino
    m.mask_host_unit(name)
    m.unmask_host_unit(name)
    m.unmask_host_unit(name)
    m.mask_host_unit(name)
    assert backup.stat().st_ino == inode
    assert backup.read_bytes() == b"original unit\n"
    assert m.runtime_state()["introduced_masks"] == [name]
    assert m.runtime_state()["unit_masks"][name]["phase"] == "masked"


@pytest.mark.parametrize("change", ["foreign-mask", "foreign-regular", "metadata", "backup"])
def test_unmask_rejects_foreign_changes_without_overwriting_them(host_mask_fs, change):
    f = host_mask_fs
    m, name, local = f["module"], f["name"], f["local"]
    local.write_bytes(b"original\n")
    local.chmod(0o644)
    m.mask_host_unit(name)
    if change == "backup":
        backup = m.STATE_FILE.parent / "host-unit-definitions" / (name + ".unit")
        backup.write_bytes(b"corrupted backup\n")
    else:
        local.unlink()
        if change == "foreign-mask":
            local.symlink_to("/foreign/unit")
        else:
            local.write_bytes(b"changed\n" if change == "foreign-regular" else b"original\n")
            local.chmod(0o640 if change == "metadata" else 0o644)
    command_count = len(f["commands"])
    with pytest.raises(ValueError):
        m.unmask_host_unit(name)
    assert len(f["commands"]) == command_count
    if change == "foreign-mask":
        assert m.os.readlink(local) == "/foreign/unit"
    elif change == "foreign-regular":
        assert local.read_bytes() == b"changed\n"


def test_unowned_local_symlink_is_never_replaced(host_mask_fs):
    f = host_mask_fs
    f["local"].symlink_to("/vendor/alias.service")
    with pytest.raises(ValueError, match="symlink forbidden"):
        f["module"].mask_host_unit(f["name"])
    assert f["module"].os.readlink(f["local"]) == "/vendor/alias.service"
    assert not f["commands"]


def test_failed_loadstate_verification_never_claims_fenced(host_mask_fs):
    f = host_mask_fs
    f["local"].write_bytes(b"original\n")
    f["force_loaded"] = True
    with pytest.raises(ValueError, match="did not take effect"):
        f["module"].mask_host_unit(f["name"])
    assert f["module"].runtime_state()["unit_masks"][f["name"]]["phase"] == "prepared"
    f["force_loaded"] = False
    f["module"].mask_host_unit(f["name"])
    assert f["module"].runtime_state()["unit_masks"][f["name"]]["phase"] == "masked"
    f["force_loaded"] = True
    with pytest.raises(ValueError, match="did not take effect"):
        f["module"].mask_host_unit(f["name"])
    assert f["module"].runtime_state()["unit_masks"][f["name"]]["phase"] == "prepared"


def test_preexisting_mask_is_preserved_without_backup_or_unmask(host_mask_fs):
    f = host_mask_fs
    m, name = f["module"], f["name"]
    f["local"].symlink_to("/dev/null")
    state = m.runtime_state()
    state["host_units"][name]["unit_file_state"] = "masked"
    m.save_runtime_state(state)
    m.mask_host_unit(name)
    m.unmask_host_unit(name)
    assert f["local"].is_symlink()
    assert not any(command[1] in {"mask", "unmask", "daemon-reload"} for command in f["commands"])


def test_fence_host_jobs_keeps_helper_metadata_and_original_snapshot(host_mask_fs, monkeypatch):
    f = host_mask_fs
    m, name = f["module"], f["name"]
    f["local"].write_bytes(b"original definition\n")
    prior = m.runtime_state()["host_units"]
    original_command = m.run

    def command(*args):
        if args[1] == "list-unit-files":
            return name + " static"
        if args[1] == "list-units":
            return ""
        if args[1] == "show" and "--property=ActiveState" in args:
            return "inactive"
        return original_command(*args)

    monkeypatch.setattr(m, "run", command)
    monkeypatch.setattr(m, "hold_mirror_lock", lambda: None)
    monkeypatch.setattr(m, "verify_mirror_disabled", lambda: None)
    monkeypatch.setattr(Path, "rglob", lambda *args: iter(()))
    m.fence_host_jobs(None)
    final = m.runtime_state()
    assert final["host_units"] == prior
    assert final["unit_masks"][name]["kind"] == "local"
    assert final["unit_masks"][name]["phase"] == "masked"
    assert final["introduced_masks"] == [name]


@pytest.mark.parametrize(
    "damage",
    [
        None,
        "sha",
        "dirty",
        "missing_check",
        "failed_check",
        "wrong_command",
        "log_changed",
        "future",
        "extra",
    ],
)
def test_direct_release_requires_complete_exact_candidate_verification(
    operator, tmp_path, monkeypatch, damage
):
    from datetime import datetime, timezone

    operator.ROOT = tmp_path
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    directory = tmp_path / "input/verification-logs"
    directory.mkdir(parents=True)
    raw = b"synthetic successful test log\n"
    checksum = hashlib.sha256(raw).hexdigest()
    log = directory / (checksum + ".log")
    log.write_bytes(raw)
    log.chmod(0o600)
    plan = {"approved_candidate_sha": "a" * 40}
    record = {
        "kind": "local_exact_candidate",
        "head_sha": "a" * 40,
        "status": "completed",
        "conclusion": "success",
        "worktree_clean": True,
        "source_archive_sha256": "b" * 64,
        "completed_at": "2026-11-02T12:00:00Z",
        "checks": {
            name: {
                "command": ["corepack", "pnpm", "run", name],
                "exit_code": 0,
                "log_sha256": checksum,
            }
            for name in ("check:phase", "test:ci")
        },
    }
    if damage == "sha":
        record["head_sha"] = "c" * 40
    elif damage == "dirty":
        record["worktree_clean"] = False
    elif damage == "missing_check":
        del record["checks"]["test:ci"]
    elif damage == "failed_check":
        record["checks"]["test:ci"]["exit_code"] = 1
    elif damage == "wrong_command":
        record["checks"]["test:ci"]["command"][-1] = "test:e2e:native"
    elif damage == "log_changed":
        log.write_bytes(b"different run")
    elif damage == "future":
        record["completed_at"] = "2026-11-03T12:00:00Z"
    elif damage == "extra":
        record["skip_checks"] = True
    now = datetime(2026, 11, 2, 13, tzinfo=timezone.utc)
    if damage:
        with pytest.raises(ValueError):
            operator.validate_release_verification(record, plan, now=now)
    else:
        operator.validate_release_verification(record, plan, now=now)


def test_public_release_waits_for_gateway_startup(operator, monkeypatch):
    calls = []
    sleeps = []

    def run(*args):
        calls.append(args)
        if len(calls) == 1:
            raise subprocess.CalledProcessError(7, args)
        return json.dumps({"release": "candidate"}) if args[-1].endswith("/ready") else "200"

    monkeypatch.setattr(operator, "run", run)
    monkeypatch.setattr(operator.time, "sleep", sleeps.append)
    operator.wait_public_release("candidate", "example.test")
    assert sleeps == [2]
    assert len(calls) == 5


@pytest.mark.parametrize("failure", ["wrong_release", "failed_portal", "connection", "malformed"])
def test_public_release_never_accepts_incomplete_health(operator, monkeypatch, failure):
    sleeps = []

    def run(*args):
        if failure == "connection":
            raise subprocess.CalledProcessError(7, args)
        if args[-1].endswith("/ready"):
            return (
                "not-json"
                if failure == "malformed"
                else json.dumps({"release": "old" if failure == "wrong_release" else "candidate"})
            )
        return "503" if failure == "failed_portal" else "200"

    monkeypatch.setattr(operator, "run", run)
    monkeypatch.setattr(operator.time, "sleep", sleeps.append)
    with pytest.raises(ValueError, match="maintenance retained"):
        operator.wait_public_release("candidate", "example.test")
    assert sleeps == [2] * 29


@pytest.mark.parametrize(
    "key",
    [
        "WHATSAPP_ENABLED",
        "WHATSAPP_LIVE_ENABLED",
        "WHATSAPP_MARKETING_ENABLED",
        "WHATSAPP_FLOWS_ENABLED",
        "WHATSAPP_PILOT_RECIPIENTS",
        "WHATSAPP_OWNER_APPROVAL",
    ],
)
def test_079_activation_rechecks_disabled_channel_without_leaking_values(
    operator, monkeypatch, key
):
    services = {
        name: {"environment": {}}
        for name in ("app", "worker", "worker-media", "worker-maintenance")
    }
    monkeypatch.setattr(operator, "compose", lambda *args: json.dumps({"services": services}))
    operator.verify_079_disabled(None, None)
    services["worker"]["environment"][key] = "synthetic-secret"
    with pytest.raises(ValueError, match="WhatsApp off") as raised:
        operator.verify_079_disabled(None, None)
    assert "synthetic-secret" not in str(raised.value)


@pytest.mark.parametrize(
    "version,source,target",
    [
        (7, "077_facebook_publication_history", "079_whatsapp_completion"),
        (8, "079_whatsapp_completion", "080_buyer_optional_names"),
    ],
)
def test_079_fenced_resume_and_clear_marker_only_for_exact_candidate(
    operator, monkeypatch, tmp_path, version, source, target
):
    plan, result, stage, prior_state, _, _ = make_resume_fixture(
        operator, tmp_path, monkeypatch, post_schema=True
    )
    original = json.loads(operator.PENDING_MARKER.read_text())
    plan.update(
        version=version,
        pre_schema=source,
        target_schema=target,
        source_images={"candidate": {"app": "sha256:" + "1" * 64}},
        recovery_point={"id": "RP-20261211-120000"},
    )
    original["target_schema"] = plan["target_schema"]
    operator.PENDING_MARKER.write_text(json.dumps(original))
    path = operator.ROOT / ("prepared-" + original["plan_sha256"]) / "prepared.json"
    prepared = json.loads(path.read_text())
    prepared["target_schema"] = plan["target_schema"]
    path.write_text(json.dumps(prepared))
    with pytest.raises(ValueError, match="original candidate"):
        operator.prepare_activation_resume(plan, result, stage)
    plan["approved_candidate_sha"] = original["candidate_sha"]
    with pytest.raises(ValueError, match="candidate images"):
        operator.prepare_activation_resume(plan, result, stage)
    prepared["sources"]["candidate"]["images"] = plan["source_images"]["candidate"]
    path.write_text(json.dumps(prepared))
    prior_sql = operator.sql
    schema = "078_whatsapp_commerce"
    monkeypatch.setattr(
        operator,
        "sql",
        lambda db, q: schema if q.startswith("SELECT version_num") else prior_sql(db, q),
    )
    with pytest.raises(ValueError):
        operator.prepare_activation_resume(plan, result, stage)
    assert json.loads(operator.PENDING_MARKER.read_text()) == original
    schema = plan["target_schema"]
    assert (
        json.loads(operator.prepare_activation_resume(plan, result, stage).read_text())
        == prior_state
    )
    assert (
        operator.verify_post_schema_resume(plan, result, "db-id", stage)["migration_head"] == schema
    )
    operator.clear_pending_activation_marker(plan, result)
    assert not operator.PENDING_MARKER.exists()


def test_079_requires_protected_checkpoint_bytes_and_actual_media_policy(operator, tmp_path):
    metadata = {
        "recoveryPointId": "RP-20261211-120000",
        "createdAt": "2026-12-11T12:00:00Z",
        "database": {"completedAt": "2026-12-11T11:59:00Z"},
        "media": {"completedAt": "2026-12-11T11:58:00Z", "appendPreserving": True},
        "verification": {"backupMode": "size"},
    }
    path = tmp_path / "checkpoint.json"
    path.write_text(json.dumps(metadata))
    rp = {
        "id": metadata["recoveryPointId"],
        "metadata_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "created_at": metadata["createdAt"],
        "database_completed_at": metadata["database"]["completedAt"],
        "media_completed_at": metadata["media"]["completedAt"],
        "verification_mode": "size",
    }
    operator.verify_079_checkpoint(rp, metadata, path)
    metadata["media"]["appendPreserving"] = False
    path.write_text(json.dumps(metadata))
    with pytest.raises(ValueError, match="protected checkpoint"):
        operator.verify_079_checkpoint(rp, metadata, path)
    rp["metadata_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    with pytest.raises(ValueError, match="protected checkpoint"):
        operator.verify_079_checkpoint(rp, metadata, path)


def test_interactive_review_is_bound_to_fresh_evidence(operator, monkeypatch, tmp_path):
    monkeypatch.setattr(operator, "ROOT", tmp_path)
    monkeypatch.setattr(operator, "PENDING_MARKER", tmp_path / "pending")
    monkeypatch.setattr(operator, "TOOL", tmp_path / "policy.py")
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    runner = tmp_path / "input/runner"
    runner.mkdir(parents=True)
    for name in (
        operator.OPERATOR.name,
        operator.TOOL.name,
        operator.COLLECTOR.name,
        "recovery-forward-images-077-to-079.py",
        "recovery-forward-probe-077-to-079.py",
    ):
        (tmp_path / name).write_bytes(b"reviewed")
        (runner / name).write_bytes(b"reviewed")
        (runner / name).chmod(0o600)
    plan = dict(
        version=8,
        approved_candidate_sha="a" * 40,
        pre_change_sha="b" * 40,
        pre_schema="079",
        target_schema="080",
        recovery_mode="forward_only_no_database_restore",
        recovery_point={"id": "RP-test", "media_completed_at": "synthetic"},
    )
    result = dict(
        review_action="RECOVERY_CONTROLLED_RELEASE_079_TO_080",
        evidence_status="validated_isolated_outputs",
        plan_sha256="1" * 64,
        receipt_sha256="2" * 64,
    )
    ci = dict(
        head_sha=plan["approved_candidate_sha"],
        status="completed",
        conclusion="success",
        path=".github/workflows/release-gate.yml",
        id=1,
    )
    monkeypatch.setattr(operator, "evidence", lambda require_receipt: (plan, result))
    monkeypatch.setattr(operator, "read_protected", lambda path: ci)
    terminal = io.StringIO()
    answers = iter(["CANCEL", "\n", "APPROVE"])
    terminal.readline = lambda: next(answers)
    with pytest.raises(ValueError, match="interactive"):
        operator.prompt_review(terminal)
    terminal.isatty = lambda: True
    with pytest.raises(ValueError, match="cancelled"):
        operator.prompt_review(terminal)
    fields = operator.prompt_review(terminal)
    destination = tmp_path / "input/activation-review.json"
    ci["id"] = 2
    with pytest.raises(ValueError, match="changed"):
        operator.record_review(fields)
    ci["id"] = 1
    operator.PENDING_MARKER.touch()
    with pytest.raises(ValueError, match="fresh forward"):
        operator.record_review(fields)
    operator.PENDING_MARKER.unlink()
    assert not destination.exists()
    operator.record_review(fields)
    assert json.loads(destination.read_text()) == fields
    assert destination.stat().st_mode & 0o777 == 0o600
    with pytest.raises(ValueError, match="already recorded"):
        operator.record_review(fields)

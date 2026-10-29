"""Operator preparation contracts; no Docker or production operations executed."""

from __future__ import annotations

import io
import json
import subprocess
import tarfile
import types
from pathlib import Path

import pytest

SCRIPT = Path(__file__).parents[2] / "scripts/recovery-controlled-release.sh"


@pytest.fixture
def operator(monkeypatch):
    source = SCRIPT.read_text().split("<<'PY'\n", 1)[1].rsplit("\nPY", 1)[0]
    module = types.ModuleType("operator_under_test")
    exec(compile(source, str(SCRIPT), "exec"), module.__dict__)

    def forbidden(*args, **kwargs):
        pytest.fail(f"unexpected external command: {args}")

    monkeypatch.setattr(module, "run", forbidden)
    return module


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
    assert "ONLY while DB is still exactly 058" in output
    assert "all writers stay off" in output
    assert "Database restore is NOT implemented" in output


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
        "approved_candidate_sha": operator.POST,
        "source_images": {"pre_change": {"app": expected}, "candidate": {"app": expected}},
    }
    with pytest.raises(subprocess.CalledProcessError):
        operator.prepare(plan, {}, bootstrap=True)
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
    metadata = {
        "status": "verified",
        "createdAt": operator.datetime.now(operator.timezone.utc).isoformat(),
        "applicationReleaseSha": operator.PRE,
        "database": {
            "migrationHead": plan["pre_schema"],
            "checksum": "a" * 64,
            "archiveAvailable": True,
        },
        "media": {"manifestChecksum": "b" * 64},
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
        prepare_validation=lambda p: {"status": "plan_only", "required_checks": ["writer_fence"]},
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
        {"evidence_status": "validated_isolated_outputs"}
        if require_receipt
        else {"status": "plan_only", "required_checks": ["writer_fence"]}
    )


@pytest.mark.parametrize("age_seconds", [0, 5399, 5400, 5401, -1])
def test_live_recovery_point_freshness_is_zero_through_90_minutes(operator, age_seconds):
    now = operator.datetime(2026, 10, 29, 12, 0, tzinfo=operator.timezone.utc)
    from datetime import timedelta

    metadata = {
        "createdAt": (now - timedelta(seconds=age_seconds)).isoformat(),
        "database": {"archiveAvailable": True},
    }
    if 0 <= age_seconds <= 5400:
        operator.fresh_recovery_point(metadata, now=now)
    else:
        with pytest.raises(ValueError, match="90 minutes"):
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
        operator.fresh_recovery_point({"database": {"archiveAvailable": available}})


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
def test_fence_stops_all_scoped_writers_before_db_restart(
    operator, monkeypatch, tmp_path, published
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
    assert (
        operator.fence(
            {"pre_schema": "058_explicit_fulfillment", "approved_candidate_sha": "a" * 40}, tmp_path
        )
        == "db"
    )
    restart = events.index(("docker", "restart", "db"))
    for row in rows[1:]:
        assert events.index(("docker", "stop", "--time", "30", row["Id"])) < restart
    assert (
        events.index("structural") < events.index("drain") < events.index("zero-clients") < restart
    )
    assert not any("l4l" in event for event in events if isinstance(event, tuple))


@pytest.mark.parametrize("service", ["migrate", "auth-migrate"])
@pytest.mark.parametrize("failure", [False, True])
def test_migrations_use_exact_image_db_namespace_and_private_loopback_env(
    operator, monkeypatch, tmp_path, service, failure
):
    source = tmp_path / "source"
    source.mkdir()
    key = "DATABASE_URL" if service == "migrate" else "AUTH_DATABASE_URL"
    image = "sha256:" + "1" * 64
    rendered = {
        "services": {
            service: {
                "environment": {
                    key: "postgresql://alphatrade:fixture-secret@db:5432/alphatrade",
                    "OTHER": "retained",
                },
                "command": ["alembic", "upgrade", "head"] if service == "migrate" else None,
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
        assert not any("fixture-secret" in arg for arg in args)
        if failure:
            raise subprocess.CalledProcessError(1, args)
        return ""

    monkeypatch.setattr(operator, "run", run)
    prepared = {"sources": {"candidate": {"images": {service: image}}}}
    if failure:
        with pytest.raises(subprocess.CalledProcessError):
            operator.isolated_migration(source, tmp_path / "override", prepared, "db-id", service)
    else:
        operator.isolated_migration(source, tmp_path / "override", prepared, "db-id", service)
    assert len(observed) == 1
    assert not (tmp_path / (service + "-loopback.env")).exists()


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
        operator.fence({"approved_candidate_sha": "a" * 40}, tmp_path)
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
        operator.activate({}, None, {}, "db")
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
    (built / "build.json").write_text(json.dumps({"sources": sources}))
    monkeypatch.setattr(operator, "protected", lambda path, **kwargs: path)
    commands = []

    def command(*args):
        commands.append(args)
        assert args[:3] == ("docker", "image", "inspect")
        return image

    monkeypatch.setattr(operator, "run", command)
    operator.prepare(
        {
            "approved_candidate_sha": candidate,
            "source_images": {role: {"app": image} for role in sources},
        },
        {"plan_sha256": "b" * 64},
    )
    assert len(commands) == 3
    assert (tmp_path / ("prepared-" + "b" * 64) / "prepared.json").exists()


@pytest.mark.parametrize("failure", ["rsync", "cp", "SIGINT", "SIGTERM"])
def test_real_activation_path_refences_on_late_command_or_signal(
    operator, monkeypatch, tmp_path, failure
):
    candidate = "a" * 40
    operator.APP = tmp_path / "app"
    operator.APP.mkdir()
    stage = tmp_path / "stage"
    source = stage / "candidate" / candidate
    source.mkdir(parents=True)
    images = {"nginx": "sha256:" + "1" * 64, "app": "sha256:" + "2" * 64}
    prepared = {"sources": {"candidate": {"sha": candidate, "images": images}}}
    plan = {
        "approved_candidate_sha": candidate,
        "source_images": {"pre_change": {"nginx": "sha256:" + "3" * 64}},
    }
    events = []
    monkeypatch.setattr(operator.signal, "signal", lambda *args: None)
    monkeypatch.setattr(operator, "collect_fence", lambda: {})
    monkeypatch.setattr(operator, "sql", lambda *args: "060_sales_reporting_targets")
    monkeypatch.setattr(operator, "compose", lambda *args: "")
    monkeypatch.setattr(operator, "isolated_migration", lambda *args: None)
    monkeypatch.setattr(operator, "restore_listener", lambda *args: None)

    def start(*args):
        events.append("writers-started")
        return source, stage / "candidate-runtime.json"

    monkeypatch.setattr(operator, "start_compatible", start)
    monkeypatch.setattr(operator, "stop_writers", lambda: events.append("writers-stopped"))
    monkeypatch.setattr(operator, "start_maintenance", lambda: events.append("maintenance"))
    monkeypatch.setattr(operator, "verify_503", lambda: events.append("503"))

    def command(*args):
        late = (
            args[0] == "rsync"
            if failure in {"rsync", "SIGINT", "SIGTERM"}
            else args[:2] == ("docker", "cp")
        )
        if late:
            assert events == ["writers-started"]
            if failure.startswith("SIG"):
                operator.interrupted(getattr(operator.signal, failure), None)
            raise subprocess.CalledProcessError(1, args)
        return "static-holder" if args[:2] == ("docker", "create") else ""

    monkeypatch.setattr(operator, "run", command)
    with pytest.raises((subprocess.CalledProcessError, InterruptedError)):
        operator.activate(plan, stage, prepared, "db")
    assert events[-3:] == ["writers-stopped", "maintenance", "503"]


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

    def failed_fence(*args):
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

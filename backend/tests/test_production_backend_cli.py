import importlib.util
import io
import subprocess
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch

import pytest

ROOT = Path(__file__).resolve().parents[2]


def load_operator():
    path = ROOT / "scripts" / "alphatrade-prodctl.py"
    spec = importlib.util.spec_from_file_location("alphatrade_prodctl", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def prepare_release(module, tmp_path):
    release = tmp_path / "release"
    release.mkdir()
    for name in (".env", ".release.env", "docker-compose.yml", "docker-compose.prod.yml"):
        path = release / name
        path.write_text(f"{name}=test-only\n", encoding="utf-8")
        path.chmod(0o600)
    (release / ".deployed-commit").write_text("a" * 40, encoding="utf-8")
    module.APP_DIR = release
    module.MIRROR_DIR = tmp_path / "neon-mirror"
    return release


def test_compose_command_uses_only_the_fixed_production_project_and_private_env(
    tmp_path, monkeypatch
):
    module = load_operator()
    release = prepare_release(module, tmp_path)
    monkeypatch.setattr(module, "APP_DIR", release)
    monkeypatch.setattr(module, "MIRROR_DIR", tmp_path / "neon-mirror")

    command = module.compose_command()

    assert command[:5] == [
        "docker",
        "--context",
        "default",
        "compose",
        "--project-directory",
    ]
    assert "--project-name" in command and command[command.index("--project-name") + 1] == "ckc"
    assert command[-4:] == [
        "--file",
        str(release / "docker-compose.yml"),
        "--file",
        str(release / "docker-compose.prod.yml"),
    ]
    assert "test-only" not in " ".join(command)


def test_compose_command_includes_a_complete_root_protected_optional_mirror(tmp_path, monkeypatch):
    module = load_operator()
    release = prepare_release(module, tmp_path)
    mirror = tmp_path / "neon-mirror"
    mirror.mkdir(mode=0o700)
    (mirror / "compose.yml").write_text("services: {}\n", encoding="utf-8")
    (mirror / "compose.env").write_text("MIRROR=test-only\n", encoding="utf-8")
    (mirror / "compose.yml").chmod(0o600)
    (mirror / "compose.env").chmod(0o600)
    monkeypatch.setattr(module, "APP_DIR", release)
    monkeypatch.setattr(module, "MIRROR_DIR", mirror)

    command = module.compose_command()

    assert command[-2:] == ["--file", str(mirror / "compose.yml")]
    assert str(mirror / "compose.env") in command


def test_partial_optional_mirror_configuration_fails_closed(tmp_path, monkeypatch):
    module = load_operator()
    release = prepare_release(module, tmp_path)
    mirror = tmp_path / "neon-mirror"
    mirror.mkdir(mode=0o700)
    (mirror / "compose.env").write_text("MIRROR=test-only\n", encoding="utf-8")
    (mirror / "compose.env").chmod(0o600)
    monkeypatch.setattr(module, "APP_DIR", release)
    monkeypatch.setattr(module, "MIRROR_DIR", mirror)

    with pytest.raises(module.OperatorError, match="incomplete or unsafe"):
        module.compose_command()


def test_deployment_lock_rejects_a_concurrent_operator(tmp_path, monkeypatch):
    module = load_operator()
    monkeypatch.setattr(module, "DEPLOY_LOCK", tmp_path / "deploy.lock")

    with module._deployment_lock():
        with pytest.raises(module.OperatorError, match="operation is active"):
            with module._deployment_lock():
                pytest.fail("a concurrent restart must not acquire the deployment lock")


def test_restart_targets_only_backend_and_requires_readiness_for_same_release(
    tmp_path, monkeypatch, capsys
):
    module = load_operator()
    release = prepare_release(module, tmp_path)
    monkeypatch.setattr(module, "APP_DIR", release)
    monkeypatch.setattr(module, "MIRROR_DIR", tmp_path / "neon-mirror")
    monkeypatch.setattr(module, "DEPLOY_LOCK", tmp_path / "deploy.lock")
    monkeypatch.setattr(module, "RECOVERY_MARKER", tmp_path / "activation-pending.json")
    monkeypatch.setattr(module, "_require_root", lambda: None)
    monkeypatch.setattr(module, "_wait_for_ready", lambda sha: sha == "a" * 40)
    calls = []

    def run(command, **kwargs):
        calls.append((command, kwargs))
        return subprocess.CompletedProcess(command, 0, "", "")

    monkeypatch.setattr(module.subprocess, "run", run)
    monkeypatch.setenv("COMPOSE_FILE", "/tmp/untrusted-compose.yml")
    monkeypatch.setenv("DOCKER_HOST", "tcp://untrusted.example:2375")
    monkeypatch.setenv("DOCKER_CONTEXT", "untrusted")

    assert module.restart_backend(confirmed=True) == 0
    command, options = calls[0]
    assert command[-2:] == ["restart", "app"]
    assert "--file" in command and str(release / "docker-compose.prod.yml") in command
    assert "COMPOSE_FILE" not in options["env"]
    assert "DOCKER_HOST" not in options["env"]
    assert options["env"]["DOCKER_CONTEXT"] == "default"
    assert capsys.readouterr().out == f"backend ready; release={'a' * 40}\n"


def test_restart_fails_when_readiness_does_not_return_for_the_deployed_sha(tmp_path, monkeypatch):
    module = load_operator()
    release = prepare_release(module, tmp_path)
    monkeypatch.setattr(module, "APP_DIR", release)
    monkeypatch.setattr(module, "DEPLOY_LOCK", tmp_path / "deploy.lock")
    monkeypatch.setattr(module, "RECOVERY_MARKER", tmp_path / "activation-pending.json")
    monkeypatch.setattr(module, "_require_root", lambda: None)
    monkeypatch.setattr(module, "_wait_for_ready", lambda _: False)
    monkeypatch.setattr(
        module.subprocess,
        "run",
        lambda command, **_: subprocess.CompletedProcess(command, 0, "", ""),
    )

    with pytest.raises(module.OperatorError, match="readiness or release identity"):
        module.restart_backend(confirmed=True)


def test_pending_recovery_marker_blocks_restart_before_docker(tmp_path, monkeypatch):
    module = load_operator()
    release = prepare_release(module, tmp_path)
    marker = tmp_path / "activation-pending.json"
    marker.write_text("operator-owned", encoding="utf-8")
    marker.chmod(0o600)
    tmp_path.chmod(0o700)
    monkeypatch.setattr(module, "APP_DIR", release)
    monkeypatch.setattr(module, "DEPLOY_LOCK", tmp_path / "deploy.lock")
    monkeypatch.setattr(module, "RECOVERY_MARKER", marker)
    monkeypatch.setattr(module, "_require_root", lambda: None)
    docker = patch.object(module.subprocess, "run")

    with docker as run:
        with pytest.raises(module.OperatorError, match="activation is pending"):
            module.restart_backend(confirmed=True)
        run.assert_not_called()


def test_unsafe_recovery_directory_blocks_restart_before_docker(tmp_path, monkeypatch):
    module = load_operator()
    release = prepare_release(module, tmp_path)
    recovery_dir = tmp_path / "recovery"
    recovery_dir.mkdir(mode=0o755)
    recovery_dir.chmod(0o755)
    marker = recovery_dir / "activation-pending.json"
    monkeypatch.setattr(module, "APP_DIR", release)
    monkeypatch.setattr(module, "DEPLOY_LOCK", tmp_path / "deploy.lock")
    monkeypatch.setattr(module, "RECOVERY_MARKER", marker)
    monkeypatch.setattr(module, "_require_root", lambda: None)
    docker = patch.object(module.subprocess, "run")

    with docker as run:
        with pytest.raises(module.OperatorError, match="state directory is unsafe"):
            module.restart_backend(confirmed=True)
        run.assert_not_called()


def test_unsafe_recovery_marker_blocks_restart_before_docker(tmp_path, monkeypatch):
    module = load_operator()
    release = prepare_release(module, tmp_path)
    recovery_dir = tmp_path / "recovery"
    recovery_dir.mkdir(mode=0o700)
    marker = recovery_dir / "activation-pending.json"
    marker.write_text("operator-owned", encoding="utf-8")
    marker.chmod(0o644)
    monkeypatch.setattr(module, "APP_DIR", release)
    monkeypatch.setattr(module, "DEPLOY_LOCK", tmp_path / "deploy.lock")
    monkeypatch.setattr(module, "RECOVERY_MARKER", marker)
    monkeypatch.setattr(module, "_require_root", lambda: None)
    docker = patch.object(module.subprocess, "run")

    with docker as run:
        with pytest.raises(module.OperatorError, match="activation marker is unsafe"):
            module.restart_backend(confirmed=True)
        run.assert_not_called()


def test_restart_confirmation_is_explicit_for_terminal_and_noninteractive_use(monkeypatch):
    module = load_operator()

    assert module._confirmed_restart(assume_yes=True)

    class TerminalInput(io.StringIO):
        def isatty(self):
            return True

    monkeypatch.setattr(module.sys, "stdin", TerminalInput())
    monkeypatch.setattr("builtins.input", lambda _: "RESTART BACKEND")
    assert module._confirmed_restart(assume_yes=False)
    monkeypatch.setattr("builtins.input", lambda _: "restart")
    assert not module._confirmed_restart(assume_yes=False)

    monkeypatch.setattr(module.sys, "stdin", io.StringIO(""))
    with pytest.raises(module.OperatorError, match="use --yes explicitly"):
        module._confirmed_restart(assume_yes=False)


def test_operator_refuses_to_run_from_a_developer_checkout(capsys):
    module = load_operator()
    stderr = io.StringIO()

    with redirect_stderr(stderr):
        assert module.main(["status"]) == 2

    assert "deployed /opt/ckc release" in stderr.getvalue()

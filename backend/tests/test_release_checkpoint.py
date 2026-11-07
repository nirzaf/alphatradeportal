from __future__ import annotations

import fcntl
import os
import re
import shlex
import subprocess
from pathlib import Path

import pytest


def test_automatic_rollback_publishes_a_new_pwa_deployment_generation():
    deployment = (Path(__file__).parents[2] / "infra/github-runners/deploy-commit").read_text(
        encoding="utf-8"
    )
    assert 'rollback_generation="rollback-' in deployment
    assert "DEPLOYMENT_GENERATION=%s" in deployment
    assert '"$rollback_generation" true || return 1' in deployment


@pytest.mark.parametrize(("allow_legacy_generation", "expected_exit"), [("true", 0), ("false", 1)])
def test_release_health_allows_legacy_generation_only_during_rollback(
    tmp_path, allow_legacy_generation, expected_exit
):
    deployment = (Path(__file__).parents[2] / "infra/github-runners/deploy-commit").read_text(
        encoding="utf-8"
    )
    health_function = re.search(
        r"^wait_for_release_health\(\) \{\n.*?^\}",
        deployment,
        re.MULTILINE | re.DOTALL,
    )
    assert health_function is not None
    release_sha = "0123456789abcdef0123456789abcdef01234567"
    harness = f'''set -eu
base_domain=example.test
service_is_stable() {{ :; }}
compose() {{ printf "3\\n"; }}
curl() {{
  case "$*" in
    *api/health/ready*) printf '{{"release":"{release_sha}"}}';;
    *) printf 200;;
  esac
}}
sleep() {{ if [ "$ALLOW_LEGACY_GENERATION" = false ]; then SECONDS=100; fi; }}
{health_function.group(0)}
wait_for_release_health "{release_sha}" 1 rollback-generation "$ALLOW_LEGACY_GENERATION"
'''
    result = subprocess.run(
        ["bash", "-s"],
        input=harness,
        env={**os.environ, "ALLOW_LEGACY_GENERATION": allow_legacy_generation},
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == expected_exit, result.stderr


def test_deployment_waits_for_media_backup_and_releases_lock(tmp_path):
    deployment = (Path(__file__).parents[2] / "infra/github-runners/deploy-commit").read_text()
    functions = re.search(
        r"^lock_media_backup_for_activation\(\) \{\n.*?^\}\n\n"
        r"unlock_media_backup_after_activation\(\) \{\n.*?^\}",
        deployment,
        re.MULTILINE | re.DOTALL,
    )
    assert functions is not None
    lock_path = tmp_path / "media.lock"
    env_file = tmp_path / "backup.env"
    env_file.write_text(f"BACKUP_LOCK_FILE={shlex.quote(str(lock_path))}\n")
    env = {**os.environ, "BACKUP_ENV_FILE": str(env_file)}
    script = (
        "set -e\n"
        + functions.group(0)
        + "\nlock_media_backup_for_activation 0.05\nunlock_media_backup_after_activation\n"
    )
    with lock_path.open("w") as held:
        fcntl.flock(held, fcntl.LOCK_EX)
        busy = subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True)
        assert busy.returncode != 0
        assert "Timed out waiting" in busy.stderr
        fcntl.flock(held, fcntl.LOCK_UN)
    available = subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True)
    assert available.returncode == 0, available.stderr
    with lock_path.open("w") as acquired:
        fcntl.flock(acquired, fcntl.LOCK_EX | fcntl.LOCK_NB)


def test_media_backup_does_not_resolve_rustfs_while_deployment_holds_lock(tmp_path):
    lock_path = tmp_path / "media.lock"
    env_file = tmp_path / "backup.env"
    env_file.write_text(
        f"BACKUP_LOCK_FILE={shlex.quote(str(lock_path))}\n"
        f"BACKUP_STATUS_DIR={shlex.quote(str(tmp_path))}\n"
        f"BACKUP_LOG_DIR={shlex.quote(str(tmp_path))}\n"
        "RCLONE_CONFIG=unused\nRCLONE_SOURCE=source\nRCLONE_DEST=destination\n"
        "RCLONE_FEEDBACK_SOURCE=source\nRCLONE_FEEDBACK_DEST=destination\n"
        "RCLONE_CLAIMS_SOURCE=source\nRCLONE_CLAIMS_DEST=destination\n"
        "RUSTFS_CONTAINER=rustfs\n"
    )
    marker = tmp_path / "docker-called"
    docker = tmp_path / "docker"
    docker.write_text(f"#!/bin/sh\ntouch {shlex.quote(str(marker))}\n")
    docker.chmod(0o755)
    script = Path(__file__).parents[2] / "scripts/backup-rustfs-to-sharepoint.sh"
    with lock_path.open("w") as held:
        fcntl.flock(held, fcntl.LOCK_EX)
        result = subprocess.run(
            ["bash", str(script)],
            env={
                **os.environ,
                "BACKUP_ENV_FILE": str(env_file),
                "PATH": f"{tmp_path}:{os.environ['PATH']}",
            },
            capture_output=True,
            text=True,
        )
    assert result.returncode == 75
    assert not marker.exists()


@pytest.mark.parametrize(
    ("state", "must_wait"),
    [
        ("active", True),
        ("activating", True),
        ("deactivating", True),
        ("reloading", True),
        ("inactive", False),
        ("failed", False),
    ],
)
def test_checkpoint_waits_for_inflight_systemd_jobs(tmp_path, state, must_wait):
    script = Path(__file__).parents[2] / "scripts/create-release-recovery-point.sh"
    function = re.search(
        r"^backup_job_is_running\(\) \{\n.*?^\}",
        script.read_text(encoding="utf-8"),
        re.MULTILINE | re.DOTALL,
    )
    assert function is not None
    systemctl = tmp_path / "systemctl"
    systemctl.write_text('#!/bin/sh\nprintf "%s\\n" "$FAKE_UNIT_STATE"\n', encoding="utf-8")
    systemctl.chmod(0o755)
    result = subprocess.run(
        [
            "bash",
            "-c",
            'systemctl_bin="$SYSTEMCTL_BIN"\n'
            + function.group(0)
            + "\nbackup_job_is_running alphatrade-media-backup.service",
        ],
        env={**os.environ, "SYSTEMCTL_BIN": str(systemctl), "FAKE_UNIT_STATE": state},
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == (0 if must_wait else 1), result.stderr


def test_checkpoint_wait_loop_does_not_skip_an_activating_oneshot(tmp_path):
    script = Path(__file__).parents[2] / "scripts/create-release-recovery-point.sh"
    source = script.read_text(encoding="utf-8")
    wait_loop = source[
        source.index("backup_job_is_running() {") : source.index("checkpoint_not_before_epoch=")
    ]
    systemctl = tmp_path / "systemctl"
    systemctl.write_text(
        '#!/bin/sh\ncount=$(cat "$JOB_CALLS" 2>/dev/null || echo 0)\n'
        'count=$((count + 1))\necho "$count" > "$JOB_CALLS"\n'
        'if [ "$count" -lt 3 ]; then state=activating; else state=inactive; fi\n'
        'if [ "$1" = show ]; then echo "$state"; exit 0; fi\n'
        "exit 3\n",
        encoding="utf-8",
    )
    systemctl.chmod(0o755)
    sleep = tmp_path / "sleep"
    sleep.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    sleep.chmod(0o755)
    calls = tmp_path / "calls"
    result = subprocess.run(
        [
            "bash",
            "-c",
            'set -eu\nsystemctl_bin="$SYSTEMCTL_BIN"\n'
            "service_units=(alphatrade-media-backup.service)\n" + wait_loop,
        ],
        env={
            **os.environ,
            "SYSTEMCTL_BIN": str(systemctl),
            "JOB_CALLS": str(calls),
            "PATH": str(tmp_path) + os.pathsep + os.environ["PATH"],
        },
        capture_output=True,
        text=True,
        timeout=5,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert calls.read_text(encoding="utf-8").strip() == "3"


def test_release_checkpoint_refreshes_both_verification_reports_before_health_gate():
    script = Path(__file__).parents[2] / "scripts/create-release-recovery-point.sh"
    source = script.read_text(encoding="utf-8")

    assert 'test -r "$app_dir/scripts/verify-rustfs-backup.sh"' in source
    assert 'test -r "$app_dir/scripts/verify-production-media-references.sh"' in source
    manifest_index = source.index('python3 "$app_dir/scripts/generate-rustfs-manifest.py"')
    backup_verification_index = source.index('"$app_dir/scripts/verify-rustfs-backup.sh" size')
    reference_verification_index = source.index(
        '"$app_dir/scripts/verify-production-media-references.sh"', backup_verification_index
    )
    health_gate_index = source.index(
        'python3 "$app_dir/scripts/check-backup-health.py"', reference_verification_index
    )

    assert (
        manifest_index
        < backup_verification_index
        < reference_verification_index
        < health_gate_index
    )
    assert '"$systemctl_bin" start alphatrade-backup-verify.service' not in source


def test_release_verifiers_bind_the_same_manifest_to_media_and_reference_checks():
    root = Path(__file__).parents[2] / "scripts"
    parity = (root / "verify-rustfs-backup.sh").read_text(encoding="utf-8")
    references = (root / "verify-production-media-references.sh").read_text(encoding="utf-8")

    assert parity.index('rclone check "${args[@]}" "$RCLONE_CLAIMS_SOURCE"') < parity.index(
        'manifest_metadata="$('
    )
    assert 'media.get("manifestSha256") != manifest' in parity
    assert '"manifestSha256":manifest' in parity
    assert "MEDIA_MANIFEST_SHA256=$manifest_sha256" in references
    assert 'report.get("manifestSha256") != manifest_sha256' in references
    assert 'media.get("manifestSha256") != manifest_sha256' in references


def test_release_checkpoint_preserves_recovery_point_metadata_history():
    script = Path(__file__).parents[2] / "scripts/create-release-recovery-point.sh"
    source = script.read_text(encoding="utf-8")

    assert "Recovery Point retention exceeded three verified records" not in source
    assert "(history preserved)" in source


@pytest.mark.parametrize(
    ("eventual_success", "reconcile_exit", "verification_count"),
    [(True, 0, 2), (False, 0, 2), (True, 1, 1)],
)
def test_media_checkpoint_reconciles_once_and_never_accepts_a_second_failure(
    tmp_path, eventual_success, reconcile_exit, verification_count
):
    source = (Path(__file__).parents[2] / "scripts/create-release-recovery-point.sh").read_text()
    block = source[
        source.index("verify_media_checkpoint() {") : source.index(
            'BACKUP_STATUS_DIR="$status_dir" ALPHATRADE_APP_DIR="$app_dir"'
        )
    ]
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    verifier = scripts / "verify-rustfs-backup.sh"
    verifier.write_text(
        '#!/bin/sh\nn=$(cat "$TEST_COUNT" 2>/dev/null || echo 0)\n'
        'n=$((n + 1)); echo "$n" > "$TEST_COUNT"\n'
        '[ "$n" -eq 2 ] && [ "$TEST_SUCCESS" = yes ]\n'
    )
    verifier.chmod(0o755)
    python = tmp_path / "python3"
    env_file = tmp_path / "backup.env"
    env_file.write_text("RCLONE_CONFIG=fixture\nRCLONE_DEST=fixture\n")
    # env -i deliberately clears test variables; the fake manifest generator
    # does not need them, so use an absolute test path in its script.
    manifest = tmp_path / "manifests"
    python.write_text(f'#!/bin/sh\necho manifest >> "{manifest}"\n')
    python.chmod(0o755)
    calls = tmp_path / "reconciliations"
    count = tmp_path / "verifications"
    systemctl = tmp_path / "systemctl"
    systemctl.write_text(f'#!/bin/sh\necho "$*" >> "{calls}"\nexit {reconcile_exit}\n')
    systemctl.chmod(0o755)
    result = subprocess.run(
        ["bash", "-c", "set -e\n" + block],
        env={
            **os.environ,
            "PATH": str(tmp_path) + os.pathsep + os.environ["PATH"],
            "backup_env_file": str(env_file),
            "status_dir": str(tmp_path),
            "app_dir": str(tmp_path),
            "systemctl_bin": str(systemctl),
            "TEST_COUNT": str(count),
            "TEST_SUCCESS": "yes" if eventual_success else "no",
        },
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == (0 if eventual_success and not reconcile_exit else 1)
    assert count.read_text().strip() == str(verification_count)
    assert calls.read_text().splitlines() == ["start alphatrade-media-reconcile.service"]
    assert len(manifest.read_text().splitlines()) == verification_count


@pytest.mark.parametrize("checkpoint_exit", [0, 1])
def test_remote_health_probe_preserves_checkpoint_commands_on_stdin(tmp_path, checkpoint_exit):
    deployment = (Path(__file__).parents[2] / "infra/github-runners/deploy-commit").read_text(
        encoding="utf-8"
    )
    health_function = re.search(
        r"^wait_for_release_health\(\) \{\n.*?^\}",
        deployment,
        re.MULTILINE | re.DOTALL,
    )
    assert health_function is not None
    post_health = deployment[
        deployment.rindex('wait_for_release_health "$release_sha"') : deployment.rindex(
            "\nREMOTE_DEPLOY"
        )
    ]
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    checkpoint = scripts / "create-release-recovery-point.sh"
    checkpoint.write_text(
        '#!/bin/sh\nprintf reached > "$CHECKPOINT_MARKER"\nexit "$CHECKPOINT_EXIT"\n',
        encoding="utf-8",
    )
    checkpoint.chmod(0o755)
    cleanup = scripts / "cleanup-post-deploy-storage.sh"
    cleanup.write_text("#!/bin/sh\nprintf cleanup\n", encoding="utf-8")
    cleanup.chmod(0o755)
    marker = tmp_path / "checkpoint-reached"
    consumed = tmp_path / "consumed-stdin"
    harness = (
        'set -eu\napp_dir="$TEST_APP_DIR"\nrelease_sha="0123456789abcdef0123456789abcdef01234567"\n'
        "activation_epoch=1\ndeployment_generation=test-generation\nbase_domain=example.test\n"
        "unlock_media_backup_after_activation() { :; }\n"
        # Docker exec attaches stdin even when its command does not read it.
        'compose() { cat > "$CONSUMED_STDIN"; printf "3\\n"; }\n'
        "service_is_stable() { return 0; }\n"
        'curl() { case "$*" in *api/health/ready*) printf \'{"release":"%s","deployment_generation":"%s"}\' "$release_sha" "$deployment_generation";; '
        "*) printf 200;; esac; }\n"
        "sleep() { :; }\n" + health_function.group(0) + "\n" + post_health + "\n"
    )
    result = subprocess.run(
        ["bash", "-s"],
        input=harness,
        env={
            **os.environ,
            "TEST_APP_DIR": str(tmp_path),
            "CHECKPOINT_MARKER": str(marker),
            "CHECKPOINT_EXIT": str(checkpoint_exit),
            "CONSUMED_STDIN": str(consumed),
        },
        capture_output=True,
        text=True,
        timeout=5,
        check=False,
    )
    assert marker.exists(), "The health probe consumed the remaining remote deployment script"
    assert marker.read_text(encoding="utf-8") == "reached"
    assert consumed.read_text(encoding="utf-8") == ""
    assert result.returncode == checkpoint_exit, result.stderr
    assert ("Post-deployment storage cleanup" in result.stdout) == (checkpoint_exit == 0)

from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

import pytest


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


def test_release_checkpoint_preserves_recovery_point_metadata_history():
    script = Path(__file__).parents[2] / "scripts/create-release-recovery-point.sh"
    source = script.read_text(encoding="utf-8")

    assert "Recovery Point retention exceeded three verified records" not in source
    assert "(history preserved)" in source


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
        "activation_epoch=1\nbase_domain=example.test\n"
        # Docker exec attaches stdin even when its command does not read it.
        'compose() { cat > "$CONSUMED_STDIN"; printf "3\\n"; }\n'
        "service_is_stable() { return 0; }\n"
        'curl() { case "$*" in *api/health/ready*) printf \'{"release":"%s"}\' "$release_sha";; '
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

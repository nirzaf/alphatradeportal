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

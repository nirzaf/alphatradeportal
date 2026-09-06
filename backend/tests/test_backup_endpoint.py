"""Exercise backup entrypoints without contacting Docker or storage."""

import os
import subprocess
from pathlib import Path

import pytest


@pytest.mark.parametrize("script", ["backup-rustfs-to-sharepoint.sh", "verify-rustfs-backup.sh"])
@pytest.mark.parametrize("address", ["172.18.0.3", ""])
def test_backup_resolves_current_container_address(tmp_path, script, address):
    configuration = tmp_path / "backup.env"
    configuration.write_text(
        "RUSTFS_CONTAINER=alphatrade-rustfs\n"
        f"BACKUP_STATUS_DIR={tmp_path}/status\n"
        f"BACKUP_LOG_DIR={tmp_path}/logs\n"
        f"BACKUP_LOCK_FILE={tmp_path}/backup.lock\n"
        + "".join(
            f"{name}=unused\n"
            for name in (
                "RCLONE_CONFIG",
                "RCLONE_SOURCE",
                "RCLONE_DEST",
                "RCLONE_FEEDBACK_SOURCE",
                "RCLONE_FEEDBACK_DEST",
                "RCLONE_CLAIMS_SOURCE",
                "RCLONE_CLAIMS_DEST",
            )
        )
    )
    docker = tmp_path / "docker"
    docker.write_text(f"#!/bin/sh\nprintf '%s' '{address}'\n")
    docker.chmod(0o700)
    rclone = tmp_path / "rclone"
    rclone.write_text('#!/bin/sh\nprintf "%s" "$RCLONE_CONFIG_RUSTFS_ENDPOINT"\nexit 42\n')
    rclone.chmod(0o700)
    result = subprocess.run(
        [str(Path(__file__).resolve().parents[2] / "scripts" / script)],
        env={
            **os.environ,
            "BACKUP_ENV_FILE": str(configuration),
            "PATH": f"{tmp_path}:{os.environ['PATH']}",
        },
        text=True,
        capture_output=True,
        check=False,
    )
    if address:
        assert result.returncode == 42
        assert result.stdout == f"http://{address}:9000"
    else:
        assert result.returncode == 1
        assert "no ckc_default address" in result.stderr
        assert not result.stdout

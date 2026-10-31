from __future__ import annotations

import fcntl
import importlib.util
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest


def load_recorder():
    path = Path(__file__).parents[2] / "scripts" / "record-recovery-point.py"
    spec = importlib.util.spec_from_file_location("record_recovery_point", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def write_report(root: Path, name: str, completed_at: str, **extra: object) -> None:
    (root / name).write_text(
        json.dumps({"status": "success", "completedAt": completed_at, **extra}),
        encoding="utf-8",
    )


def test_verified_recovery_point_uses_deployed_sha_and_retains_three(tmp_path, monkeypatch, capsys):
    recorder = load_recorder()
    status_dir = tmp_path / "status"
    recovery_dir = status_dir / "recovery-points"
    recovery_dir.mkdir(parents=True)
    archive_artifact = tmp_path / "postgres-archive.age"
    archive_artifact.write_bytes(b"encrypted backup")

    for index in range(5):
        created_at = datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(days=index)
        recovery_id = f"RP-{created_at:%Y%m%d}-{created_at:%H%M%S}"
        (recovery_dir / f"{recovery_id}.json").write_text(
            json.dumps(
                {
                    "recoveryPointId": recovery_id,
                    "createdAt": created_at.isoformat().replace("+00:00", "Z"),
                    "status": "verified",
                }
            ),
            encoding="utf-8",
        )
    incomplete_id = "RP-20260107-000000"
    (recovery_dir / f"{incomplete_id}.json").write_text(
        json.dumps(
            {
                "recoveryPointId": incomplete_id,
                "createdAt": "2026-01-07T00:00:00Z",
                "status": "incomplete",
            }
        ),
        encoding="utf-8",
    )

    completed_at = datetime.now(timezone.utc).replace(microsecond=0)
    completed_text = completed_at.isoformat().replace("+00:00", "Z")
    release_sha = "a" * 40
    deployed_file = tmp_path / ".deployed-commit"
    deployed_file.write_text(release_sha, encoding="utf-8")
    write_report(
        status_dir,
        "postgres-last-success.json",
        completed_text,
        sha256="db-checksum",
        archiveAvailable=True,
        migrationHead="055_configurable_selling_units",
    )
    write_report(
        status_dir,
        "rustfs-last-success.json",
        completed_text,
        manifestSha256="media-checksum",
        destinationObjects=12,
        destinationBytes=345,
        appendPreserving=True,
    )
    write_report(
        status_dir,
        "verification-last-success.json",
        completed_text,
        mode="size",
    )
    write_report(
        status_dir,
        "media-reference-last-success.json",
        completed_text,
    )

    monkeypatch.setenv("BACKUP_STATUS_DIR", str(status_dir))
    monkeypatch.setenv("DEPLOYED_COMMIT_FILE", str(deployed_file))
    monkeypatch.setenv(
        "RECOVERY_POINT_NOT_BEFORE", (completed_at - timedelta(seconds=1)).isoformat()
    )
    monkeypatch.setenv("RECOVERY_POINT_CHECKPOINT_LOCKED", "1")

    with (status_dir / "recovery-point.lock").open("w", encoding="utf-8") as lock_file:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        assert recorder.main() == 0
    result = json.loads(capsys.readouterr().out)
    assert result["status"] == "verified"
    saved = json.loads((recovery_dir / f"{result['recoveryPointId']}.json").read_text())
    assert saved["applicationReleaseSha"] == release_sha
    assert saved["database"]["checksum"] == "db-checksum"
    assert saved["media"]["manifestChecksum"] == "media-checksum"

    retained = sorted(recovery_dir.glob("RP-*.json"))
    assert len(retained) == 3
    retained_records = [json.loads(path.read_text()) for path in retained]
    assert all(record["status"] == "verified" for record in retained_records)
    assert any(
        record["recoveryPointId"] == result["recoveryPointId"] for record in retained_records
    )
    assert archive_artifact.read_bytes() == b"encrypted backup"


def test_checkpoint_rejects_backup_reports_predating_release(tmp_path, monkeypatch, capsys):
    recorder = load_recorder()
    status_dir = tmp_path / "status"
    status_dir.mkdir()
    completed_at = "2026-10-18T12:00:00Z"
    for filename in recorder.STATUS_NAMES:
        write_report(status_dir, filename, completed_at)
    deployed_file = tmp_path / ".deployed-commit"
    deployed_file.write_text("b" * 40, encoding="utf-8")

    monkeypatch.setenv("BACKUP_STATUS_DIR", str(status_dir))
    monkeypatch.setenv("DEPLOYED_COMMIT_FILE", str(deployed_file))
    monkeypatch.setenv("RECOVERY_POINT_NOT_BEFORE", "2026-10-19T00:00:00Z")

    assert recorder.main() == 2
    result = json.loads(capsys.readouterr().out)
    assert result == {
        "status": "not_ready",
        "reason": "backup_report_predates_release",
    }
    recovery_dir = status_dir / "recovery-points"
    assert not list(recovery_dir.glob("RP-*.json"))


@pytest.mark.parametrize(
    ("filename", "max_age"),
    [
        ("postgres-last-success.json", 5400),
        ("rustfs-last-success.json", 1800),
        ("verification-last-success.json", 90000),
        ("media-reference-last-success.json", 90000),
    ],
)
def test_checkpoint_rejects_stale_success_report(tmp_path, monkeypatch, capsys, filename, max_age):
    recorder = load_recorder()
    status_dir = tmp_path / "status"
    status_dir.mkdir()
    now = datetime.now(timezone.utc)
    deployed_file = tmp_path / ".deployed-commit"
    deployed_file.write_text("c" * 40, encoding="utf-8")
    for name in recorder.STATUS_NAMES:
        completed = now
        if name == filename:
            completed = now - timedelta(seconds=max_age + 1)
        write_report(status_dir, name, completed.isoformat())

    monkeypatch.setenv("BACKUP_STATUS_DIR", str(status_dir))
    monkeypatch.setenv("DEPLOYED_COMMIT_FILE", str(deployed_file))
    monkeypatch.delenv("RECOVERY_POINT_NOT_BEFORE", raising=False)
    monkeypatch.delenv("RECOVERY_POINT_CHECKPOINT_LOCKED", raising=False)

    assert recorder.main() == 2
    result = json.loads(capsys.readouterr().out)
    assert result == {
        "status": "not_ready",
        "reason": "required_backup_report_stale",
        "report": filename,
    }
    assert not list((status_dir / "recovery-points").glob("RP-*.json"))


def test_regular_backup_jobs_defer_recovery_recording_during_release_checkpoint(
    tmp_path, monkeypatch, capsys
):
    recorder = load_recorder()
    status_dir = tmp_path / "status"
    status_dir.mkdir()
    monkeypatch.setenv("BACKUP_STATUS_DIR", str(status_dir))

    with (status_dir / "recovery-point.lock").open("w", encoding="utf-8") as lock_file:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        assert recorder.main() == 0

    result = json.loads(capsys.readouterr().out)
    assert result == {
        "status": "deferred",
        "reason": "release_checkpoint_in_progress",
    }
    assert not (status_dir / "recovery-points").exists()

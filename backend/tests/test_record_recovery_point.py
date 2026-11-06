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


def test_verified_recovery_point_uses_deployed_sha_and_preserves_existing_history(
    tmp_path, monkeypatch, capsys
):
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
    malformed_path = recovery_dir / "RP-malformed.json"
    malformed_path.write_text("{not-json", encoding="utf-8")

    completed_at = datetime.now(timezone.utc).replace(microsecond=0)
    completed_text = completed_at.isoformat().replace("+00:00", "Z")
    release_sha = "a" * 40
    deployed_file = tmp_path / ".deployed-commit"
    deployed_file.write_text(release_sha, encoding="utf-8")
    write_report(
        status_dir,
        "postgres-last-success.json",
        completed_text,
        sha256="d" * 64,
        archiveAvailable=True,
        migrationHead="055_configurable_selling_units",
    )
    write_report(
        status_dir,
        "rustfs-last-success.json",
        completed_text,
        manifestSha256="e" * 64,
        destinationObjects=12,
        destinationBytes=345,
        appendPreserving=True,
    )
    write_report(
        status_dir,
        "verification-last-success.json",
        completed_text,
        mode="size",
        manifestSha256="e" * 64,
    )
    write_report(
        status_dir,
        "media-reference-last-success.json",
        completed_text,
        manifestSha256="e" * 64,
    )

    monkeypatch.setenv("BACKUP_STATUS_DIR", str(status_dir))
    monkeypatch.setenv("DEPLOYED_COMMIT_FILE", str(deployed_file))
    monkeypatch.setenv(
        "RECOVERY_POINT_NOT_BEFORE", (completed_at - timedelta(seconds=1)).isoformat()
    )
    monkeypatch.setenv("RELEASE_SHA", release_sha)
    monkeypatch.setenv("RECOVERY_POINT_CHECKPOINT_LOCKED", "1")

    with (status_dir / "recovery-point.lock").open("w", encoding="utf-8") as lock_file:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        assert recorder.main() == 0
    result = json.loads(capsys.readouterr().out)
    assert result["status"] == "verified"
    saved = json.loads((recovery_dir / f"{result['recoveryPointId']}.json").read_text())
    assert saved["schemaVersion"] == 2
    assert saved["applicationReleaseSha"] == release_sha
    assert saved["evidenceScope"] == "release_checkpoint"
    assert saved["database"]["checksum"] == "d" * 64
    assert saved["media"]["manifestChecksum"] == "e" * 64

    retained = sorted(recovery_dir.glob("RP-*.json"))
    retained_records = []
    for path in retained:
        try:
            retained_records.append(json.loads(path.read_text()))
        except json.JSONDecodeError:
            continue
    verified_records = [record for record in retained_records if record["status"] == "verified"]
    assert len(verified_records) == 6
    assert len(retained_records) == 7
    assert len(retained) == 8
    assert any(record["recoveryPointId"] == incomplete_id for record in retained_records)
    assert all((recovery_dir / f"RP-2026010{index}-000000.json").is_file() for index in range(1, 6))
    assert malformed_path.read_text(encoding="utf-8") == "{not-json"
    assert any(
        record["recoveryPointId"] == result["recoveryPointId"] for record in verified_records
    )
    assert archive_artifact.read_bytes() == b"encrypted backup"


def test_recovery_point_marks_non_sha256_backup_checksums_incomplete(tmp_path, monkeypatch, capsys):
    recorder = load_recorder()
    status_dir = tmp_path / "status"
    status_dir.mkdir()
    completed_at = datetime.now(timezone.utc).replace(microsecond=0)
    completed_text = completed_at.isoformat().replace("+00:00", "Z")
    for filename in recorder.STATUS_NAMES:
        extra = {}
        if filename == "postgres-last-success.json":
            extra = {"sha256": "invalid-database-checksum", "archiveAvailable": True}
        elif filename == "rustfs-last-success.json":
            extra = {
                "manifestSha256": "invalid-media-checksum",
                "destinationObjects": 1,
                "destinationBytes": 10,
                "appendPreserving": True,
            }
        write_report(status_dir, filename, completed_text, **extra)
    deployed_file = tmp_path / ".deployed-commit"
    deployed_file.write_text("f" * 40, encoding="utf-8")
    monkeypatch.setenv("BACKUP_STATUS_DIR", str(status_dir))
    monkeypatch.setenv("DEPLOYED_COMMIT_FILE", str(deployed_file))
    monkeypatch.delenv("RECOVERY_POINT_NOT_BEFORE", raising=False)
    monkeypatch.setenv("RECOVERY_POINT_CHECKPOINT_LOCKED", "1")

    assert recorder.main() == 2
    result = json.loads(capsys.readouterr().out)
    saved = json.loads(
        (status_dir / "recovery-points" / f"{result['recoveryPointId']}.json").read_text()
    )
    assert result["status"] == "incomplete"
    assert saved["verification"]["reason"] == (
        "database_or_media_manifest_checksum_missing_or_invalid"
    )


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
    monkeypatch.setenv("RELEASE_SHA", "b" * 40)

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


def release_reports(status_dir: Path, completed_at: str, manifest: str = "e" * 64) -> None:
    for filename in load_recorder().STATUS_NAMES:
        extra = {}
        if filename == "postgres-last-success.json":
            extra = {
                "sha256": "d" * 64,
                "archiveAvailable": True,
                "migrationHead": "075_meta_facebook_publishing",
            }
        elif filename == "rustfs-last-success.json":
            extra = {"manifestSha256": manifest, "appendPreserving": True}
        elif filename in {"verification-last-success.json", "media-reference-last-success.json"}:
            extra = {"manifestSha256": manifest}
        write_report(status_dir, filename, completed_at, **extra)


def test_release_checkpoint_requires_explicit_sha_and_cutoff(tmp_path, monkeypatch, capsys):
    recorder = load_recorder()
    status_dir = tmp_path / "status"
    status_dir.mkdir()
    completed = datetime.now(timezone.utc).replace(microsecond=0)
    release_reports(status_dir, completed.isoformat().replace("+00:00", "Z"))
    deployed = tmp_path / ".deployed-commit"
    deployed.write_text("a" * 40, encoding="utf-8")
    monkeypatch.setenv("BACKUP_STATUS_DIR", str(status_dir))
    monkeypatch.setenv("DEPLOYED_COMMIT_FILE", str(deployed))
    monkeypatch.setenv("RELEASE_SHA", "a" * 40)
    monkeypatch.delenv("RECOVERY_POINT_NOT_BEFORE", raising=False)
    monkeypatch.setenv("RECOVERY_POINT_CHECKPOINT_LOCKED", "1")

    assert recorder.main() == 2
    assert json.loads(capsys.readouterr().out) == {
        "status": "not_ready",
        "reason": "release_checkpoint_identity_required",
    }
    assert not list((status_dir / "recovery-points").glob("RP-*.json"))


def test_routine_backup_point_is_explicitly_not_release_bound(tmp_path, monkeypatch, capsys):
    recorder = load_recorder()
    status_dir = tmp_path / "status"
    status_dir.mkdir()
    completed = datetime.now(timezone.utc).replace(microsecond=0)
    completed_text = completed.isoformat().replace("+00:00", "Z")
    release_reports(status_dir, completed_text)
    deployed = tmp_path / ".deployed-commit"
    deployed.write_text("a" * 40, encoding="utf-8")
    monkeypatch.setenv("BACKUP_STATUS_DIR", str(status_dir))
    monkeypatch.setenv("DEPLOYED_COMMIT_FILE", str(deployed))
    monkeypatch.delenv("RELEASE_SHA", raising=False)
    monkeypatch.delenv("RECOVERY_POINT_NOT_BEFORE", raising=False)
    monkeypatch.setenv("RECOVERY_POINT_CHECKPOINT_LOCKED", "1")

    assert recorder.main() == 0
    result = json.loads(capsys.readouterr().out)
    saved = json.loads(
        (status_dir / "recovery-points" / f"{result['recoveryPointId']}.json").read_text()
    )
    assert result["status"] == "verified"
    assert saved["evidenceScope"] == "routine_backup"


@pytest.mark.parametrize(
    "damage", ["verification_order", "reference_order", "verify_manifest", "reference_manifest"]
)
def test_release_checkpoint_rejects_reordered_or_mismatched_media_evidence(
    tmp_path, monkeypatch, capsys, damage
):
    recorder = load_recorder()
    status_dir = tmp_path / "status"
    status_dir.mkdir()
    base = (datetime.now(timezone.utc) - timedelta(seconds=10)).replace(microsecond=0)
    database_at = base
    media_at = base + timedelta(seconds=1)
    verification_at = base + timedelta(seconds=2)
    references_at = base + timedelta(seconds=3)
    times = {
        "postgres-last-success.json": database_at,
        "rustfs-last-success.json": media_at,
        "verification-last-success.json": verification_at,
        "media-reference-last-success.json": references_at,
    }
    for filename in recorder.STATUS_NAMES:
        extra = {}
        if filename == "postgres-last-success.json":
            extra = {"sha256": "d" * 64, "archiveAvailable": True}
        elif filename == "rustfs-last-success.json":
            extra = {"manifestSha256": "e" * 64, "appendPreserving": True}
        elif filename == "verification-last-success.json":
            extra = {"manifestSha256": "e" * 64}
        else:
            extra = {"manifestSha256": "e" * 64}
        write_report(
            status_dir,
            filename,
            times[filename].isoformat().replace("+00:00", "Z"),
            **extra,
        )
    if damage == "verification_order":
        write_report(
            status_dir,
            "verification-last-success.json",
            (database_at + timedelta(milliseconds=500)).isoformat(),
            manifestSha256="e" * 64,
        )
    elif damage == "reference_order":
        write_report(
            status_dir,
            "media-reference-last-success.json",
            (verification_at - timedelta(milliseconds=1)).isoformat(),
            manifestSha256="e" * 64,
        )
    elif damage == "verify_manifest":
        write_report(
            status_dir,
            "verification-last-success.json",
            verification_at.isoformat(),
            manifestSha256="f" * 64,
        )
    else:
        write_report(
            status_dir,
            "media-reference-last-success.json",
            references_at.isoformat(),
            manifestSha256="f" * 64,
        )
    deployed = tmp_path / ".deployed-commit"
    deployed.write_text("a" * 40, encoding="utf-8")
    monkeypatch.setenv("BACKUP_STATUS_DIR", str(status_dir))
    monkeypatch.setenv("DEPLOYED_COMMIT_FILE", str(deployed))
    monkeypatch.setenv("RELEASE_SHA", "a" * 40)
    monkeypatch.setenv("RECOVERY_POINT_NOT_BEFORE", (base - timedelta(seconds=1)).isoformat())
    monkeypatch.setenv("RECOVERY_POINT_CHECKPOINT_LOCKED", "1")

    assert recorder.main() == 2
    result = json.loads(capsys.readouterr().out)
    assert result["status"] == "not_ready"
    assert result["reason"] in {
        "release_report_order_invalid",
        "release_media_lineage_mismatch",
    }
    assert not list((status_dir / "recovery-points").glob("RP-*.json"))


def test_recovery_point_collision_preserves_existing_record(tmp_path, monkeypatch, capsys):
    recorder = load_recorder()
    status_dir = tmp_path / "status"
    recovery_dir = status_dir / "recovery-points"
    recovery_dir.mkdir(parents=True)
    completed = datetime.now(timezone.utc).replace(microsecond=0)
    completed_text = completed.isoformat().replace("+00:00", "Z")
    release_reports(status_dir, completed_text)
    deployed = tmp_path / ".deployed-commit"
    deployed.write_text("a" * 40, encoding="utf-8")
    recovery_id = f"RP-{completed:%Y%m%d-%H%M%S}"
    path = recovery_dir / f"{recovery_id}.json"
    previous = '{"status":"verified","prior":true}\n'
    path.write_text(previous, encoding="utf-8")
    monkeypatch.setenv("BACKUP_STATUS_DIR", str(status_dir))
    monkeypatch.setenv("DEPLOYED_COMMIT_FILE", str(deployed))
    monkeypatch.setenv("RELEASE_SHA", "a" * 40)
    monkeypatch.setenv("RECOVERY_POINT_NOT_BEFORE", (completed - timedelta(seconds=1)).isoformat())
    monkeypatch.setenv("RECOVERY_POINT_CHECKPOINT_LOCKED", "1")

    assert recorder.main() == 2
    assert json.loads(capsys.readouterr().out) == {
        "status": "not_ready",
        "reason": "recovery_point_id_collision",
    }
    assert path.read_text(encoding="utf-8") == previous

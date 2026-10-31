from __future__ import annotations

import importlib.util
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path


def load_checker():
    path = Path(__file__).parents[2] / "scripts" / "check-backup-health.py"
    spec = importlib.util.spec_from_file_location("check_backup_health", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def write_healthy_reports(status_dir: Path) -> None:
    completed = datetime.now(timezone.utc).isoformat()
    reports = {
        "postgres-last-success.json": {"status": "success", "completedAt": completed},
        "rustfs-last-success.json": {
            "status": "success",
            "completedAt": completed,
            "manifestSha256": "a" * 64,
            "manifestObjectCount": 1,
            "claimsSourceObjects": 1,
            "claimsSourceBytes": 10,
            "claimsDestinationObjects": 1,
            "claimsDestinationBytes": 10,
        },
        "verification-last-success.json": {"status": "success", "completedAt": completed},
        "media-reference-last-success.json": {
            "status": "success",
            "completedAt": completed,
        },
    }
    for filename, payload in reports.items():
        (status_dir / filename).write_text(json.dumps(payload), encoding="utf-8")


def test_health_checker_accepts_fresh_timezone_aware_reports(tmp_path, monkeypatch, capsys):
    checker = load_checker()
    write_healthy_reports(tmp_path)
    monkeypatch.setenv("BACKUP_STATUS_DIR", str(tmp_path))

    assert checker.main() == 0
    report = json.loads(capsys.readouterr().out)
    assert report["status"] == "success"


def test_health_checker_rejects_successful_media_report_without_manifest_checksum(
    tmp_path, monkeypatch, capsys
):
    checker = load_checker()
    write_healthy_reports(tmp_path)
    media_path = tmp_path / "rustfs-last-success.json"
    media = json.loads(media_path.read_text(encoding="utf-8"))
    media.pop("manifestSha256")
    media_path.write_text(json.dumps(media), encoding="utf-8")
    monkeypatch.setenv("BACKUP_STATUS_DIR", str(tmp_path))

    assert checker.main() == 1
    report = json.loads(capsys.readouterr().out)
    assert report["status"] == "failed"
    assert "rustfs-last-success.json" in report["failures"]
    assert report["checks"]["rustfs-last-success.json"]["manifest"] == "missing_or_invalid"


def test_health_checker_rejects_future_dated_report(tmp_path, monkeypatch, capsys):
    checker = load_checker()
    write_healthy_reports(tmp_path)
    future = datetime.now(timezone.utc) + timedelta(seconds=30)
    (tmp_path / "verification-last-success.json").write_text(
        json.dumps({"status": "success", "completedAt": future.isoformat()}),
        encoding="utf-8",
    )
    monkeypatch.setenv("BACKUP_STATUS_DIR", str(tmp_path))

    assert checker.main() == 1
    report = json.loads(capsys.readouterr().out)
    assert report["status"] == "failed"
    assert "verification-last-success.json" in report["failures"]
    assert report["checks"]["verification-last-success.json"]["ageSeconds"] < 0


def test_health_checker_rejects_timezone_naive_report(tmp_path, monkeypatch, capsys):
    checker = load_checker()
    write_healthy_reports(tmp_path)
    (tmp_path / "media-reference-last-success.json").write_text(
        json.dumps({"status": "success", "completedAt": "2026-10-31T11:00:00"}),
        encoding="utf-8",
    )
    monkeypatch.setenv("BACKUP_STATUS_DIR", str(tmp_path))

    assert checker.main() == 1
    report = json.loads(capsys.readouterr().out)
    assert report["status"] == "failed"
    assert report["checks"]["media-reference-last-success.json"]["status"] == "missing_or_invalid"


def test_health_checker_rejects_fractional_age_over_limit(tmp_path, monkeypatch, capsys):
    checker = load_checker()
    write_healthy_reports(tmp_path)
    frozen_now = datetime.now(timezone.utc) + timedelta(seconds=2)

    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return frozen_now if tz is None else frozen_now.astimezone(tz)

    completed = frozen_now - timedelta(seconds=5400, microseconds=500000)
    (tmp_path / "postgres-last-success.json").write_text(
        json.dumps({"status": "success", "completedAt": completed.isoformat()}),
        encoding="utf-8",
    )
    monkeypatch.setattr(checker, "datetime", FrozenDateTime)
    monkeypatch.setenv("BACKUP_STATUS_DIR", str(tmp_path))

    assert checker.main() == 1
    report = json.loads(capsys.readouterr().out)
    assert report["checks"]["postgres-last-success.json"]["ageSeconds"] == 5400
    assert "postgres-last-success.json" in report["failures"]

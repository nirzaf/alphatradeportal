from __future__ import annotations

import importlib.util
import json
from pathlib import Path


def load_controller():
    path = Path(__file__).parents[2] / "scripts" / "alphatrade_recovery_controller.py"
    spec = importlib.util.spec_from_file_location("alphatrade_recovery_controller", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def write_status(root: Path, name: str, **extra: object) -> None:
    payload = {"status": "success", "completedAt": "2026-08-22T18:00:00Z", **extra}
    (root / name).write_text(json.dumps(payload), encoding="utf-8")


def test_controller_exposes_sanitized_summary_and_fixed_operations(tmp_path, monkeypatch):
    controller = load_controller()
    status_dir = tmp_path / "status"
    status_dir.mkdir()
    for name in ("postgres-last-success.json", "rustfs-last-success.json", "verification-last-success.json", "media-reference-last-success.json"):
        write_status(status_dir, name)
    monkeypatch.setattr(controller, "STATUS_DIR", status_dir)
    monkeypatch.setattr(controller, "RECOVERY_DIR", status_dir / "recovery-points")
    monkeypatch.setattr(controller, "JOB_DIR", status_dir / "jobs")

    summary = controller.handle({"operation": "summary"})
    assert summary["status"] == "healthy"
    assert all("path" not in check for check in summary["checks"])
    assert controller.handle({"operation": "start_operation", "name": "rm -rf /"}) == {"ok": False, "error": "OPERATION_NOT_ALLOWED"}


def test_controller_stages_and_validates_only_verified_recovery_points(tmp_path, monkeypatch):
    controller = load_controller()
    recovery_dir = tmp_path / "recovery-points"
    job_dir = tmp_path / "jobs"
    recovery_dir.mkdir()
    monkeypatch.setattr(controller, "RECOVERY_DIR", recovery_dir)
    monkeypatch.setattr(controller, "JOB_DIR", job_dir)
    point = {
        "schemaVersion": 1,
        "recoveryPointId": "RP-20260822-180000",
        "status": "verified",
        "createdAt": "2026-08-22T18:00:00Z",
        "database": {},
        "media": {},
        "verification": {},
        "applicationReleaseSha": "abc123",
        "checksums": {},
    }
    (recovery_dir / "RP-20260822-180000.json").write_text(json.dumps(point), encoding="utf-8")
    staged = controller.handle({"operation": "stage_restore", "recoveryPointId": "RP-20260822-180000"})
    assert staged["state"] == "staged"
    assert staged["metadataOnly"] is True
    validated = controller.handle({"operation": "validate_restore", "jobId": staged["jobId"]})
    assert validated["state"] == "validated"
    assert validated["productionModified"] is False

from __future__ import annotations

import importlib.util
import json
import os
import struct
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.administration import recovery, recovery_router
from app.modules.administration.schemas import RecoveryOperationRequest, StageRestoreRequest
from fastapi import HTTPException, Request


def load_controller():
    path = Path(__file__).parents[2] / "scripts" / "alphatrade_recovery_controller.py"
    spec = importlib.util.spec_from_file_location("alphatrade_recovery_controller", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def write_status(root: Path, name: str, **extra: object) -> None:
    completed_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    payload = {"status": "success", "completedAt": completed_at, **extra}
    (root / name).write_text(json.dumps(payload), encoding="utf-8")


@pytest.mark.parametrize(
    ("uid", "gid", "expected"),
    [(0, 0, True), (100, 101, True), (1000, 999, True), (1000, 1000, False)],
)
def test_controller_checks_binary_linux_peer_credentials(monkeypatch, uid, gid, expected):
    controller = load_controller()
    monkeypatch.setattr(controller.socket, "SO_PEERCRED", 17, raising=False)
    monkeypatch.setenv("RECOVERY_CONTROLLER_CLIENT_UID", "100")
    monkeypatch.setenv("RECOVERY_CONTROLLER_GROUP_GID", "999")
    connection = SimpleNamespace(getsockopt=lambda *_args: struct.pack("3i", 123, uid, gid))
    assert controller.authorized_peer(connection) is expected


def test_controller_exposes_sanitized_summary_and_fixed_operations(tmp_path, monkeypatch):
    controller = load_controller()
    status_dir = tmp_path / "status"
    status_dir.mkdir()
    for name in (
        "postgres-last-success.json",
        "rustfs-last-success.json",
        "verification-last-success.json",
        "media-reference-last-success.json",
    ):
        write_status(status_dir, name)
    monkeypatch.setattr(controller, "STATUS_DIR", status_dir)
    monkeypatch.setattr(controller, "RECOVERY_DIR", status_dir / "recovery-points")
    monkeypatch.setattr(controller, "JOB_DIR", status_dir / "jobs")

    summary = controller.handle({"operation": "summary"})
    assert summary["status"] == "healthy"
    assert all("path" not in check for check in summary["checks"])
    assert controller.handle({"operation": "start_operation", "name": "rm -rf /"}) == {
        "ok": False,
        "error": "OPERATION_NOT_ALLOWED",
    }


def test_controller_includes_fresh_storage_health_checks(tmp_path, monkeypatch):
    controller = load_controller()
    status_dir = tmp_path / "status"
    status_dir.mkdir()
    for name in (
        "postgres-last-success.json",
        "rustfs-last-success.json",
        "verification-last-success.json",
        "media-reference-last-success.json",
    ):
        write_status(status_dir, name)
    checked_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    (status_dir / "storage-health.json").write_text(
        json.dumps(
            {
                "checkedAt": checked_at,
                "rootDisk": {"status": "degraded"},
                "ciCache": {"status": "healthy"},
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr(controller, "STATUS_DIR", status_dir)
    monkeypatch.setattr(controller, "RECOVERY_DIR", status_dir / "recovery-points")
    monkeypatch.setattr(controller, "JOB_DIR", status_dir / "jobs")

    summary = controller.handle({"operation": "summary"})
    checks = {item["name"]: item for item in summary["checks"]}
    assert summary["status"] == "degraded"
    assert checks["root-disk"]["status"] == "degraded"
    assert checks["ci-docker-cache"]["status"] == "healthy"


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
    staged = controller.handle(
        {"operation": "stage_restore", "recoveryPointId": "RP-20260822-180000"}
    )
    assert staged["state"] == "staged"
    assert staged["metadataOnly"] is True
    validated = controller.handle({"operation": "validate_restore", "jobId": staged["jobId"]})
    assert validated["state"] == "validated"
    assert validated["productionModified"] is False


def test_controller_lists_recent_jobs_before_applying_the_limit(tmp_path, monkeypatch):
    controller = load_controller()
    monkeypatch.setattr(controller, "JOB_DIR", tmp_path)
    job_ids = []
    for index in range(55):
        # Newer jobs deliberately have lower UUIDs than older jobs.
        job_id = f"{55 - index:08x}-0000-4000-8000-{index:012x}"
        job_ids.append(job_id)
        path = tmp_path / f"{job_id}.json"
        path.write_text(json.dumps({"jobId": job_id, "state": "staged"}), encoding="utf-8")
        os.utime(path, ns=(1_700_000_000_000_000_000 + index,) * 2)

    visible = controller.jobs()

    assert len(visible) == 50
    assert visible[0]["jobId"] == job_ids[-1]
    assert job_ids[0] not in {job["jobId"] for job in visible}


class FakeReader:
    def __init__(self, payload: bytes) -> None:
        self.payload = payload

    async def readline(self) -> bytes:
        return self.payload


class FakeWriter:
    def __init__(self) -> None:
        self.payload = b""
        self.closed = False

    def write(self, payload: bytes) -> None:
        self.payload += payload

    async def drain(self) -> None:
        return None

    def close(self) -> None:
        self.closed = True

    async def wait_closed(self) -> None:
        return None


@pytest.mark.asyncio
async def test_recovery_client_handles_controller_responses_and_wraps_operations(monkeypatch):
    writer = FakeWriter()

    async def open_connection(_socket: str):
        return FakeReader(b'{"ok":true,"status":"healthy"}\n'), writer

    async def passthrough(awaitable, timeout: float):
        del timeout
        return await awaitable

    monkeypatch.setattr(recovery.asyncio, "open_unix_connection", open_connection)
    monkeypatch.setattr(recovery.asyncio, "wait_for", passthrough)
    assert await recovery.call_controller({"operation": "summary"}) == {
        "ok": True,
        "status": "healthy",
    }
    assert json.loads(writer.payload.decode().strip()) == {"operation": "summary"}
    assert writer.closed is True

    async def rejected_connection(_socket: str):
        return FakeReader(b'{"ok":false,"error":"OPERATION_ALREADY_RUNNING"}\n'), FakeWriter()

    monkeypatch.setattr(recovery.asyncio, "open_unix_connection", rejected_connection)
    with pytest.raises(recovery.RecoveryControllerError, match="OPERATION_ALREADY_RUNNING"):
        await recovery.call_controller({"operation": "start_operation"})

    async def invalid_connection(_socket: str):
        return FakeReader(b"[]\n"), FakeWriter()

    monkeypatch.setattr(recovery.asyncio, "open_unix_connection", invalid_connection)
    with pytest.raises(
        recovery.RecoveryControllerError, match="RECOVERY_CONTROLLER_INVALID_RESPONSE"
    ):
        await recovery.call_controller({"operation": "summary"})

    async def unavailable_connection(_socket: str):
        raise OSError("socket unavailable")

    monkeypatch.setattr(recovery.asyncio, "open_unix_connection", unavailable_connection)
    with pytest.raises(recovery.RecoveryControllerError, match="RECOVERY_CONTROLLER_UNAVAILABLE"):
        await recovery.call_controller({"operation": "summary"})

    controller_call = AsyncMock(return_value={"ok": True})
    monkeypatch.setattr(recovery, "call_controller", controller_call)
    assert await recovery.summary() == {"ok": True}
    assert await recovery.recovery_points() == {"ok": True}
    assert await recovery.jobs() == {"ok": True}
    assert await recovery.job("job-1") == {"ok": True}
    assert await recovery.start_operation("verify_backups") == {"ok": True}
    assert await recovery.stage_restore("RP-1") == {"ok": True}
    assert await recovery.validate_restore("job-1") == {"ok": True}
    assert [call.args[0] for call in controller_call.await_args_list] == [
        {"operation": "summary"},
        {"operation": "recovery_points"},
        {"operation": "jobs"},
        {"operation": "job", "jobId": "job-1"},
        {"operation": "start_operation", "name": "verify_backups"},
        {"operation": "stage_restore", "recoveryPointId": "RP-1"},
        {"operation": "validate_restore", "jobId": "job-1"},
    ]


def request_with_id() -> Request:
    return Request({"type": "http", "headers": [(b"x-request-id", b"request-1")]})


@pytest.mark.asyncio
async def test_recovery_router_covers_metadata_and_audited_mutations(monkeypatch):
    admin = SimpleNamespace(id=7)
    request = request_with_id()
    db = object()
    audit = AsyncMock()
    monkeypatch.setattr(recovery_router.audit_service, "record_event", audit)

    validate_route = next(
        route
        for route in recovery_router.router.routes
        if getattr(route, "path", "").endswith("/restores/{job_id}/validate")
    )
    assert validate_route.status_code == 202

    assert (
        recovery_router._map_error(recovery.RecoveryControllerError("INVALID_JOB")).status_code
        == 409
    )
    assert (
        recovery_router._map_error(recovery.RecoveryControllerError("SOCKET_DOWN")).status_code
        == 503
    )
    await recovery_router._audit(
        db, actor_id=admin.id, event="recovery_test", request=request, target="RP-1"
    )
    await recovery_router._audit(db, actor_id=admin.id, event="backup_test", request=request)
    assert audit.await_count == 2

    monkeypatch.setattr(recovery, "summary", AsyncMock(return_value={"status": "healthy"}))
    monkeypatch.setattr(recovery, "jobs", AsyncMock(return_value={"items": [], "totalCount": 0}))
    monkeypatch.setattr(
        recovery, "recovery_points", AsyncMock(return_value={"items": [], "totalCount": 0})
    )
    monkeypatch.setattr(recovery, "job", AsyncMock(return_value={"item": {"jobId": "job-1"}}))
    assert await recovery_router.backup_summary(admin) == {"status": "healthy"}
    assert await recovery_router.backup_jobs(admin) == {"items": [], "totalCount": 0}
    assert await recovery_router.list_recovery_points(admin) == {"items": [], "totalCount": 0}
    assert await recovery_router.backup_job("job-1", admin) == {"jobId": "job-1"}

    monkeypatch.setattr(recovery, "job", AsyncMock(return_value={"item": None}))
    with pytest.raises(HTTPException) as missing_job:
        await recovery_router.backup_job("missing", admin)
    assert missing_job.value.status_code == 404

    controller_error = recovery.RecoveryControllerError("RECOVERY_POINT_NOT_FOUND")
    monkeypatch.setattr(recovery, "summary", AsyncMock(side_effect=controller_error))
    with pytest.raises(HTTPException) as summary_error:
        await recovery_router.backup_summary(admin)
    assert summary_error.value.status_code == 409

    body = RecoveryOperationRequest(
        reason="A sufficiently detailed recovery reason", confirmation="RUN VERIFY BACKUPS"
    )
    monkeypatch.setattr(recovery, "start_operation", AsyncMock(return_value={"jobId": "job-2"}))
    audit.reset_mock()
    assert await recovery_router.start_backup_operation(
        "verify_backups", body, request, db, admin
    ) == {"jobId": "job-2"}
    assert audit.await_count == 1

    with pytest.raises(HTTPException) as bad_operation:
        await recovery_router.start_backup_operation("not_allowed", body, request, db, admin)  # type: ignore[arg-type]
    assert bad_operation.value.status_code == 422
    with pytest.raises(HTTPException) as bad_confirmation:
        await recovery_router.start_backup_operation(
            "verify_backups", body.model_copy(update={"confirmation": "WRONG"}), request, db, admin
        )
    assert bad_confirmation.value.status_code == 422
    monkeypatch.setattr(
        recovery,
        "start_operation",
        AsyncMock(side_effect=recovery.RecoveryControllerError("SOCKET_DOWN")),
    )
    with pytest.raises(HTTPException) as operation_error:
        await recovery_router.start_backup_operation("verify_backups", body, request, db, admin)
    assert operation_error.value.status_code == 503

    stage_body = StageRestoreRequest(
        reason="A sufficiently detailed recovery reason", confirmation="STAGE RESTORE RP-1"
    )
    monkeypatch.setattr(recovery, "stage_restore", AsyncMock(return_value={"jobId": "stage-1"}))
    assert await recovery_router.stage_recovery_point("RP-1", stage_body, request, db, admin) == {
        "jobId": "stage-1"
    }
    with pytest.raises(HTTPException) as stage_confirmation:
        await recovery_router.stage_recovery_point(
            "RP-1", stage_body.model_copy(update={"confirmation": "WRONG"}), request, db, admin
        )
    assert stage_confirmation.value.status_code == 422
    monkeypatch.setattr(
        recovery,
        "stage_restore",
        AsyncMock(side_effect=recovery.RecoveryControllerError("INVALID_RECOVERY_POINT")),
    )
    with pytest.raises(HTTPException) as stage_error:
        await recovery_router.stage_recovery_point("RP-1", stage_body, request, db, admin)
    assert stage_error.value.status_code == 409

    validate_body = RecoveryOperationRequest(
        reason="A sufficiently detailed recovery reason", confirmation="VALIDATE RESTORE"
    )
    monkeypatch.setattr(
        recovery,
        "validate_restore",
        AsyncMock(return_value={"jobId": "stage-1", "state": "validated"}),
    )
    assert await recovery_router.validate_staged_restore(
        "stage-1", validate_body, request, db, admin
    ) == {"jobId": "stage-1", "state": "validated"}
    with pytest.raises(HTTPException) as validate_confirmation:
        await recovery_router.validate_staged_restore(
            "stage-1",
            validate_body.model_copy(update={"confirmation": "WRONG"}),
            request,
            db,
            admin,
        )
    assert validate_confirmation.value.status_code == 422
    monkeypatch.setattr(
        recovery,
        "validate_restore",
        AsyncMock(side_effect=recovery.RecoveryControllerError("SOCKET_DOWN")),
    )
    with pytest.raises(HTTPException) as validate_error:
        await recovery_router.validate_staged_restore("stage-1", validate_body, request, db, admin)
    assert validate_error.value.status_code == 503

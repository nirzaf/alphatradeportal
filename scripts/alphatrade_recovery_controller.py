#!/usr/bin/env python3
"""Root-owned, fixed-operation recovery controller.

The controller is intentionally small and deny-by-default.  It accepts one
newline-delimited JSON message per Unix-socket connection, never accepts a
path or shell command, and exposes only sanitized metadata to the application.
"""

from __future__ import annotations

import heapq
import json
import os
import re
import socket
import struct
import subprocess
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


SOCKET_PATH = os.getenv(
    "RECOVERY_CONTROLLER_SOCKET", "/run/alphatrade/recovery-controller.sock"
)
STATUS_DIR = Path(os.getenv("BACKUP_STATUS_DIR", "/var/lib/ckc-backup"))
JOB_DIR = Path(os.getenv("RECOVERY_JOB_DIR", "/var/lib/ckc-backup/recovery-jobs"))
RECOVERY_DIR = STATUS_DIR / "recovery-points"
MAX_MESSAGE = 64 * 1024
MAX_FILE = 256 * 1024
MAX_RESPONSE = 256 * 1024
ID_PATTERN = re.compile(r"^RP-[0-9]{8}-[0-9]{6}$")
JOB_PATTERN = re.compile(r"^[a-f0-9-]{36}$")

SAFE_UNITS = {
    "sync_media": "alphatrade-media-backup.service",
    "reconcile_media": "alphatrade-media-reconcile.service",
    "verify_backups": "alphatrade-backup-verify.service",
    "archive_postgres": "alphatrade-postgres-archive.service",
    "sync_postgres_warm_copy": "alphatrade-postgres-warm-copy.service",
    "restore_drill": "alphatrade-backup-restore-drill.service",
}
ACTIVE_OPERATIONS: set[str] = set()
ACTIVE_OPERATIONS_LOCK = threading.Lock()


def now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def read_json(path: Path) -> dict[str, Any] | None:
    try:
        if path.stat().st_size > MAX_FILE:
            return None
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else None
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        return None


def write_json(path: Path, value: dict[str, Any]) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    temporary.write_text(
        json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    temporary.chmod(0o600)
    temporary.replace(path)


def safe_timestamp(value: object) -> float | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def status_report(filename: str, warning: int, critical: int) -> dict[str, Any]:
    payload = read_json(STATUS_DIR / filename)
    completed = payload.get("completedAt") if payload else None
    completed_epoch = safe_timestamp(completed)
    age = (
        max(0, int(time.time() - completed_epoch))
        if completed_epoch is not None
        else None
    )
    if not payload or payload.get("status") != "success" or age is None:
        level = "unknown"
    elif age > critical:
        level = "critical"
    elif age > warning:
        level = "degraded"
    else:
        level = "healthy"
    return {
        "name": filename.removesuffix(".json"),
        "status": level,
        "completedAt": completed,
        "ageSeconds": age,
        "warningAfterSeconds": warning,
        "criticalAfterSeconds": critical,
    }


def storage_status_reports() -> list[dict[str, Any]]:
    payload = read_json(STATUS_DIR / "storage-health.json")
    if not payload:
        return []
    checked_at = payload.get("checkedAt")
    checked_epoch = safe_timestamp(checked_at)
    age = (
        max(0, int(time.time() - checked_epoch)) if checked_epoch is not None else None
    )
    reports: list[dict[str, Any]] = []
    for name, key in (("root-disk", "rootDisk"), ("ci-docker-cache", "ciCache")):
        component = payload.get(key)
        status = component.get("status") if isinstance(component, dict) else "unknown"
        if (
            status not in {"healthy", "degraded", "critical"}
            or age is None
            or age > 1_800
        ):
            status = "unknown"
        reports.append(
            {
                "name": name,
                "status": status,
                "completedAt": checked_at,
                "ageSeconds": age,
                "warningAfterSeconds": 900,
                "criticalAfterSeconds": 1_800,
            }
        )
    return reports


def summary() -> dict[str, Any]:
    checks = [
        status_report("postgres-last-success.json", 7_200, 14_400),
        status_report("rustfs-last-success.json", 1_800, 3_600),
        status_report("verification-last-success.json", 86_400, 172_800),
        status_report("media-reference-last-success.json", 86_400, 172_800),
    ]
    checks.extend(storage_status_reports())
    levels = {item["status"] for item in checks}
    overall = (
        "critical"
        if "critical" in levels
        else "unknown"
        if "unknown" in levels
        else "degraded"
        if "degraded" in levels
        else "healthy"
    )
    quarantine = read_json(STATUS_DIR / "recovery-quarantine.json")
    return {
        "status": overall,
        "checkedAt": now(),
        "recoveryQuarantine": bool(quarantine and quarantine.get("state") == "active"),
        "checks": checks,
        "rpo": {"databaseArchiveSeconds": 14_400, "recentMediaSeconds": 3_600},
        "rto": {"stagedRestore": "operator-validated"},
    }


def recovery_points() -> list[dict[str, Any]]:
    points: list[dict[str, Any]] = []
    if RECOVERY_DIR.exists():
        for path in sorted(RECOVERY_DIR.glob("RP-*.json"), reverse=True)[:50]:
            payload = read_json(path)
            if (
                payload
                and isinstance(payload.get("recoveryPointId"), str)
                and ID_PATTERN.fullmatch(payload["recoveryPointId"])
            ):
                points.append(payload)
    return points


def jobs() -> list[dict[str, Any]]:
    values: list[dict[str, Any]] = []
    if JOB_DIR.exists():

        def last_modified(path: Path) -> tuple[int, str]:
            try:
                return path.stat().st_mtime_ns, path.name
            except OSError:
                # A job may disappear between listing and inspection.
                return -1, path.name

        # Job IDs are random UUIDs, so their names do not indicate recency.
        # Keep the response bounded while selecting recently updated jobs.
        paths = (
            path for path in JOB_DIR.glob("*.json") if JOB_PATTERN.fullmatch(path.stem)
        )
        for path in heapq.nlargest(50, paths, key=last_modified):
            payload = read_json(path)
            if (
                payload
                and isinstance(payload.get("jobId"), str)
                and JOB_PATTERN.fullmatch(payload["jobId"])
            ):
                values.append(payload)
    return values


def update_job(job_id: str, **changes: Any) -> None:
    path = JOB_DIR / f"{job_id}.json"
    payload = read_json(path) or {"jobId": job_id}
    payload.update(changes, updatedAt=now())
    write_json(path, payload)


def run_unit(job_id: str, operation: str) -> None:
    unit = SAFE_UNITS[operation]
    try:
        completed = subprocess.run(
            ["/usr/bin/systemctl", "start", unit],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=86_400,
        )
        if completed.returncode == 0:
            update_job(job_id, state="completed", finishedAt=now(), exitCode=0)
        else:
            update_job(
                job_id,
                state="failed",
                finishedAt=now(),
                exitCode=completed.returncode,
                failure="fixed host operation failed",
            )
    except (OSError, subprocess.TimeoutExpired) as exc:
        update_job(job_id, state="failed", finishedAt=now(), failure=type(exc).__name__)
    finally:
        with ACTIVE_OPERATIONS_LOCK:
            ACTIVE_OPERATIONS.discard(operation)


def start_operation(operation: str) -> dict[str, Any]:
    if operation not in SAFE_UNITS:
        return {"ok": False, "error": "OPERATION_NOT_ALLOWED"}
    with ACTIVE_OPERATIONS_LOCK:
        if operation in ACTIVE_OPERATIONS:
            return {"ok": False, "error": "OPERATION_ALREADY_RUNNING"}
        ACTIVE_OPERATIONS.add(operation)
    job_id = str(uuid.uuid4())
    try:
        write_json(
            JOB_DIR / f"{job_id}.json",
            {
                "jobId": job_id,
                "operation": operation,
                "state": "requested",
                "requestedAt": now(),
            },
        )
    except OSError:
        with ACTIVE_OPERATIONS_LOCK:
            ACTIVE_OPERATIONS.discard(operation)
        raise
    update_job(job_id, state="running", startedAt=now())
    thread = threading.Thread(target=run_unit, args=(job_id, operation), daemon=True)
    thread.start()
    return {"ok": True, "jobId": job_id, "state": "running"}


def stage_restore(recovery_point_id: str) -> dict[str, Any]:
    if not ID_PATTERN.fullmatch(recovery_point_id):
        return {"ok": False, "error": "INVALID_RECOVERY_POINT"}
    point = next(
        (
            item
            for item in recovery_points()
            if item.get("recoveryPointId") == recovery_point_id
        ),
        None,
    )
    if point is None:
        return {"ok": False, "error": "RECOVERY_POINT_NOT_FOUND"}
    if point.get("status") != "verified":
        return {"ok": False, "error": "RECOVERY_POINT_NOT_VERIFIED"}
    job_id = str(uuid.uuid4())
    write_json(
        JOB_DIR / f"{job_id}.json",
        {
            "jobId": job_id,
            "operation": "stage_restore",
            "recoveryPointId": recovery_point_id,
            "state": "staged",
            "requestedAt": now(),
            "metadataOnly": True,
            "message": "Recovery point staged for operator validation; production was not modified.",
        },
    )
    return {"ok": True, "jobId": job_id, "state": "staged", "metadataOnly": True}


def validate_restore(job_id: str) -> dict[str, Any]:
    if not JOB_PATTERN.fullmatch(job_id):
        return {"ok": False, "error": "INVALID_JOB"}
    job = read_json(JOB_DIR / f"{job_id}.json")
    if not job or job.get("operation") != "stage_restore":
        return {"ok": False, "error": "STAGE_JOB_NOT_FOUND"}
    if job.get("state") not in {"staged", "validated"}:
        return {"ok": False, "error": "STAGE_JOB_NOT_READY"}
    update_job(
        job_id,
        state="validated",
        validatedAt=now(),
        validation={
            "database": "metadata-ready",
            "media": "manifest-ready",
            "productionModified": False,
        },
    )
    return {
        "ok": True,
        "jobId": job_id,
        "state": "validated",
        "productionModified": False,
    }


def handle(message: dict[str, Any]) -> dict[str, Any]:
    operation = message.get("operation")
    if operation == "summary":
        return summary()
    if operation == "recovery_points":
        return {"items": recovery_points(), "totalCount": len(recovery_points())}
    if operation == "jobs":
        return {"items": jobs(), "totalCount": len(jobs())}
    if operation == "job":
        job_id = message.get("jobId")
        return {
            "item": next((item for item in jobs() if item.get("jobId") == job_id), None)
        }
    if operation == "start_operation":
        return start_operation(str(message.get("name", "")))
    if operation == "stage_restore":
        return stage_restore(str(message.get("recoveryPointId", "")))
    if operation == "validate_restore":
        return validate_restore(str(message.get("jobId", "")))
    return {"ok": False, "error": "OPERATION_NOT_ALLOWED"}


def authorized_peer(connection: socket.socket) -> bool:
    peer_credentials_option = getattr(socket, "SO_PEERCRED", None)
    if not isinstance(peer_credentials_option, int):
        return False
    try:
        _pid, uid, gid = struct.unpack(
            "3i",
            connection.getsockopt(
                socket.SOL_SOCKET, peer_credentials_option, struct.calcsize("3i")
            ),
        )
        allowed_uid = int(os.getenv("RECOVERY_CONTROLLER_CLIENT_UID", str(os.getuid())))
        allowed_gid = int(os.getenv("RECOVERY_CONTROLLER_GROUP_GID", "999"))
        return uid == allowed_uid or uid == 0 or gid == allowed_gid
    except (OSError, ValueError, struct.error):
        return False


def serve() -> None:
    socket_path = Path(SOCKET_PATH)
    socket_path.parent.mkdir(mode=0o750, parents=True, exist_ok=True)
    try:
        socket_path.unlink()
    except FileNotFoundError:
        pass
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as server:
        server.bind(str(socket_path))
        os.chmod(socket_path, 0o660)
        try:
            os.chown(
                socket_path, 0, int(os.getenv("RECOVERY_CONTROLLER_GROUP_GID", "999"))
            )
        except (OSError, ValueError):
            # A missing host group is a fail-closed deployment error; the
            # socket remains root-only rather than becoming world-writable.
            pass
        server.listen(16)
        while True:
            connection, _ = server.accept()
            with connection:
                if not authorized_peer(connection):
                    continue
                data = connection.recv(MAX_MESSAGE + 1)
                if len(data) > MAX_MESSAGE:
                    continue
                try:
                    message = json.loads(data.decode("utf-8"))
                    response = (
                        handle(message)
                        if isinstance(message, dict)
                        else {"ok": False, "error": "INVALID_MESSAGE"}
                    )
                except (UnicodeDecodeError, ValueError, TypeError, KeyError):
                    response = {"ok": False, "error": "INVALID_MESSAGE"}
                encoded = (json.dumps(response, separators=(",", ":")) + "\n").encode(
                    "utf-8"
                )
                if len(encoded) > MAX_RESPONSE:
                    encoded = b'{"ok":false,"error":"RESPONSE_TOO_LARGE"}\n'
                connection.sendall(encoded)


if __name__ == "__main__":
    serve()

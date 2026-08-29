#!/usr/bin/env python3
"""Create a paired, metadata-only recovery point from verified backup status.

This file deliberately contains no credentials or provider paths.  A recovery
point is written only when the database archive, media copy, and both
verification reports are successful.  The controller exposes the resulting
metadata, never the backup files themselves.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


STATUS_NAMES = (
    "postgres-last-success.json",
    "rustfs-last-success.json",
    "verification-last-success.json",
    "media-reference-last-success.json",
)
SAFE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$")


def read_json(path: Path) -> dict[str, Any] | None:
    try:
        if path.stat().st_size > 256 * 1024:
            return None
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else None
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        return None


def checksum(value: object) -> str:
    encoded = json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=True
    ).encode()
    return hashlib.sha256(encoded).hexdigest()


def timestamp(value: object) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(
            timezone.utc
        )
    except ValueError:
        return None


def main() -> int:
    status_dir = Path(os.getenv("BACKUP_STATUS_DIR", "/var/lib/ckc-backup"))
    recovery_dir = status_dir / "recovery-points"
    recovery_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    reports = {name: read_json(status_dir / name) for name in STATUS_NAMES}
    if any(
        not report or report.get("status") != "success" for report in reports.values()
    ):
        print(
            json.dumps(
                {"status": "not_ready", "reason": "required_backup_reports_missing"}
            )
        )
        return 2

    completed = [
        timestamp(report.get("completedAt")) for report in reports.values() if report
    ]
    completed = [value for value in completed if value is not None]
    if len(completed) != len(STATUS_NAMES):
        print(
            json.dumps(
                {"status": "not_ready", "reason": "invalid_completion_timestamp"}
            )
        )
        return 2

    latest = max(completed)
    recovery_id = f"RP-{latest.strftime('%Y%m%d-%H%M%S')}"
    if not SAFE_ID.fullmatch(recovery_id):
        raise SystemExit("invalid recovery point id")

    postgres = reports["postgres-last-success.json"] or {}
    media = reports["rustfs-last-success.json"] or {}
    verification = reports["verification-last-success.json"] or {}
    references = reports["media-reference-last-success.json"] or {}
    release_sha = os.getenv("RELEASE_SHA", "unknown")
    deployed_file = Path(os.getenv("DEPLOYED_COMMIT_FILE", "/opt/ckc/.deployed-commit"))
    try:
        deployed_sha = deployed_file.read_text(encoding="utf-8").strip()
        if deployed_sha:
            release_sha = deployed_sha
    except OSError:
        pass

    payload: dict[str, Any] = {
        "schemaVersion": 1,
        "recoveryPointId": recovery_id,
        "status": "verified",
        "createdAt": latest.isoformat().replace("+00:00", "Z"),
        "database": {
            "completedAt": postgres.get("completedAt"),
            "checksum": postgres.get("sha256"),
            "archiveAvailable": postgres.get("archiveAvailable") is True
            or bool(postgres.get("archive")),
            "migrationHead": postgres.get("migrationHead"),
        },
        "media": {
            "completedAt": media.get("completedAt"),
            "manifestChecksum": media.get("manifestSha256"),
            "objectCount": media.get("destinationObjects"),
            "bytes": media.get("destinationBytes"),
            "appendPreserving": media.get("appendPreserving") is True,
            "syncWatermark": media.get("completedAt"),
        },
        "verification": {
            "backupCompletedAt": verification.get("completedAt"),
            "mediaReferencesCompletedAt": references.get("completedAt"),
            "backupMode": verification.get("mode"),
            "mediaReferencesStatus": references.get("status"),
        },
        "applicationReleaseSha": release_sha,
        "checksums": {
            "databaseMetadata": checksum(postgres),
            "mediaMetadata": checksum(media),
        },
    }
    if not payload["database"]["checksum"] or not payload["media"]["manifestChecksum"]:
        payload["status"] = "incomplete"
        payload["verification"]["reason"] = (
            "database_or_media_manifest_checksum_missing"
        )

    output = recovery_dir / f"{recovery_id}.json"
    temporary = output.with_suffix(".json.tmp")
    temporary.write_text(
        json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    temporary.chmod(0o600)
    temporary.replace(output)
    print(json.dumps({"status": payload["status"], "recoveryPointId": recovery_id}))
    return 0 if payload["status"] == "verified" else 2


if __name__ == "__main__":
    raise SystemExit(main())

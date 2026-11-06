#!/usr/bin/env python3
"""Create a paired, metadata-only recovery point from verified backup status.

This file deliberately contains no credentials or provider paths.  A recovery
point is written only when the database archive, media copy, and both
verification reports are successful.  The controller exposes the resulting
metadata, never the backup files themselves.
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


STATUS_NAMES = (
    "postgres-last-success.json",
    "rustfs-last-success.json",
    "verification-last-success.json",
    "media-reference-last-success.json",
)
REPORT_MAX_AGES = {
    "postgres-last-success.json": ("POSTGRES_BACKUP_MAX_AGE_SECONDS", 5400),
    "rustfs-last-success.json": ("RUSTFS_BACKUP_MAX_AGE_SECONDS", 1800),
    "verification-last-success.json": ("BACKUP_VERIFICATION_MAX_AGE_SECONDS", 90000),
    "media-reference-last-success.json": ("MEDIA_REFERENCE_MAX_AGE_SECONDS", 90000),
}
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
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.utcoffset() is None:
            return None
        return parsed.astimezone(timezone.utc)
    except ValueError:
        return None


def write_recovery_point(output: Path, payload: dict[str, Any]) -> None:
    with tempfile.NamedTemporaryFile(
        mode="w",
        encoding="utf-8",
        dir=output.parent,
        prefix=f".{output.name}.",
        suffix=".tmp",
        delete=False,
    ) as temporary:
        temporary_path = Path(temporary.name)
        temporary.write(json.dumps(payload, indent=2, sort_keys=True) + "\n")
    temporary_path.chmod(0o600)
    temporary_path.replace(output)


def main() -> int:
    status_dir = Path(os.getenv("BACKUP_STATUS_DIR", "/var/lib/ckc-backup"))
    recovery_dir = status_dir / "recovery-points"
    status_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    checkpoint_lock = None
    if os.getenv("RECOVERY_POINT_CHECKPOINT_LOCKED") != "1":
        checkpoint_lock = (status_dir / "recovery-point.lock").open(
            "a", encoding="utf-8"
        )
        try:
            fcntl.flock(checkpoint_lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            checkpoint_lock.close()
            print(
                json.dumps(
                    {
                        "status": "deferred",
                        "reason": "release_checkpoint_in_progress",
                    }
                )
            )
            return 0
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

    release_sha = os.getenv("RELEASE_SHA", "")
    not_before_value = os.getenv("RECOVERY_POINT_NOT_BEFORE")
    release_checkpoint = bool(release_sha or not_before_value)
    if release_checkpoint and (not release_sha or not not_before_value):
        print(
            json.dumps(
                {
                    "status": "not_ready",
                    "reason": "release_checkpoint_identity_required",
                }
            )
        )
        return 2
    if not_before_value:
        not_before = timestamp(not_before_value)
        if not_before is None:
            print(
                json.dumps(
                    {"status": "not_ready", "reason": "invalid_not_before_timestamp"}
                )
            )
            return 2
        if any(value < not_before for value in completed):
            print(
                json.dumps(
                    {"status": "not_ready", "reason": "backup_report_predates_release"}
                )
            )
            return 2

    now = datetime.now(timezone.utc)
    for name, report in reports.items():
        if report is None:
            print(
                json.dumps(
                    {
                        "status": "not_ready",
                        "reason": "required_backup_reports_missing",
                        "report": name,
                    }
                )
            )
            return 2
        completed_at = timestamp(
            report.get("completedAt") or report.get("completed_at")
        )
        if completed_at is None:
            print(
                json.dumps(
                    {
                        "status": "not_ready",
                        "reason": "invalid_completion_timestamp",
                        "report": name,
                    }
                )
            )
            return 2
        env_name, default_max_age = REPORT_MAX_AGES[name]
        max_age = int(os.getenv(env_name, str(default_max_age)))
        age_seconds = (now - completed_at).total_seconds()
        if age_seconds < 0 or age_seconds > max_age:
            print(
                json.dumps(
                    {
                        "status": "not_ready",
                        "reason": "required_backup_report_stale",
                        "report": name,
                    }
                )
            )
            return 2

    postgres = reports["postgres-last-success.json"] or {}
    media = reports["rustfs-last-success.json"] or {}
    verification = reports["verification-last-success.json"] or {}
    references = reports["media-reference-last-success.json"] or {}
    if release_checkpoint:
        postgres_completed = timestamp(postgres.get("completedAt"))
        media_completed = timestamp(media.get("completedAt"))
        backup_verified = timestamp(verification.get("completedAt"))
        references_verified = timestamp(references.get("completedAt"))
        if (
            postgres_completed is None
            or media_completed is None
            or backup_verified is None
            or references_verified is None
            or backup_verified < max(postgres_completed, media_completed)
            or references_verified < backup_verified
        ):
            print(
                json.dumps(
                    {"status": "not_ready", "reason": "release_report_order_invalid"}
                )
            )
            return 2
        manifest_checksum = media.get("manifestSha256")
        if (
            not isinstance(manifest_checksum, str)
            or not re.fullmatch(r"[0-9a-f]{64}", manifest_checksum)
            or verification.get("manifestSha256") != manifest_checksum
            or references.get("manifestSha256") != manifest_checksum
        ):
            print(
                json.dumps(
                    {"status": "not_ready", "reason": "release_media_lineage_mismatch"}
                )
            )
            return 2

    latest = max(completed)
    recovery_id = f"RP-{latest.strftime('%Y%m%d-%H%M%S')}"
    if not SAFE_ID.fullmatch(recovery_id):
        raise SystemExit("invalid recovery point id")

    deployed_file = Path(os.getenv("DEPLOYED_COMMIT_FILE", "/opt/ckc/.deployed-commit"))
    deployed_sha = ""
    try:
        deployed_sha = deployed_file.read_text(encoding="utf-8").strip()
        if release_sha and deployed_sha != release_sha:
            print(
                json.dumps(
                    {"status": "not_ready", "reason": "deployed_release_sha_mismatch"}
                )
            )
            return 2
        if deployed_sha:
            release_sha = deployed_sha
    except OSError:
        if release_checkpoint:
            print(
                json.dumps(
                    {"status": "not_ready", "reason": "deployed_release_sha_missing"}
                )
            )
            return 2
    if not re.fullmatch(r"[0-9a-f]{40}", release_sha):
        print(
            json.dumps(
                {"status": "not_ready", "reason": "deployed_release_sha_missing"}
            )
        )
        return 2

    payload: dict[str, Any] = {
        "schemaVersion": 2,
        "recoveryPointId": recovery_id,
        "evidenceScope": "release_checkpoint"
        if release_checkpoint
        else "routine_backup",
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
            "manifestSha256": verification.get("manifestSha256"),
            "mediaReferencesManifestSha256": references.get("manifestSha256"),
        },
        "applicationReleaseSha": release_sha,
        "checksums": {
            "databaseMetadata": checksum(postgres),
            "mediaMetadata": checksum(media),
        },
    }
    database_checksum = payload["database"]["checksum"]
    media_checksum = payload["media"]["manifestChecksum"]
    valid_database_checksum = (
        isinstance(database_checksum, str)
        and re.fullmatch(r"[0-9a-f]{64}", database_checksum) is not None
    )
    valid_media_checksum = (
        isinstance(media_checksum, str)
        and re.fullmatch(r"[0-9a-f]{64}", media_checksum) is not None
    )
    if not valid_database_checksum or not valid_media_checksum:
        payload["status"] = "incomplete"
        payload["verification"]["reason"] = (
            "database_or_media_manifest_checksum_missing_or_invalid"
        )

    output = recovery_dir / f"{recovery_id}.json"
    if output.is_symlink():
        print(
            json.dumps({"status": "not_ready", "reason": "recovery_point_id_collision"})
        )
        return 2
    if output.exists():
        previous = read_json(output)
        if previous == payload:
            print(
                json.dumps(
                    {
                        "status": payload["status"],
                        "recoveryPointId": recovery_id,
                        "unchanged": True,
                    }
                )
            )
            if checkpoint_lock is not None:
                checkpoint_lock.close()
            return 0 if payload["status"] == "verified" else 2
        print(
            json.dumps({"status": "not_ready", "reason": "recovery_point_id_collision"})
        )
        return 2
    write_recovery_point(output, payload)
    # Recovery Point metadata is operational history. Keep every prior record;
    # artifact retention is managed independently by the backup system.
    print(json.dumps({"status": payload["status"], "recoveryPointId": recovery_id}))
    if checkpoint_lock is not None:
        checkpoint_lock.close()
    return 0 if payload["status"] == "verified" else 2


if __name__ == "__main__":
    raise SystemExit(main())

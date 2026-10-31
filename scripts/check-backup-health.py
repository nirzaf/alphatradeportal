#!/usr/bin/env python3
"""Fail when required backup status files are stale or unsuccessful."""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path


def main() -> int:
    root = Path(os.getenv("BACKUP_STATUS_DIR", "/var/lib/ckc-backup"))
    now = datetime.now(timezone.utc)
    checks = {
        "postgres-last-success.json": int(
            os.getenv("POSTGRES_BACKUP_MAX_AGE_SECONDS", "5400")
        ),
        "rustfs-last-success.json": int(
            os.getenv("RUSTFS_BACKUP_MAX_AGE_SECONDS", "1800")
        ),
        "verification-last-success.json": int(
            os.getenv("BACKUP_VERIFICATION_MAX_AGE_SECONDS", "90000")
        ),
        "media-reference-last-success.json": int(
            os.getenv("MEDIA_REFERENCE_MAX_AGE_SECONDS", "90000")
        ),
    }
    failures: list[str] = []
    report: dict[str, object] = {
        "status": "success",
        "checkedAt": now.isoformat(),
        "checks": {},
    }
    for filename, max_age in checks.items():
        path = root / filename
        item: dict[str, object] = {"path": str(path), "maxAgeSeconds": max_age}
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            completed = payload.get("completedAt") or payload.get("completed_at")
            timestamp = datetime.fromisoformat(str(completed).replace("Z", "+00:00"))
            if timestamp.utcoffset() is None:
                raise ValueError("completion timestamp must include a timezone")
            age_seconds = (now - timestamp.astimezone(timezone.utc)).total_seconds()
            age = int(age_seconds)
            item.update({"status": payload.get("status"), "ageSeconds": age})
            if (
                payload.get("status") != "success"
                or age_seconds < 0
                or age_seconds > max_age
            ):
                failures.append(filename)
            if filename == "rustfs-last-success.json" and not all(
                isinstance(payload.get(key), int) and payload[key] >= 0
                for key in (
                    "claimsSourceObjects",
                    "claimsSourceBytes",
                    "claimsDestinationObjects",
                    "claimsDestinationBytes",
                )
            ):
                item["claimsCoverage"] = "missing"
                failures.append(filename)
            if filename == "rustfs-last-success.json":
                manifest_checksum = payload.get("manifestSha256")
                manifest_object_count = payload.get("manifestObjectCount")
                valid_manifest_checksum = (
                    isinstance(manifest_checksum, str)
                    and re.fullmatch(r"[0-9a-f]{64}", manifest_checksum) is not None
                )
                valid_manifest_object_count = (
                    isinstance(manifest_object_count, int)
                    and not isinstance(manifest_object_count, bool)
                    and manifest_object_count >= 0
                )
                if not valid_manifest_checksum or not valid_manifest_object_count:
                    item["manifest"] = "missing_or_invalid"
                    if filename not in failures:
                        failures.append(filename)
        except (OSError, ValueError, TypeError, json.JSONDecodeError) as exc:
            item.update({"status": "missing_or_invalid", "error": type(exc).__name__})
            failures.append(filename)
        report["checks"][filename] = item  # type: ignore[index]
    if failures:
        report["status"] = "failed"
        report["failures"] = failures
    print(json.dumps(report, indent=2))
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())

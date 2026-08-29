#!/usr/bin/env python3
"""Write bounded storage health metadata and alert only on state transitions."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

STATUS_PATH = Path(
    os.getenv("STORAGE_HEALTH_STATUS", "/var/lib/ckc-backup/storage-health.json")
)
DIND_CONTAINER = os.getenv("CI_DIND_CONTAINER", "alphatrade-runners-ci-dind-1")
ALERT_SCRIPT = os.getenv(
    "STORAGE_ALERT_SCRIPT", "/opt/ckc/scripts/send-storage-alert.py"
)
MAX_STATUS_SIZE = 64 * 1024
LEVEL_ORDER = {"healthy": 0, "warning": 1, "unknown": 2, "critical": 3, "emergency": 4}


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def parse_size(value: str) -> int:
    match = re.fullmatch(
        r"\s*([0-9]+(?:\.[0-9]+)?)\s*([kmgtpe]?i?b)\s*", value, re.IGNORECASE
    )
    if not match:
        raise ValueError("unsupported size")
    number = float(match.group(1))
    unit = match.group(2).lower()
    base = 1024 if "i" in unit else 1000
    exponent = {
        "b": 0,
        "kb": 1,
        "kib": 1,
        "mb": 2,
        "mib": 2,
        "gb": 3,
        "gib": 3,
        "tb": 4,
        "tib": 4,
        "pb": 5,
        "pib": 5,
        "eb": 6,
        "eib": 6,
    }[unit]
    return int(number * (base**exponent))


def classify(value: float, warning: float, critical: float, emergency: float) -> str:
    if value >= emergency:
        return "emergency"
    if value >= critical:
        return "critical"
    if value >= warning:
        return "warning"
    return "healthy"


def api_status(level: str) -> str:
    return {
        "healthy": "healthy",
        "warning": "degraded",
        "critical": "critical",
        "emergency": "critical",
    }.get(level, "unknown")


def human_bytes(value: int) -> str:
    scaled_value = float(value)
    for unit in ("B", "KiB", "MiB", "GiB", "TiB"):
        if scaled_value < 1024 or unit == "TiB":
            return (
                f"{scaled_value:.1f} {unit}"
                if unit != "B"
                else f"{int(scaled_value)} B"
            )
        scaled_value /= 1024
    return "Unavailable"


def root_disk() -> dict[str, Any]:
    usage = shutil.disk_usage("/")
    percent = round((usage.used / usage.total) * 100, 1)
    level = classify(percent, 70, 80, 90)
    return {
        "status": api_status(level),
        "level": level,
        "usedPercent": percent,
        "availableBytes": usage.free,
        "warningPercent": 70,
        "criticalPercent": 80,
        "emergencyPercent": 90,
    }


def ci_cache() -> dict[str, Any]:
    try:
        completed = subprocess.run(
            [
                "docker",
                "exec",
                DIND_CONTAINER,
                "docker",
                "system",
                "df",
                "--format",
                "{{json .}}",
            ],
            check=True,
            capture_output=True,
            text=True,
            timeout=30,
        )
        total = 0
        for line in completed.stdout.splitlines():
            row = json.loads(line)
            if row.get("Type") in {"Images", "Build Cache"}:
                total += parse_size(str(row.get("Size", "0B")))
        gib = total / (1024**3)
        level = classify(gib, 20, 30, 40)
        return {
            "status": api_status(level),
            "level": level,
            "sizeBytes": total,
            "warningBytes": 20 * 1024**3,
            "criticalBytes": 30 * 1024**3,
            "emergencyBytes": 40 * 1024**3,
        }
    except (
        OSError,
        subprocess.SubprocessError,
        ValueError,
        json.JSONDecodeError,
        TypeError,
    ):
        return {
            "status": "unknown",
            "level": "unknown",
            "sizeBytes": None,
            "warningBytes": 20 * 1024**3,
            "criticalBytes": 30 * 1024**3,
            "emergencyBytes": 40 * 1024**3,
        }


def read_previous() -> dict[str, Any]:
    try:
        if STATUS_PATH.stat().st_size > MAX_STATUS_SIZE:
            return {}
        value = json.loads(STATUS_PATH.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        return {}


def write_atomic(value: dict[str, Any]) -> None:
    STATUS_PATH.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    temporary = STATUS_PATH.with_name(f".{STATUS_PATH.name}.{uuid.uuid4().hex}.tmp")
    temporary.write_text(
        json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    temporary.chmod(0o600)
    temporary.replace(STATUS_PATH)


def overall_level(parts: list[dict[str, Any]]) -> str:
    return max(
        (str(item.get("level", "unknown")) for item in parts),
        key=lambda value: LEVEL_ORDER.get(value, 1),
    )


def alert_payload(report: dict[str, Any], previous_level: str | None) -> dict[str, str]:
    level = str(report["level"])
    root = report["rootDisk"]
    cache = report["ciCache"]
    action = (
        "No action is required; storage health has recovered."
        if level == "healthy"
        else "Review Backup & Recovery and the host storage-maintenance service."
    )
    return {
        "level": level,
        "previousLevel": previous_level or "unknown",
        "rootDiskUsage": f"{root['usedPercent']}%"
        if root.get("usedPercent") is not None
        else "Unavailable",
        "diskAvailable": human_bytes(int(root["availableBytes"]))
        if root.get("availableBytes") is not None
        else "Unavailable",
        "ciCacheUsage": human_bytes(int(cache["sizeBytes"]))
        if cache.get("sizeBytes") is not None
        else "Unavailable",
        "checkedAt": str(report["checkedAt"]),
        "recommendedAction": action,
        "deliveryKey": f"storage-alert:{level}:{int(time.time())}",
    }


def send_alert(payload: dict[str, str]) -> bool:
    try:
        completed = subprocess.run(
            ["python3", ALERT_SCRIPT],
            input=json.dumps(payload),
            text=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
            timeout=45,
        )
        return completed.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def main() -> int:
    previous = read_previous()
    disk = root_disk()
    cache = ci_cache()
    level = overall_level([disk, cache])
    report: dict[str, Any] = {
        "schemaVersion": 1,
        "status": api_status(level),
        "level": level,
        "checkedAt": utc_now(),
        "rootDisk": disk,
        "ciCache": cache,
        "lastNotifiedLevel": previous.get("lastNotifiedLevel"),
    }
    last_notified = previous.get("lastNotifiedLevel")
    should_alert = level != last_notified and not (
        last_notified is None and level == "healthy"
    )
    if should_alert and send_alert(
        alert_payload(report, str(last_notified) if last_notified else None)
    ):
        report["lastNotifiedLevel"] = level
        report["lastNotificationAt"] = report["checkedAt"]
    elif last_notified is None and level == "healthy":
        report["lastNotifiedLevel"] = "healthy"
    write_atomic(report)
    print(
        json.dumps(
            {"status": report["status"], "level": level, "alertAttempted": should_alert}
        )
    )
    return 0 if level != "unknown" else 1


if __name__ == "__main__":
    raise SystemExit(main())

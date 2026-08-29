#!/usr/bin/env python3
"""Deliver a storage-health transition through AlphaTrade's existing mail boundary."""

from __future__ import annotations

import base64
import json
import os
import subprocess
import sys

MAX_INPUT = 64 * 1024
APP_CONTAINER = os.getenv("ALPHATRADE_APP_CONTAINER", "alphatrade-app")

INNER_SCRIPT = r"""
import base64, json, os, urllib.request
data = json.loads(base64.b64decode(os.environ["ALERT_DATA_B64"]).decode("utf-8"))
recipient = (os.environ.get("STORAGE_ALERT_EMAIL") or os.environ.get("FEEDBACK_NOTIFICATION_EMAIL") or "").strip()
token = (os.environ.get("INTERNAL_MAIL_TOKEN") or "").strip()
if not recipient or "@" not in recipient or not token:
    raise SystemExit(3)
portal = (os.environ.get("SUPER_ADMIN_BASE_URL") or "https://superadmin.alphatradecentre.com").rstrip("/")
payload = {
    "template": "system-alert",
    "to": recipient,
    "data": {
        "name": "Operations Team",
        "severity": data.get("level", "unknown"),
        "rootDiskUsage": data.get("rootDiskUsage", "Unavailable"),
        "diskAvailable": data.get("diskAvailable", "Unavailable"),
        "ciCacheUsage": data.get("ciCacheUsage", "Unavailable"),
        "checkedAt": data.get("checkedAt", "Unavailable"),
        "recommendedAction": data.get("recommendedAction", "Review Backup & Recovery in the Super Admin Portal."),
        "url": portal + "/?section=recovery",
    },
}
request = urllib.request.Request(
    "http://auth-service:3000/internal/mail/send",
    data=json.dumps(payload).encode("utf-8"),
    headers={
        "content-type": "application/json",
        "x-internal-mail-token": token,
        "x-delivery-key": str(data.get("deliveryKey", "storage-alert"))[:180],
    },
    method="POST",
)
with urllib.request.urlopen(request, timeout=15) as response:
    if response.status < 200 or response.status >= 300:
        raise SystemExit(4)
"""


def main() -> int:
    raw = sys.stdin.buffer.read(MAX_INPUT + 1)
    if not raw or len(raw) > MAX_INPUT:
        return 2
    try:
        value = json.loads(raw)
    except json.JSONDecodeError:
        return 2
    if not isinstance(value, dict):
        return 2
    encoded = base64.b64encode(
        json.dumps(value, separators=(",", ":")).encode()
    ).decode()
    completed = subprocess.run(
        [
            "docker",
            "exec",
            "-e",
            f"ALERT_DATA_B64={encoded}",
            APP_CONTAINER,
            "python",
            "-c",
            INNER_SCRIPT,
        ],
        check=False,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=30,
    )
    return 0 if completed.returncode == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())

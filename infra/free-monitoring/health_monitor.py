#!/usr/bin/env python3
"""Free, self-hosted AlphaTrade health monitor.

The monitor intentionally uses only Python's standard library. It emits
structured JSON to stdout so the existing Vector -> Loki -> Grafana pipeline
can retain and display the results without a paid external monitoring service.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from time import monotonic


@dataclass(frozen=True)
class Target:
    name: str
    url: str
    host: str | None = None


def _as_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _base_url(base_domain: str, subdomain: str, public: bool) -> str:
    host = f"{subdomain}.{base_domain}" if subdomain else base_domain
    return f"https://{host}" if public else "http://nginx"


def default_targets(base_domain: str, public: bool) -> list[Target]:
    """Build safe defaults for local Compose or production edge checks."""
    if public:
        return [
            Target("buyer", f"{_base_url(base_domain, '', True)}/"),
            Target("admin", f"{_base_url(base_domain, 'admin', True)}/"),
            Target("superadmin", f"{_base_url(base_domain, 'superadmin', True)}/"),
            Target("api-ready", f"{_base_url(base_domain, 'api', True)}/api/v1/health/ready"),
            Target("auth-jwks", f"{_base_url(base_domain, 'api', True)}/api/auth/jwks"),
        ]

    return [
        Target("buyer", "http://nginx/", base_domain),
        Target("admin", "http://nginx/", f"admin.{base_domain}"),
        Target("superadmin", "http://nginx/", f"superadmin.{base_domain}"),
        Target("api-ready", "http://nginx/api/v1/health/ready", f"api.{base_domain}"),
        Target("auth-jwks", "http://auth-service:3000/api/auth/jwks"),
    ]


def parse_targets(raw: str | None, base_domain: str, public: bool) -> list[Target]:
    """Parse optional ``name|url|host`` entries without accepting secrets.

    A custom target is useful for staging. The default set remains explicit and
    contains no credentials or query strings.
    """
    if not raw or not raw.strip():
        return default_targets(base_domain, public)

    targets: list[Target] = []
    for entry in raw.split(","):
        parts = [part.strip() for part in entry.split("|", 2)]
        if len(parts) < 2 or not parts[0] or not parts[1].startswith(("http://", "https://")):
            raise ValueError("HEALTH_MONITOR_TARGETS entries must be name|http(s)-url|optional-host")
        host = parts[2] if len(parts) == 3 and parts[2] else None
        targets.append(Target(parts[0], parts[1], host))
    if not targets:
        raise ValueError("HEALTH_MONITOR_TARGETS must contain at least one target")
    return targets


def _safe_error_type(error: Exception) -> str:
    """Return a stable error classification without logging URLs or payloads."""
    if isinstance(error, urllib.error.HTTPError):
        return f"HTTP_{error.code}"
    if isinstance(error, urllib.error.URLError):
        return "URL_ERROR"
    if isinstance(error, TimeoutError):
        return "TIMEOUT"
    return type(error).__name__


def check_target(target: Target, timeout_seconds: float) -> dict[str, object]:
    started = monotonic()
    headers = {"User-Agent": "AlphaTrade-HealthMonitor/1.0"}
    if target.host:
        headers["Host"] = target.host
        headers["X-Forwarded-Proto"] = "https"

    request = urllib.request.Request(target.url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(request, timeout=timeout_seconds) as response:
            response.read(1)
            status_code = int(response.status)
        if not 200 <= status_code < 400:
            return {
                "name": target.name,
                "status": "failure",
                "status_code": status_code,
                "error_type": f"HTTP_{status_code}",
                "duration_ms": round((monotonic() - started) * 1000, 2),
            }
        return {
            "name": target.name,
            "status": "success",
            "status_code": status_code,
            "duration_ms": round((monotonic() - started) * 1000, 2),
        }
    except Exception as error:  # noqa: BLE001 - monitoring must classify every probe failure
        return {
            "name": target.name,
            "status": "failure",
            "error_type": _safe_error_type(error),
            "duration_ms": round((monotonic() - started) * 1000, 2),
        }


def run_once(targets: list[Target], timeout_seconds: float, max_attempts: int) -> dict[str, object]:
    started = monotonic()
    results: list[dict[str, object]] = []
    for target in targets:
        result: dict[str, object] = {"name": target.name, "status": "failure", "attempts": max_attempts}
        for attempt in range(1, max_attempts + 1):
            result = check_target(target, timeout_seconds)
            result["attempts"] = attempt
            if result["status"] == "success":
                break
        results.append(result)

    failures = [result["name"] for result in results if result["status"] != "success"]
    return {
        "action": "monitor.health_check",
        "component": "health-monitor",
        "log_type": "monitoring",
        "level": "error" if failures else "info",
        "outcome": "failure" if failures else "success",
        "warning": bool(failures),
        "failed_targets": failures,
        "target_count": len(results),
        "duration_ms": round((monotonic() - started) * 1000, 2),
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "checks": results,
    }


def _settings() -> tuple[list[Target], float, int, float, bool]:
    base_domain = os.getenv("BASE_DOMAIN", "localhost").strip() or "localhost"
    public = _as_bool(os.getenv("HEALTH_MONITOR_PUBLIC"), default=False)
    timeout = max(1.0, float(os.getenv("HEALTH_MONITOR_TIMEOUT_SECONDS", "5")))
    attempts = max(1, int(os.getenv("HEALTH_MONITOR_MAX_ATTEMPTS", "2")))
    interval = max(30.0, float(os.getenv("HEALTH_MONITOR_INTERVAL_SECONDS", "300")))
    targets = parse_targets(os.getenv("HEALTH_MONITOR_TARGETS"), base_domain, public)
    return targets, timeout, attempts, interval, _as_bool(os.getenv("HEALTH_MONITOR_ONESHOT"))


def main() -> int:
    try:
        targets, timeout, attempts, interval, oneshot = _settings()
    except (ValueError, TypeError) as error:
        print(json.dumps({"action": "monitor.health_check", "level": "error", "outcome": "failure", "error_type": type(error).__name__}), flush=True)
        return 2

    while True:
        event = run_once(targets, timeout, attempts)
        print(json.dumps(event, separators=(",", ":")), flush=True)
        if oneshot:
            return 0 if event["outcome"] == "success" else 1
        time.sleep(interval)


if __name__ == "__main__":
    sys.exit(main())

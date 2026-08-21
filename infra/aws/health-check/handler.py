"""Outside-in AlphaTrade availability checks for AWS Lambda.

The function intentionally uses only the Python standard library. It checks
the public edge routes that matter to a buyer or operator and raises after a
failed retry so the managed Lambda Errors metric can drive an alarm.
"""

from __future__ import annotations

import json
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict, dataclass
from time import monotonic
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


DEFAULT_TIMEOUT_SECONDS = 5.0
DEFAULT_MAX_ATTEMPTS = 2
DEFAULT_TARGETS = (
    ("buyer", "https://{base}/"),
    ("admin", "https://admin.{base}/"),
    ("superadmin", "https://superadmin.{base}/"),
    ("readiness", "https://api.{base}/api/v1/health/ready"),
    ("jwks", "https://api.{base}/api/auth/jwks"),
)


@dataclass(frozen=True)
class CheckResult:
    name: str
    ok: bool
    latency_ms: int
    status_code: int | None = None
    error: str | None = None


def _positive_float(name: str, default: float) -> float:
    raw = os.getenv(name, "")
    try:
        value = float(raw) if raw else default
    except ValueError:
        value = default
    return value if value > 0 else default


def _positive_int(name: str, default: int) -> int:
    raw = os.getenv(name, "")
    try:
        value = int(raw) if raw else default
    except ValueError:
        value = default
    return value if value > 0 else default


def build_targets(base_domain: str) -> list[tuple[str, str]]:
    """Build public targets without accepting arbitrary URLs from an event."""

    normalized_domain = base_domain.strip().removeprefix("https://").removeprefix("http://").rstrip("/")
    if not normalized_domain:
        raise ValueError("BASE_DOMAIN is required")
    return [(name, template.format(base=normalized_domain)) for name, template in DEFAULT_TARGETS]


def check_target(name: str, url: str, timeout_seconds: float) -> CheckResult:
    started = monotonic()
    request = Request(url, headers={"User-Agent": "AlphaTrade-External-Health-Check/1.0"}, method="GET")
    try:
        with urlopen(request, timeout=timeout_seconds) as response:
            status_code = int(response.status)
            response.read(1)
        return CheckResult(name, 200 <= status_code < 400, _latency_ms(started), status_code=status_code)
    except HTTPError as error:
        return CheckResult(name, False, _latency_ms(started), status_code=error.code, error=f"HTTP_{error.code}")
    except (TimeoutError, URLError, OSError) as error:
        return CheckResult(name, False, _latency_ms(started), error=_error_type(error))


def _latency_ms(started: float) -> int:
    return max(0, round((monotonic() - started) * 1000))


def _error_type(error: BaseException) -> str:
    reason = getattr(error, "reason", None)
    if isinstance(reason, TimeoutError) or isinstance(error, TimeoutError):
        return "TIMEOUT"
    if isinstance(reason, OSError):
        return type(reason).__name__.upper()
    return type(error).__name__.upper()


def _check_with_retry(name: str, url: str, timeout_seconds: float, max_attempts: int) -> CheckResult:
    result = check_target(name, url, timeout_seconds)
    for _ in range(1, max_attempts):
        if result.ok:
            break
        result = check_target(name, url, timeout_seconds)
    return result


def run_checks(base_domain: str, timeout_seconds: float, max_attempts: int) -> list[CheckResult]:
    targets = build_targets(base_domain)
    with ThreadPoolExecutor(max_workers=len(targets)) as executor:
        futures = {
            executor.submit(_check_with_retry, name, url, timeout_seconds, max_attempts): name
            for name, url in targets
        }
        results = [future.result() for future in as_completed(futures)]
    return sorted(results, key=lambda result: result.name)


def lambda_handler(event: dict[str, Any] | None, context: Any) -> dict[str, Any]:
    del event, context
    base_domain = os.getenv("BASE_DOMAIN", "")
    timeout_seconds = _positive_float("HEALTH_CHECK_TIMEOUT_SECONDS", DEFAULT_TIMEOUT_SECONDS)
    max_attempts = _positive_int("HEALTH_CHECK_MAX_ATTEMPTS", DEFAULT_MAX_ATTEMPTS)
    results = run_checks(base_domain, timeout_seconds, max_attempts)
    failed = [result.name for result in results if not result.ok]
    payload = {
        "action": "external_health_check",
        "component": "health-check",
        "outcome": "failure" if failed else "success",
        "failed_targets": failed,
        "checks": [asdict(result) for result in results],
    }
    print(json.dumps(payload, separators=(",", ":"), sort_keys=True))
    if failed:
        raise RuntimeError(f"Health checks failed: {', '.join(failed)}")
    return payload

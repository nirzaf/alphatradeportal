#!/usr/bin/env python3
"""Read-only, sanitized AlphaTrade runtime diagnostics.

The command never reads or prints .env files and accepts only constrained
identifiers. It is safe to run from a developer checkout or /opt/ckc.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
CORRELATION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$")
ENTITY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
INCIDENT_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$")
SAFE_TOKEN_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9:._/-]{0,127}$")
COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
EMAIL_RE = re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.IGNORECASE)
PHONE_RE = re.compile(r"(?<!\d)(?:\+?94|0)7\d{8}(?!\d)")
BEARER_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]+")
URL_CREDENTIAL_RE = re.compile(
    r"([a-z][a-z0-9+.-]*://[^\s:/?#]+):[^\s@/?#]+@", re.IGNORECASE
)
INLINE_SECRET_RE = re.compile(
    r"(?i)(password|passwd|token|otp|secret|authorization|cookie|api[_-]?key)"
    r"([\"']?\s*[:=]\s*[\"']?)([^\s,;&}\]\"']+)",
)
SENSITIVE_KEYS = {
    "authorization",
    "cookie",
    "set-cookie",
    "password",
    "token",
    "otp",
    "secret",
    "recipient",
    "email",
    "phone",
    "phone_number",
    "template_recipient",
    "business",
    "user_agent",
    "client_host",
    "ip_address",
    "message_body",
    "data",
    "payload",
}
INCIDENT_SCHEMA_VERSION = 1
INCIDENT_EVENT_LIMIT = 100
INCIDENT_DOCUMENT_LIMIT = 256 * 1024
INCIDENT_SERVICES = frozenset(
    {
        "app",
        "auth-service",
        "worker",
        "worker-media",
        "worker-maintenance",
        "nginx",
        "db",
        "rustfs",
        "loki",
        "vector",
    }
)
INCIDENT_LOG_SERVICES = frozenset(
    {
        "alphatrade-app",
        "alphatrade-auth",
        "alphatrade-nginx",
        "alphatrade-db",
        "alphatrade-loki",
        "alphatrade-vector",
        "alphatrade-health-monitor",
        "ckc-worker-1",
        "ckc-worker-media-1",
        "ckc-worker-maintenance-1",
        "backend",
        "auth-service",
        "worker",
        "worker-media",
        "worker-maintenance",
        "nginx",
        "health-monitor",
    }
)
INCIDENT_READINESS_CHECKS = frozenset({"database", "auth_service", "auth-service"})
INCIDENT_EVENT_FIELDS = (
    "service",
    "action",
    "level",
    "error_type",
    "status_code",
    "correlation_id",
    "component",
    "outcome",
)
LOKI_QUERY = '{environment="production",level=~"warning|error|critical"}'


def section(title: str) -> None:
    print(f"\n[{title}]")


def sanitize_text(value: str) -> str:
    value = BEARER_RE.sub("Bearer [redacted]", value)
    value = URL_CREDENTIAL_RE.sub(r"\1:[redacted]@", value)
    value = INLINE_SECRET_RE.sub(
        lambda match: f"{match.group(1)}{match.group(2)}[redacted]", value
    )
    value = EMAIL_RE.sub("[redacted-email]", value)
    return PHONE_RE.sub("[redacted-phone]", value)


def sanitize(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            str(key): "[redacted]"
            if str(key).casefold() in SENSITIVE_KEYS
            else sanitize(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [sanitize(item) for item in value]
    return sanitize_text(value) if isinstance(value, str) else value


def safe_line(line: str) -> str:
    try:
        return json.dumps(
            sanitize(json.loads(line)), ensure_ascii=False, sort_keys=True
        )
    except (json.JSONDecodeError, TypeError):
        return sanitize_text(line)


def run(
    command: list[str], *, timeout: int = 20
) -> subprocess.CompletedProcess[str] | None:
    try:
        return subprocess.run(
            command,
            cwd=ROOT,
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except (FileNotFoundError, subprocess.TimeoutExpired) as exc:
        print(f"unavailable: {type(exc).__name__}")
        return None


def compose_command(production: bool) -> list[str]:
    command = ["docker", "compose", "-f", "docker-compose.yml"]
    if production:
        command.extend(["-f", "docker-compose.prod.yml"])
    return command


def print_health() -> bool:
    for url in (
        "http://127.0.0.1:8081/api/v1/health/ready",
        "http://127.0.0.1:8080/api/v1/health/ready",
        "http://127.0.0.1:8000/api/v1/health/ready",
    ):
        try:
            with urlopen(
                Request(url, headers={"User-Agent": "alphatrade-diagnose/1"}), timeout=5
            ) as response:
                payload = json.loads(response.read(100_000))
                allowed = {
                    key: payload.get(key)
                    for key in (
                        "status",
                        "checks",
                        "service",
                        "version",
                        "release",
                        "deployed_at",
                    )
                    if key in payload
                }
                print(f"url={url}")
                print(json.dumps(sanitize(allowed), ensure_ascii=False, sort_keys=True))
                return payload.get("status") == "ready"
        except HTTPError as exc:
            try:
                payload = json.loads(exc.read(100_000))
                print(
                    f"url={url} status={exc.code} body={json.dumps(sanitize(payload), sort_keys=True)}"
                )
            except (json.JSONDecodeError, OSError):
                print(f"url={url} status={exc.code}")
            return False
        except (URLError, TimeoutError, json.JSONDecodeError):
            continue
    print("readiness endpoint unavailable on localhost ports 8081, 8080, and 8000")
    return False


def print_compose_snapshot(compose: list[str]) -> None:
    result = run([*compose, "ps", "--format", "json"])
    if result is None:
        return
    if result.returncode != 0:
        print(sanitize_text(result.stderr.strip() or "compose status unavailable"))
        return
    for line in result.stdout.splitlines():
        try:
            row = json.loads(line)
            safe = {
                key: row.get(key)
                for key in ("Service", "Name", "State", "Health", "Status")
                if row.get(key)
            }
            print(json.dumps(safe, sort_keys=True))
        except json.JSONDecodeError:
            print(safe_line(line))


def psql(compose: list[str], query: str) -> list[str]:
    result = run(
        [
            *compose,
            "exec",
            "-T",
            "db",
            "psql",
            "-U",
            "alphatrade",
            "-d",
            "alphatrade",
            "-X",
            "-v",
            "ON_ERROR_STOP=1",
            "-At",
            "-F",
            "|",
            "-c",
            query,
        ]
    )
    if result is None or result.returncode != 0:
        print(
            sanitize_text(
                (result.stderr if result else "database diagnostic unavailable").strip()
            )
        )
        return []
    return [sanitize_text(line) for line in result.stdout.splitlines() if line.strip()]


def print_database_snapshot(
    compose: list[str], order_id: str | None, job_id: str | None
) -> None:
    for line in psql(
        compose, "SELECT 'alembic_head', version_num FROM alembic_version;"
    ):
        print(line)
    if order_id:
        predicate = (
            f"id={order_id}" if order_id.isdigit() else f"order_number='{order_id}'"
        )
        queries = (
            "SELECT 'order',id,order_number,status,item_count,created_at,"
            f"(invoice_generated_at IS NOT NULL) FROM orders WHERE {predicate};",
            "SELECT 'email_outbox',status,count(*) FROM email_outbox WHERE entity_type='order' "
            f"AND entity_id=(SELECT order_number FROM orders WHERE {predicate}) GROUP BY status ORDER BY status;",
            "SELECT 'sms_outbox',status,count(*) FROM sms_outbox WHERE entity_type='order' "
            f"AND entity_id=(SELECT order_number FROM orders WHERE {predicate}) GROUP BY status ORDER BY status;",
        )
        for query in queries:
            for line in psql(compose, query):
                print(line)
    if job_id:
        query = (
            "SELECT 'product_image_job',id,status,attempts,created_at FROM product_image_jobs "
            f"WHERE id={job_id} UNION ALL SELECT 'media_asset_job',id,status,attempts,created_at "
            f"FROM media_asset_jobs WHERE id={job_id};"
        )
        for line in psql(compose, query):
            print(line)


def print_focused_logs(compose: list[str], focus: str, lines: int) -> None:
    result = run(
        [
            *compose,
            "logs",
            "--no-color",
            "--tail",
            str(lines),
            "app",
            "auth-service",
            "worker",
            "worker-media",
            "worker-maintenance",
            "nginx",
        ],
        timeout=30,
    )
    if result is None or result.returncode != 0:
        print(sanitize_text((result.stderr if result else "logs unavailable").strip()))
        return
    matches = [safe_line(line) for line in result.stdout.splitlines() if focus in line]
    if not matches:
        print("no matching log events in the requested tail window")
        return
    for line in matches[-200:]:
        print(line)


def run_quiet(
    command: list[str], *, timeout: int = 20
) -> subprocess.CompletedProcess[str] | None:
    """Run a fixed command without writing diagnostics to stdout."""

    try:
        return subprocess.run(
            command,
            cwd=ROOT,
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return None


def safe_token(value: Any, *, maximum: int = 128) -> str | None:
    if not isinstance(value, str):
        return None
    normalized = value.strip()[:maximum]
    return normalized if SAFE_TOKEN_RE.fullmatch(normalized) else None


def collect_release() -> str:
    deployed_commit = ROOT / ".deployed-commit"
    if not deployed_commit.is_file():
        return "unknown"
    try:
        value = deployed_commit.read_text(encoding="utf-8").strip().casefold()
    except OSError:
        return "unknown"
    return value if COMMIT_RE.fullmatch(value) else "unknown"


def _readiness_summary(payload: Any, fallback_status: str) -> dict[str, Any]:
    if not isinstance(payload, dict):
        return {"status": fallback_status, "failed_checks": []}
    detail_candidate = payload.get("detail")
    detail = detail_candidate if isinstance(detail_candidate, dict) else payload
    raw_checks = detail.get("checks")
    checks = raw_checks if isinstance(raw_checks, dict) else {}
    failed_checks = [
        key
        for key, value in checks.items()
        if key in INCIDENT_READINESS_CHECKS
        and value not in (True, "ready", "healthy", "ok")
    ][:20]
    status = safe_token(detail.get("status"), maximum=32) or fallback_status
    return {"status": status, "failed_checks": sorted(failed_checks)}


def collect_readiness() -> tuple[dict[str, Any], str]:
    for url in (
        "http://127.0.0.1:8081/api/v1/health/ready",
        "http://127.0.0.1:8080/api/v1/health/ready",
        "http://127.0.0.1:8000/api/v1/health/ready",
    ):
        try:
            with urlopen(
                Request(url, headers={"User-Agent": "alphatrade-incident-diagnose/1"}),
                timeout=5,
            ) as response:
                payload = json.loads(response.read(100_000))
                return _readiness_summary(payload, "unknown"), "ok"
        except HTTPError as exc:
            try:
                payload = json.loads(exc.read(100_000))
            except (json.JSONDecodeError, OSError):
                payload = {}
            return _readiness_summary(payload, f"http_{exc.code}"), "ok"
        except (URLError, TimeoutError, json.JSONDecodeError, OSError):
            continue
    return {"status": "unavailable", "failed_checks": []}, "unavailable"


def collect_compose(compose: list[str]) -> tuple[list[dict[str, Any]], str]:
    result = run_quiet([*compose, "ps", "--format", "json"])
    if result is None or result.returncode != 0:
        return [], "unavailable"
    services: list[dict[str, Any]] = []
    for line in result.stdout.splitlines():
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        service = safe_token(row.get("Service"), maximum=64)
        if service not in INCIDENT_SERVICES:
            continue
        item: dict[str, Any] = {
            "name": service,
            "state": safe_token(row.get("State"), maximum=32) or "unknown",
            "health": safe_token(row.get("Health"), maximum=32) or "unknown",
            "restart_count": 0,
        }
        container_name = safe_token(row.get("Name"), maximum=128)
        if container_name:
            inspected = run_quiet(
                [
                    "docker",
                    "inspect",
                    "--format",
                    "{{.RestartCount}}",
                    container_name,
                ],
                timeout=5,
            )
            if (
                inspected
                and inspected.returncode == 0
                and inspected.stdout.strip().isdigit()
            ):
                item["restart_count"] = min(int(inspected.stdout.strip()), 1_000_000)
        services.append(item)
    return sorted(services, key=lambda item: item["name"]), "ok"


def collect_migration(compose: list[str]) -> tuple[dict[str, str], str]:
    expected_result = run_quiet(
        [sys.executable, str(ROOT / "scripts/migration_head.py")], timeout=5
    )
    current_result = run_quiet(
        [
            *compose,
            "exec",
            "-T",
            "db",
            "psql",
            "-U",
            "alphatrade",
            "-d",
            "alphatrade",
            "-X",
            "-At",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            "SELECT version_num FROM alembic_version;",
        ],
        timeout=10,
    )
    expected = (
        safe_token(expected_result.stdout.strip(), maximum=128)
        if expected_result and expected_result.returncode == 0
        else None
    )
    current = (
        safe_token(current_result.stdout.strip(), maximum=128)
        if current_result and current_result.returncode == 0
        else None
    )
    status = "match" if expected and current and expected == current else "mismatch"
    if not expected or not current:
        status = "unavailable"
    source = "ok" if expected and current else "unavailable"
    return {
        "expected": expected or "unknown",
        "current": current or "unknown",
        "status": status,
    }, source


def _event_from_log(stream: dict[str, Any], raw_line: str) -> dict[str, Any] | None:
    try:
        payload = json.loads(raw_line)
    except (json.JSONDecodeError, TypeError):
        return None
    if not isinstance(payload, dict):
        return None
    stream_service = safe_token(stream.get("service"), maximum=128)
    payload_service = safe_token(payload.get("service"), maximum=128)
    service = (
        payload_service
        if payload_service in INCIDENT_LOG_SERVICES
        else (stream_service if stream_service in INCIDENT_LOG_SERVICES else None)
    )
    candidate = {"service": service, "level": stream.get("level")}
    candidate.update(
        {
            field: payload.get(field)
            for field in INCIDENT_EVENT_FIELDS
            if field != "service" and field in payload
        }
    )
    event: dict[str, Any] = {}
    for field in INCIDENT_EVENT_FIELDS:
        value = candidate.get(field)
        if field == "status_code":
            if isinstance(value, int) and 100 <= value <= 599:
                event[field] = value
            continue
        token = safe_token(value, maximum=128)
        if token:
            event[field] = token
    return event if event.get("service") or event.get("action") else None


def collect_loki(since_seconds: int) -> tuple[list[dict[str, Any]], str, bool]:
    end_ns = time.time_ns()
    start_ns = end_ns - (since_seconds * 1_000_000_000)
    query = urlencode(
        {
            "query": LOKI_QUERY,
            "start": str(start_ns),
            "end": str(end_ns),
            "limit": str(INCIDENT_EVENT_LIMIT),
            "direction": "backward",
        }
    )
    request = Request(
        f"http://127.0.0.1:3100/loki/api/v1/query_range?{query}",
        headers={"User-Agent": "alphatrade-incident-diagnose/1"},
    )
    try:
        with urlopen(request, timeout=8) as response:
            payload = json.loads(response.read(1_000_000))
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError, OSError):
        return [], "unavailable", False
    events: list[dict[str, Any]] = []
    data = payload.get("data") if isinstance(payload, dict) else None
    results = data.get("result", []) if isinstance(data, dict) else []
    if not isinstance(results, list):
        return [], "unavailable", False
    for result in results:
        if not isinstance(result, dict):
            continue
        raw_stream = result.get("stream")
        stream = (
            {str(key): value for key, value in raw_stream.items()}
            if isinstance(raw_stream, dict)
            else {}
        )
        raw_values = result.get("values")
        values = raw_values if isinstance(raw_values, list) else []
        for value in values:
            if (
                not isinstance(value, list)
                or len(value) != 2
                or not isinstance(value[1], str)
            ):
                continue
            event = _event_from_log(stream, value[1])
            if event:
                events.append(event)
            if len(events) >= INCIDENT_EVENT_LIMIT:
                return events, "ok", True
    return events, "ok", False


def build_incident_document(
    incident_id: str, since_seconds: int, production: bool
) -> dict[str, Any]:
    compose = compose_command(production)
    readiness, readiness_source = collect_readiness()
    services, compose_source = collect_compose(compose)
    migration, migration_source = collect_migration(compose)
    events, loki_source, truncated = collect_loki(since_seconds)
    sources = {
        "readiness": readiness_source,
        "compose": compose_source,
        "migration": migration_source,
        "loki": loki_source,
    }
    return {
        "schema_version": INCIDENT_SCHEMA_VERSION,
        "incident_id": incident_id,
        "observed_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "deployed_commit": collect_release(),
        "collection_status": "complete"
        if all(value == "ok" for value in sources.values())
        else "partial",
        "readiness": readiness,
        "migration": migration,
        "services": services,
        "events": events,
        "sources": sources,
        "truncated": truncated,
    }


def encode_bounded_incident(document: dict[str, Any]) -> bytes:
    encoded = json.dumps(
        document, ensure_ascii=True, separators=(",", ":"), sort_keys=True
    ).encode("utf-8")
    while len(encoded) > INCIDENT_DOCUMENT_LIMIT and document.get("events"):
        document["events"].pop()
        document["truncated"] = True
        encoded = json.dumps(
            document, ensure_ascii=True, separators=(",", ":"), sort_keys=True
        ).encode("utf-8")
    if len(encoded) > INCIDENT_DOCUMENT_LIMIT:
        raise ValueError("incident document exceeds the 256 KiB limit")
    return encoded


def write_incident_document(output_file: str, document: dict[str, Any]) -> None:
    destination = Path(output_file)
    if not destination.is_absolute() or destination.name != "incident.json":
        raise ValueError(
            "--output-file must be an absolute path ending in incident.json"
        )
    if destination.exists() or destination.is_symlink():
        raise ValueError("--output-file must not already exist or be a symlink")
    parent = destination.parent
    if parent.is_symlink():
        raise ValueError("--output-file parent must not be a symlink")
    parent_stat = parent.stat()
    if (
        not stat.S_ISDIR(parent_stat.st_mode)
        or parent_stat.st_uid != os.getuid()
        or parent_stat.st_mode & 0o077
    ):
        raise ValueError(
            "--output-file parent must be an owner-only directory owned by the current user"
        )
    encoded = encode_bounded_incident(document)
    descriptor, temporary_name = tempfile.mkstemp(prefix=".incident.", dir=parent)
    try:
        os.fchmod(descriptor, 0o600)
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(encoded)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary_name, destination)
    except BaseException:
        try:
            os.close(descriptor)
        except OSError:
            pass
        Path(temporary_name).unlink(missing_ok=True)
        raise


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Read-only sanitized AlphaTrade diagnostics"
    )
    parser.add_argument("--correlation-id")
    parser.add_argument("--order-id")
    parser.add_argument("--job-id")
    parser.add_argument("--lines", type=int, default=2000)
    parser.add_argument(
        "--production", action="store_true", help="Use the production Compose override"
    )
    parser.add_argument(
        "--incident-json",
        action="store_true",
        help="Write a bounded machine-readable incident artifact",
    )
    parser.add_argument("--incident-id")
    parser.add_argument("--since-seconds", type=int, default=900)
    parser.add_argument("--output-file")
    args = parser.parse_args()
    if args.correlation_id and not CORRELATION_RE.fullmatch(args.correlation_id):
        parser.error("--correlation-id must be 8-64 safe identifier characters")
    if args.order_id and not ENTITY_RE.fullmatch(args.order_id):
        parser.error("--order-id must be 1-64 safe identifier characters")
    if args.job_id and not args.job_id.isdigit():
        parser.error("--job-id must be numeric")
    if not 50 <= args.lines <= 10_000:
        parser.error("--lines must be between 50 and 10000")
    if args.incident_json:
        if not args.production:
            parser.error("--incident-json requires --production")
        if not args.incident_id or not INCIDENT_RE.fullmatch(args.incident_id):
            parser.error("--incident-id must be 1-128 safe identifier characters")
        if not args.output_file:
            parser.error("--output-file is required with --incident-json")
        if any((args.correlation_id, args.order_id, args.job_id)):
            parser.error("incident mode does not accept entity or correlation filters")
    elif args.incident_id or args.output_file or args.since_seconds != 900:
        parser.error(
            "--incident-id, --since-seconds, and --output-file require --incident-json"
        )
    if not 60 <= args.since_seconds <= 1800:
        parser.error("--since-seconds must be between 60 and 1800")
    return args


def main() -> int:
    args = parse_args()
    if args.incident_json:
        try:
            document = build_incident_document(
                args.incident_id, args.since_seconds, args.production
            )
            write_incident_document(args.output_file, document)
        except (OSError, ValueError) as exc:
            print(
                f"incident diagnostic failed: {sanitize_text(str(exc))}",
                file=sys.stderr,
            )
            return 2
        return 0
    compose = compose_command(args.production)
    section("release")
    deployed_commit = ROOT / ".deployed-commit"
    print(
        f"deployed_commit={sanitize_text(deployed_commit.read_text().strip())}"
        if deployed_commit.exists()
        else "deployed_commit=not-recorded"
    )
    migration_result = run(
        [sys.executable, str(ROOT / "scripts/migration_head.py")], timeout=5
    )
    expected_migration = (
        migration_result.stdout.strip()
        if migration_result and migration_result.returncode == 0
        else "unavailable"
    )
    print(f"expected_migration={sanitize_text(expected_migration)}")
    section("readiness")
    ready = print_health()
    section("compose")
    print_compose_snapshot(compose)
    section("database")
    print_database_snapshot(compose, args.order_id, args.job_id)
    focus = args.correlation_id or args.order_id or args.job_id
    if focus:
        section("focused logs")
        print_focused_logs(compose, focus, args.lines)
    else:
        print(
            "\nAdd --correlation-id, --order-id, or --job-id for sanitized focused logs."
        )
    return 0 if ready else 1


if __name__ == "__main__":
    raise SystemExit(main())

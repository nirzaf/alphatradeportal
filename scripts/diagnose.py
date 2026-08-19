#!/usr/bin/env python3
"""Read-only, sanitized AlphaTrade runtime diagnostics.

The command never reads or prints .env files and accepts only constrained
identifiers. It is safe to run from a developer checkout or /opt/ckc.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
CORRELATION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$")
ENTITY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
EMAIL_RE = re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.IGNORECASE)
PHONE_RE = re.compile(r"(?<!\d)(?:\+?94|0)7\d{8}(?!\d)")
BEARER_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]+")
URL_CREDENTIAL_RE = re.compile(r"([a-z][a-z0-9+.-]*://[^\s:/?#]+):[^\s@/?#]+@", re.IGNORECASE)
INLINE_SECRET_RE = re.compile(
    r"(?i)(password|passwd|token|otp|secret|authorization|cookie|api[_-]?key)"
    r"([\"']?\s*[:=]\s*[\"']?)([^\s,;&}\]\"']+)",
)
SENSITIVE_KEYS = {
    "authorization", "cookie", "set-cookie", "password", "token", "otp", "secret",
    "recipient", "email", "phone", "phone_number", "template_recipient", "business",
    "user_agent", "client_host", "ip_address", "message_body", "data", "payload",
}


def section(title: str) -> None:
    print(f"\n[{title}]")


def sanitize_text(value: str) -> str:
    value = BEARER_RE.sub("Bearer [redacted]", value)
    value = URL_CREDENTIAL_RE.sub(r"\1:[redacted]@", value)
    value = INLINE_SECRET_RE.sub(lambda match: f"{match.group(1)}{match.group(2)}[redacted]", value)
    value = EMAIL_RE.sub("[redacted-email]", value)
    return PHONE_RE.sub("[redacted-phone]", value)


def sanitize(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            str(key): "[redacted]" if str(key).casefold() in SENSITIVE_KEYS else sanitize(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [sanitize(item) for item in value]
    return sanitize_text(value) if isinstance(value, str) else value


def safe_line(line: str) -> str:
    try:
        return json.dumps(sanitize(json.loads(line)), ensure_ascii=False, sort_keys=True)
    except (json.JSONDecodeError, TypeError):
        return sanitize_text(line)


def run(command: list[str], *, timeout: int = 20) -> subprocess.CompletedProcess[str] | None:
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
        "http://127.0.0.1:8081/api/health/ready",
        "http://127.0.0.1:8080/api/health/ready",
        "http://127.0.0.1:8000/api/health/ready",
    ):
        try:
            with urlopen(Request(url, headers={"User-Agent": "alphatrade-diagnose/1"}), timeout=5) as response:
                payload = json.loads(response.read(100_000))
                allowed = {key: payload.get(key) for key in (
                    "status", "checks", "service", "version", "release", "deployed_at"
                ) if key in payload}
                print(f"url={url}")
                print(json.dumps(sanitize(allowed), ensure_ascii=False, sort_keys=True))
                return payload.get("status") == "ready"
        except HTTPError as exc:
            try:
                payload = json.loads(exc.read(100_000))
                print(f"url={url} status={exc.code} body={json.dumps(sanitize(payload), sort_keys=True)}")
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
            safe = {key: row.get(key) for key in ("Service", "Name", "State", "Health", "Status") if row.get(key)}
            print(json.dumps(safe, sort_keys=True))
        except json.JSONDecodeError:
            print(safe_line(line))


def psql(compose: list[str], query: str) -> list[str]:
    result = run([
        *compose, "exec", "-T", "db", "psql", "-U", "alphatrade", "-d", "alphatrade",
        "-X", "-v", "ON_ERROR_STOP=1", "-At", "-F", "|", "-c", query,
    ])
    if result is None or result.returncode != 0:
        print(sanitize_text((result.stderr if result else "database diagnostic unavailable").strip()))
        return []
    return [sanitize_text(line) for line in result.stdout.splitlines() if line.strip()]


def print_database_snapshot(compose: list[str], order_id: str | None, job_id: str | None) -> None:
    for line in psql(compose, "SELECT 'alembic_head', version_num FROM alembic_version;"):
        print(line)
    if order_id:
        predicate = f"id={order_id}" if order_id.isdigit() else f"order_number='{order_id}'"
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
    result = run([*compose, "logs", "--no-color", "--tail", str(lines), "app", "auth-service", "worker", "nginx"], timeout=30)
    if result is None or result.returncode != 0:
        print(sanitize_text((result.stderr if result else "logs unavailable").strip()))
        return
    matches = [safe_line(line) for line in result.stdout.splitlines() if focus in line]
    if not matches:
        print("no matching log events in the requested tail window")
        return
    for line in matches[-200:]:
        print(line)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Read-only sanitized AlphaTrade diagnostics")
    parser.add_argument("--correlation-id")
    parser.add_argument("--order-id")
    parser.add_argument("--job-id")
    parser.add_argument("--lines", type=int, default=2000)
    parser.add_argument("--production", action="store_true", help="Use the production Compose override")
    args = parser.parse_args()
    if args.correlation_id and not CORRELATION_RE.fullmatch(args.correlation_id):
        parser.error("--correlation-id must be 8-64 safe identifier characters")
    if args.order_id and not ENTITY_RE.fullmatch(args.order_id):
        parser.error("--order-id must be 1-64 safe identifier characters")
    if args.job_id and not args.job_id.isdigit():
        parser.error("--job-id must be numeric")
    if not 50 <= args.lines <= 10_000:
        parser.error("--lines must be between 50 and 10000")
    return args


def main() -> int:
    args = parse_args()
    compose = compose_command(args.production)
    section("release")
    deployed_commit = ROOT / ".deployed-commit"
    print(f"deployed_commit={sanitize_text(deployed_commit.read_text().strip())}" if deployed_commit.exists() else "deployed_commit=not-recorded")
    migration_result = run([sys.executable, str(ROOT / "scripts/migration_head.py")], timeout=5)
    expected_migration = migration_result.stdout.strip() if migration_result and migration_result.returncode == 0 else "unavailable"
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
        print("\nAdd --correlation-id, --order-id, or --job-id for sanitized focused logs.")
    return 0 if ready else 1


if __name__ == "__main__":
    raise SystemExit(main())

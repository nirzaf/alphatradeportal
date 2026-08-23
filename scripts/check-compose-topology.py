#!/usr/bin/env python3
"""Verify the public-port and worker-environment Compose contract."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def compose_config(*files: str) -> dict:
    result = subprocess.run(
        ["docker", "compose", *sum((["-f", file] for file in files), []), "config", "--format", "json"],
        cwd=ROOT,
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or result.stdout.strip())
    return json.loads(result.stdout)


def service(config: dict, name: str) -> dict:
    try:
        return config["services"][name]
    except KeyError as exc:  # pragma: no cover - defensive contract failure
        raise AssertionError(f"Compose service {name!r} is missing") from exc


def assert_no_host_ports(config: dict, name: str) -> None:
    ports = service(config, name).get("ports") or []
    if ports:
        raise AssertionError(f"production service {name} publishes host ports: {ports!r}")


def normalized_ports(ports: list[object]) -> set[str]:
    values = set()
    for port in ports:
        if isinstance(port, dict):
            prefix = f"{port.get('host_ip')}:" if port.get("host_ip") else ""
            suffix = "/udp" if port.get("protocol") == "udp" else ""
            values.add(f"{prefix}{port.get('published')}:{port.get('target')}{suffix}")
        else:
            values.add(str(port))
    return values


def main() -> int:
    production = compose_config("docker-compose.yml", "docker-compose.prod.yml")
    local = compose_config("docker-compose.yml")

    assert_no_host_ports(production, "app")
    assert_no_host_ports(production, "db")
    assert_no_host_ports(production, "rustfs")

    nginx_ports = service(production, "nginx").get("ports") or []
    expected_nginx_ports = {
        "127.0.0.1:8081:80",
        "127.0.0.1:8443:443",
        "127.0.0.1:8443:443/udp",
    }
    actual_nginx_ports = normalized_ports(nginx_ports)
    if not expected_nginx_ports.issubset(actual_nginx_ports):
        raise AssertionError(f"production Nginx ports are not loopback-only: {actual_nginx_ports!r}")

    worker_environment = service(production, "worker").get("environment", {})
    required_worker_settings = {
        "MAIL_TRANSACTION_RETENTION_DAYS",
        "MAIL_TRANSACTION_CLEANUP_INTERVAL_SECONDS",
        "MAIL_TRANSACTION_CLEANUP_BATCH_SIZE",
        "MAIL_TRANSACTION_CLEANUP_MAX_BATCHES_PER_CYCLE",
        "FEEDBACK_STORAGE_BUCKET",
        "FEEDBACK_ARTIFACT_CLEANUP_INTERVAL_SECONDS",
        "FEEDBACK_ARTIFACT_ORPHAN_AGE_HOURS",
        "FEEDBACK_ARTIFACT_CLEANUP_BATCH_SIZE",
    }
    missing = required_worker_settings - worker_environment.keys()
    if missing:
        raise AssertionError(f"production worker is missing mail cleanup settings: {sorted(missing)}")

    local_app_ports = service(local, "app").get("ports") or []
    if "0.0.0.0:8000:8000" not in normalized_ports(local_app_ports) and "8000:8000" not in normalized_ports(local_app_ports):
        raise AssertionError("local development app must keep its published 8000 port")

    print("Compose topology contract passed: production app/database/RustFS are unpublished, Nginx is loopback-only, and worker retention settings are present.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (AssertionError, RuntimeError, json.JSONDecodeError) as exc:
        print(f"Compose topology check failed: {exc}", file=sys.stderr)
        raise SystemExit(1)

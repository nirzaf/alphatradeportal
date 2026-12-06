#!/usr/bin/env python3
"""Verify the public-port and worker-environment Compose contract."""

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
COMPOSE_FILES = (
    "docker-compose.yml",
    "docker-compose.prod.yml",
    "docker-compose.test.yml",
    "infra/github-runners/docker-compose.runners.yml",
    "infra/neon-mirror/compose.yml",
)
DIGEST_PINNED_IMAGE = re.compile(r"[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}")
# Images this repository builds itself are tagged locally and never pulled.
LOCAL_IMAGE_PREFIX = "alphatrade-"


def compose_config(*files: str, profile: str | None = None) -> dict:
    result = subprocess.run(
        [
            "docker",
            "compose",
            *(["--profile", profile] if profile else []),
            *sum((["-f", file] for file in files), []),
            "config",
            "--format",
            "json",
        ],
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
        raise AssertionError(
            f"production service {name} publishes host ports: {ports!r}"
        )


def assert_test_super_admin_mailbox(config: dict) -> None:
    """The browser must read the same OTP inbox used by the test auth service."""
    auth = service(config, "test-auth").get("environment") or {}
    browser = service(config, "test-e2e").get("environment") or {}
    mailbox = auth.get("SUPER_ADMIN_OTP_EMAIL")
    if not mailbox or browser.get("TEST_SUPER_ADMIN_OTP_EMAIL") != mailbox:
        raise AssertionError("test auth and browser Super Admin OTP mailboxes differ")


def assert_immutable_worker_source(config: dict) -> None:
    for name in ("worker", "worker-media", "worker-maintenance"):
        for mount in service(config, name).get("volumes", []):
            if mount.get("type") == "bind" and mount.get("target") == "/code/app":
                raise AssertionError(
                    f"production {name} must use immutable image source"
                )


def assert_loki_health_tools(config: dict) -> None:
    mounts = {
        mount.get("target"): mount
        for mount in service(config, "loki").get("volumes", [])
    }
    for target in ("/bin/sh", "/usr/bin/wget", "/usr/bin/grep"):
        mount = mounts.get(target, {})
        if (
            mount.get("type") != "bind"
            or mount.get("source") != "/usr/bin/busybox"
            or mount.get("read_only") is not True
        ):
            raise AssertionError(
                "production Loki health tools require read-only static BusyBox mounts"
            )


def assert_healthcheck_disabled(config: dict, name: str) -> None:
    healthcheck = service(config, name).get("healthcheck") or {}
    if healthcheck.get("disable") is not True:
        raise AssertionError(
            f"production service {name} must disable the backend HTTP healthcheck"
        )


def assert_no_runtime_dependency_install(config: dict, name: str) -> None:
    """Keep test dependencies in the image instead of rebuilding them at startup."""

    command = service(config, name).get("command") or []
    parts = command if isinstance(command, list) else [command]
    command_text = " ".join(str(part) for part in parts)
    if (
        "bun install" in command_text
        or "pnpm install" in command_text
        or "npm install" in command_text
    ):
        raise AssertionError(
            f"test service {name} must not install dependencies at runtime; "
            "build them once in the image so native lifecycle scripts cannot fail during test startup"
        )


def assert_pinned_rustfs_image(*configs: tuple[dict, str]) -> str:
    images = {str(service(config, name).get("image", "")) for config, name in configs}
    if len(images) != 1:
        raise AssertionError(
            f"RustFS image references must match across environments: {images!r}"
        )
    image = next(iter(images))
    if not re.fullmatch(r"rustfs/rustfs@sha256:[0-9a-f]{64}", image):
        raise AssertionError(
            "RustFS must use one immutable rustfs/rustfs@sha256 digest in production and tests"
        )
    return image


def assert_production_nginx_default_matches_dockerfile() -> None:
    """Keep Compose's production override aligned with the Dockerfile default."""
    dockerfile = (ROOT / "nginx/Dockerfile").read_text(encoding="utf-8")
    compose = (ROOT / "docker-compose.prod.yml").read_text(encoding="utf-8")
    dockerfile_match = re.search(
        r"^ARG NGINX_BASE_IMAGE=(\S+)$", dockerfile, re.MULTILINE
    )
    compose_match = re.search(
        r"NGINX_BASE_IMAGE:\s*\$\{NGINX_BASE_IMAGE:-([^}]+)\}", compose
    )
    if dockerfile_match is None or compose_match is None:
        raise AssertionError("production Nginx base image defaults must be explicit")
    if dockerfile_match.group(1) != compose_match.group(1):
        raise AssertionError(
            "production Compose NGINX_BASE_IMAGE default must match nginx/Dockerfile"
        )


def image_references() -> list[tuple[str, str]]:
    """Return every pulled image named by a Compose file or tracked Dockerfile.

    Files are scanned as text so profile-gated services and build stages are
    covered without production secrets in the environment.
    """
    references: list[tuple[str, str]] = []
    for compose_file in COMPOSE_FILES:
        text = (ROOT / compose_file).read_text(encoding="utf-8")
        for image in re.findall(r"^\s*image:\s*[\"']?([^\s\"'#]+)", text, re.MULTILINE):
            references.append((compose_file, image))
        for image in re.findall(r"_IMAGE:\s*\$\{\w+:-([^}]+)\}", text):
            references.append((compose_file, image))
    dockerfiles = subprocess.run(
        ["git", "ls-files", "*Dockerfile*"],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.split()
    for dockerfile in dockerfiles:
        stages: set[str] = set()
        for line in (ROOT / dockerfile).read_text(encoding="utf-8").splitlines():
            argument = re.match(r"\s*ARG\s+\w*IMAGE=(\S+)", line)
            if argument:
                references.append((dockerfile, argument.group(1)))
            source = re.match(
                r"\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?",
                line,
                re.IGNORECASE,
            )
            if source is None:
                continue
            image, stage = source.groups()
            is_earlier_stage = image.lower() in stages
            if not is_earlier_stage and "$" not in image:
                references.append((dockerfile, image))
            if stage:
                stages.add(stage.lower())
    return references


def assert_images_pinned() -> int:
    """Every pulled image is immutable, and one tag never names two digests."""
    references = [
        (path, image)
        for path, image in image_references()
        if not image.startswith(LOCAL_IMAGE_PREFIX)
    ]
    unpinned = sorted(
        f"{path}: {image}"
        for path, image in references
        if not DIGEST_PINNED_IMAGE.fullmatch(image)
    )
    if unpinned:
        raise AssertionError(
            "pulled images must be pinned by @sha256 digest:\n  "
            + "\n  ".join(unpinned)
        )
    digests_by_tag: dict[str, set[str]] = {}
    for _path, image in references:
        tag, digest = image.split("@", 1)
        digests_by_tag.setdefault(tag, set()).add(digest)
    drifted = sorted(tag for tag, digests in digests_by_tag.items() if len(digests) > 1)
    if drifted:
        raise AssertionError(f"one image tag is pinned to different digests: {drifted}")
    return len(references)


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
    pinned_image_count = assert_images_pinned()
    assert_production_nginx_default_matches_dockerfile()
    production = compose_config("docker-compose.yml", "docker-compose.prod.yml")
    local = compose_config("docker-compose.yml")
    test = compose_config("docker-compose.test.yml")

    assert_test_super_admin_mailbox(test)
    assert_no_runtime_dependency_install(test, "test-e2e")
    rustfs_image = assert_pinned_rustfs_image(
        (production, "rustfs"),
        (local, "rustfs"),
        (test, "test-rustfs"),
    )

    assert_immutable_worker_source(production)
    assert_loki_health_tools(
        compose_config(
            "docker-compose.yml", "docker-compose.prod.yml", profile="observability"
        )
    )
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
    # The host tunnel gateway is trusted; public ingress must stay loopback-only.
    if actual_nginx_ports != expected_nginx_ports:
        raise AssertionError(
            f"production Nginx ports are not loopback-only: {actual_nginx_ports!r}"
        )

    proxy_members = {
        name
        for name, definition in production["services"].items()
        if "proxy_identity" in (definition.get("networks") or {})
    }
    assert proxy_members == {"nginx", "app", "auth-service"}
    assert (
        service(production, "nginx")["networks"]["proxy_identity"]["ipv4_address"]
        == "172.31.254.2"
    )
    assert (
        service(production, "app")["environment"]["FORWARDED_ALLOW_IPS"]
        == "172.31.254.2"
    )
    assert (
        service(production, "auth-service")["environment"]["AUTH_TRUSTED_PROXIES"]
        == "172.31.254.2/32"
    )
    assert production["networks"]["proxy_identity"]["internal"] is True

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
        "INVOICE_SIGNING_SECRET",
    }
    missing = required_worker_settings - worker_environment.keys()
    if missing:
        raise AssertionError(
            f"production worker is missing mail cleanup settings: {sorted(missing)}"
        )
    if worker_environment.get("WORKER_GROUP") != "notification":
        raise AssertionError("production worker must run the notification worker group")
    if (
        str(worker_environment.get("DATABASE_POOL_SIZE")) != "2"
        or str(worker_environment.get("DATABASE_MAX_OVERFLOW")) != "1"
    ):
        raise AssertionError(
            "production notification worker pool must be capped at 2 + 1"
        )

    media_worker_environment = service(production, "worker-media").get(
        "environment", {}
    )
    missing = required_worker_settings - media_worker_environment.keys()
    if missing:
        raise AssertionError(
            f"production media worker is missing shared worker settings: {sorted(missing)}"
        )
    if media_worker_environment.get("WORKER_GROUP") != "media":
        raise AssertionError("production worker-media must run the media worker group")
    if str(media_worker_environment.get("DATABASE_POOL_SIZE")) != "2":
        raise AssertionError(
            "production worker-media database pool must be capped at 2"
        )

    maintenance_worker_environment = service(production, "worker-maintenance").get(
        "environment", {}
    )
    missing = required_worker_settings - maintenance_worker_environment.keys()
    if missing:
        raise AssertionError(
            "production maintenance worker is missing shared worker settings: "
            f"{sorted(missing)}"
        )
    if maintenance_worker_environment.get("WORKER_GROUP") != "maintenance":
        raise AssertionError(
            "production worker-maintenance must run the maintenance worker group"
        )
    if (
        str(maintenance_worker_environment.get("DATABASE_POOL_SIZE")) != "2"
        or str(maintenance_worker_environment.get("DATABASE_MAX_OVERFLOW")) != "1"
    ):
        raise AssertionError(
            "production maintenance worker pool must be capped at 2 + 1"
        )

    for worker_name in ("worker", "worker-media", "worker-maintenance"):
        assert_healthcheck_disabled(production, worker_name)

    app_environment = service(production, "app").get("environment", {})
    auth_environment = service(production, "auth-service").get("environment", {})
    configured_ceiling = (
        4
        * (
            int(app_environment["DATABASE_POOL_SIZE"])
            + int(app_environment["DATABASE_MAX_OVERFLOW"])
        )
        + sum(
            int(environment["DATABASE_POOL_SIZE"])
            + int(environment["DATABASE_MAX_OVERFLOW"])
            for environment in (
                worker_environment,
                media_worker_environment,
                maintenance_worker_environment,
            )
        )
        + int(auth_environment["AUTH_DATABASE_POOL_MAX"])
    )
    if configured_ceiling > 50:
        raise AssertionError(
            f"production database connection ceiling exceeds 50: {configured_ceiling}"
        )

    local_app_ports = service(local, "app").get("ports") or []
    if "0.0.0.0:8000:8000" not in normalized_ports(
        local_app_ports
    ) and "8000:8000" not in normalized_ports(local_app_ports):
        raise AssertionError("local development app must keep its published 8000 port")

    print(
        "Compose topology contract passed: production app/database/RustFS are unpublished, "
        "Nginx is loopback-only, worker roles are isolated, RustFS is digest-pinned "
        f"({rustfs_image}), all {pinned_image_count} pulled image references are "
        f"digest-pinned, and the database ceiling is {configured_ceiling}."
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (AssertionError, RuntimeError, json.JSONDecodeError) as exc:
        print(f"Compose topology check failed: {exc}", file=sys.stderr)
        raise SystemExit(1)

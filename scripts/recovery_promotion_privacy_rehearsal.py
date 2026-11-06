#!/usr/bin/env python3
"""Restore a synthetic backup in disposable PostgreSQL and test privacy reset."""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "catalog_rehearsal", ROOT / "scripts/recovery_catalog_rehearsal_058_to_074.py"
)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("catalog rehearsal isolation helper is unavailable")
catalog = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(catalog)


class RehearsalPhaseError(RuntimeError):
    pass


def failure_summary(error: Exception) -> str:
    """Only report predefined phase names, never exception details."""
    if not isinstance(error, RehearsalPhaseError):
        return "Synthetic rehearsal failed; diagnostic output withheld."
    phase_name = str(error)
    if phase_name not in {
        "migrate",
        "auth-migrate",
        "privacy-tests",
        "attribution-tests",
    }:
        phase_name = "unknown"
    return (
        f"Synthetic rehearsal failed during {phase_name}; subprocess output withheld."
    )


def safe_command(*args: str, timeout: int = 240) -> str:
    """Capture subprocess output; never include commands or output in failures."""
    try:
        result = subprocess.run(
            args, cwd=ROOT, capture_output=True, text=True, timeout=timeout, check=False
        )
    except (OSError, subprocess.TimeoutExpired):
        raise RuntimeError(
            "isolated rehearsal command could not complete; output withheld"
        ) from None
    if result.returncode:
        raise RuntimeError(
            f"isolated rehearsal command failed (exit {result.returncode}); output withheld"
        )
    return result.stdout.strip()


# Reused isolation and cleanup helpers must follow the same output policy.
setattr(catalog, "command", safe_command)


def pytest_counts(output: str) -> dict[str, int]:
    counts = {}
    for name, pattern in (
        ("passed", r"(?<!\d)(\d+) passed\b"),
        ("failed", r"(?<!\d)(\d+) failed\b"),
        ("skipped", r"(?<!\d)(\d+) skipped\b"),
        ("warnings", r"(?<!\d)(\d+) warnings?\b"),
    ):
        matches = re.findall(pattern, output)
        counts[name] = int(matches[-1]) if matches else 0
    return counts


def image_id(value: str) -> str:
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", value):
        raise ValueError("only immutable local image IDs are allowed")
    result = json.loads(catalog.command("docker", "image", "inspect", value))[0]
    if result["Id"] != value:
        raise ValueError("local image identity mismatch")
    return value


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--test-image", required=True)
    parser.add_argument("--auth-image", required=True)
    parser.add_argument("--with-attribution-suite", action="store_true")
    args = parser.parse_args()
    if os.environ.get("DOCKER_HOST") or os.environ.get("DOCKER_CONTEXT"):
        raise ValueError("Docker environment overrides are not permitted")
    context = json.loads(catalog.command("docker", "context", "inspect"))[0]
    if not context["Endpoints"]["docker"]["Host"].startswith("unix://"):
        raise ValueError("Docker must use a local Unix socket")
    test_image, auth_image = image_id(args.test_image), image_id(args.auth_image)
    pg_image = json.loads(
        catalog.command("docker", "image", "inspect", catalog.PG_IMAGE)
    )[0]["Id"]

    nonce = uuid4().hex[:16]
    project = "recovery-privacy-074-" + nonce
    network, database = project + "-net", "recovery_074_" + nonce
    password, marker = uuid4().hex, uuid4().hex
    database_url = (
        f"postgresql+asyncpg://{database}:{password}@rehearsal-db:5432/{database}"
    )
    auth_url = f"postgresql://{database}:{password}@rehearsal-db:5432/{database}"
    network_id = container_id = None
    phase_names: list[str] = []
    cleanup_error = None

    with tempfile.TemporaryDirectory(prefix=project + "-", dir="/tmp") as temporary:
        candidate = Path(temporary) / "candidate"
        catalog.source_snapshot(candidate)
        tests = candidate / "backend/tests"
        tests.mkdir()
        for name in ("conftest.py", "test_promotion_restore_privacy_postgres.py"):
            shutil.copy2(ROOT / "backend/tests" / name, tests / name)
        if args.with_attribution_suite:
            shutil.copy2(ROOT / "backend/tests/__init__.py", tests / "__init__.py")
            integration = tests / "integration"
            integration.mkdir()
            for name in (
                "__init__.py",
                "conftest.py",
                "test_promotion_attribution.py",
                "test_postgres_flows.py",
            ):
                shutil.copy2(
                    ROOT / "backend/tests/integration" / name, integration / name
                )
        shutil.copy2(ROOT / "pytest.ini", candidate / "pytest.ini")

        def phase(name: str, image: str, options: list[str], command: list[str]) -> str:
            container_name = project + "-" + name
            phase_names.append(container_name)
            try:
                return catalog.command(
                    "docker",
                    "run",
                    "--rm",
                    "--pull=never",
                    "--name",
                    container_name,
                    "--label",
                    "alphatrade.rehearsal=" + project,
                    "--network",
                    network,
                    "--read-only",
                    "--cap-drop",
                    "ALL",
                    "--security-opt",
                    "no-new-privileges",
                    "--tmpfs",
                    "/tmp",
                    *options,
                    image,
                    *command,
                )
            except RuntimeError:
                raise RehearsalPhaseError(name) from None

        try:
            network_id = catalog.command(
                "docker",
                "network",
                "create",
                "--internal",
                "--label",
                "alphatrade.rehearsal=" + project,
                network,
            )
            container_id = catalog.command(
                "docker",
                "run",
                "--rm",
                "-d",
                "--pull=never",
                "--name",
                project + "-db",
                "--network",
                network,
                "--network-alias",
                "rehearsal-db",
                "--label",
                "alphatrade.rehearsal=" + project,
                "--tmpfs",
                "/var/lib/postgresql",
                "-e",
                "POSTGRES_DB=" + database,
                "-e",
                "POSTGRES_USER=" + database,
                "-e",
                "POSTGRES_PASSWORD=" + password,
                catalog.PG_IMAGE,
            )
            if not re.fullmatch(r"[0-9a-f]{64}", network_id) or not re.fullmatch(
                r"[0-9a-f]{64}", container_id
            ):
                raise RuntimeError("unexpected disposable Docker resource ID")
            catalog.validate_database_container(
                network, network_id, container_id, project, pg_image
            )
            for _ in range(30):
                result = subprocess.run(
                    [
                        "docker",
                        "exec",
                        container_id,
                        "pg_isready",
                        "-U",
                        database,
                        "-d",
                        database,
                    ],
                    capture_output=True,
                    timeout=5,
                    check=False,
                )
                if result.returncode == 0:
                    break
                time.sleep(1)
            else:
                raise RuntimeError("disposable PostgreSQL did not become ready")
            catalog.command(
                "docker",
                "exec",
                container_id,
                "psql",
                "-X",
                "-v",
                "ON_ERROR_STOP=1",
                "-U",
                database,
                "-d",
                database,
                "-c",
                "CREATE TABLE rehearsal_074_guard(marker text NOT NULL); INSERT INTO rehearsal_074_guard VALUES ('"
                + marker
                + "')",
            )
            base_options = [
                "-v",
                str(candidate) + ":/candidate:ro",
                "-e",
                "ENVIRONMENT=test",
                "-e",
                "PYTHONDONTWRITEBYTECODE=1",
                "-e",
                "DATABASE_URL=" + database_url,
                "-e",
                "PYTHONPATH=/candidate/backend:/candidate",
            ]
            catalog.validate_database_container(
                network, network_id, container_id, project, pg_image
            )
            phase(
                "migrate",
                test_image,
                [*base_options, "-w", "/candidate/backend", "--entrypoint", "python"],
                ["-m", "alembic", "-c", "alembic.ini", "upgrade", "head"],
            )
            catalog.validate_database_container(
                network, network_id, container_id, project, pg_image
            )
            phase(
                "auth-migrate",
                auth_image,
                [
                    "-e",
                    "ENVIRONMENT=test",
                    "-e",
                    "AUTH_DATABASE_URL=" + auth_url,
                    "-e",
                    "BETTER_AUTH_SECRET=synthetic-only-test-secret-at-least-32-bytes",
                    "-e",
                    "AUTH_BASE_URL=http://localhost:3000",
                    "-e",
                    "AUTH_JWT_ISSUER=http://localhost:3000",
                    "-e",
                    "AUTH_JWT_AUDIENCE=synthetic-rehearsal",
                ],
                [],
            )
            catalog.validate_database_container(
                network, network_id, container_id, project, pg_image
            )
            phase(
                "seed",
                test_image,
                [
                    *base_options,
                    "-w",
                    "/candidate",
                    "--entrypoint",
                    "python",
                    "-e",
                    "TEST_DATABASE_URL=" + database_url,
                    "-e",
                    "REHEARSAL_NAME=" + database,
                    "-e",
                    "REHEARSAL_PASSWORD=" + password,
                    "-e",
                    "REHEARSAL_MARKER=" + marker,
                ],
                [
                    "-c",
                    "import asyncio; from backend.tests.test_promotion_restore_privacy_postgres import _parameters, _seed; asyncio.run(_seed(_parameters()))",
                ],
            )
            dump_path = "/tmp/" + project + ".dump"
            catalog.validate_database_container(
                network, network_id, container_id, project, pg_image
            )
            catalog.command(
                "docker",
                "exec",
                container_id,
                "pg_dump",
                "--no-password",
                "--format=custom",
                "--no-owner",
                "--no-acl",
                "--file=" + dump_path,
                "--username=" + database,
                "--dbname=" + database,
            )
            dump_digest = safe_command(
                "docker", "exec", container_id, "sha256sum", dump_path
            ).split()[0]
            if not re.fullmatch(r"[0-9a-f]{64}", dump_digest):
                raise RuntimeError("synthetic restore archive checksum is invalid")
            catalog.validate_database_container(
                network, network_id, container_id, project, pg_image
            )
            catalog.command(
                "docker",
                "exec",
                container_id,
                "psql",
                "-X",
                "-v",
                "ON_ERROR_STOP=1",
                "-U",
                database,
                "-d",
                "postgres",
                "-c",
                'DROP DATABASE "' + database + '"',
            )
            catalog.command(
                "docker",
                "exec",
                container_id,
                "psql",
                "-X",
                "-v",
                "ON_ERROR_STOP=1",
                "-U",
                database,
                "-d",
                "postgres",
                "-c",
                'CREATE DATABASE "' + database + '" OWNER "' + database + '"',
            )
            catalog.validate_database_container(
                network, network_id, container_id, project, pg_image
            )
            catalog.command(
                "docker",
                "exec",
                container_id,
                "pg_restore",
                "--no-password",
                "--no-owner",
                "--no-acl",
                "--exit-on-error",
                "--single-transaction",
                "--username=" + database,
                "--dbname=" + database,
                dump_path,
            )
            catalog.validate_database_container(
                network, network_id, container_id, project, pg_image
            )
            output = phase(
                "privacy-tests",
                test_image,
                [
                    *base_options,
                    "-w",
                    "/candidate",
                    "--entrypoint",
                    "python",
                    "-e",
                    "TEST_DATABASE_URL=" + database_url,
                    "-e",
                    "REHEARSAL_NAME=" + database,
                    "-e",
                    "REHEARSAL_PASSWORD=" + password,
                    "-e",
                    "REHEARSAL_MARKER=" + marker,
                    "-e",
                    "REHEARSAL_PRESEEDED=1",
                ],
                [
                    "-m",
                    "pytest",
                    "-p",
                    "no:cacheprovider",
                    "-q",
                    "--tb=short",
                    "--show-capture=no",
                    "backend/tests/test_promotion_restore_privacy_postgres.py",
                ],
            )
            privacy_counts = pytest_counts(output)
            if (
                privacy_counts["passed"] != 1
                or privacy_counts["failed"]
                or privacy_counts["skipped"]
            ):
                raise RuntimeError("synthetic privacy test did not report a pass")
            attribution_counts = None
            if args.with_attribution_suite:
                catalog.validate_database_container(
                    network, network_id, container_id, project, pg_image
                )
                attribution_output = phase(
                    "attribution-tests",
                    test_image,
                    [
                        *base_options,
                        "-w",
                        "/candidate",
                        "--entrypoint",
                        "python",
                        "-e",
                        "TEST_DATABASE_URL=" + database_url,
                    ],
                    [
                        "-m",
                        "pytest",
                        "-p",
                        "no:cacheprovider",
                        "-q",
                        "--tb=short",
                        "--show-capture=no",
                        "backend/tests/integration/test_promotion_attribution.py",
                    ],
                )
                attribution_counts = pytest_counts(attribution_output)
                if (
                    not attribution_counts["passed"]
                    or attribution_counts["failed"]
                    or attribution_counts["skipped"]
                ):
                    raise RuntimeError(
                        "synthetic attribution suite did not report a pass"
                    )
            result = {
                "status": "passed",
                "scope": "synthetic_dump_restore_only_not_a_production_operator_or_release_gate",
                "database": "new_unique_internal_docker_tmpfs",
                "restore": {
                    "method": "pg_dump_custom_format_then_pg_restore",
                    "fixture_id": project,
                    "archive_sha256": dump_digest,
                },
                "test_image": test_image,
                "auth_image": auth_image,
                "privacy_tests": privacy_counts,
                "attribution_tests": attribution_counts,
            }
        finally:
            for name in reversed(phase_names):
                try:
                    inspected = subprocess.run(
                        ["docker", "inspect", name],
                        capture_output=True,
                        text=True,
                        timeout=10,
                        check=False,
                    )
                    if inspected.returncode == 0:
                        phase_container = json.loads(inspected.stdout)[0]
                        catalog.remove_owned_container(
                            phase_container["Id"], project, name
                        )
                except Exception as exc:
                    cleanup_error = cleanup_error or exc
            if container_id:
                try:
                    catalog.remove_owned_container(
                        container_id, project, project + "-db", pg_image=pg_image
                    )
                except Exception as exc:
                    cleanup_error = cleanup_error or exc
            if network_id:
                try:
                    catalog.remove_owned_network(network_id, project, network)
                except Exception as exc:
                    cleanup_error = cleanup_error or exc
            if cleanup_error:
                raise RuntimeError(
                    "disposable privacy rehearsal cleanup failed"
                ) from cleanup_error
        print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print(
            "Synthetic rehearsal interrupted; diagnostic output withheld.",
            file=sys.stderr,
        )
        raise SystemExit(1) from None
    except Exception as error:
        print(failure_summary(error), file=sys.stderr)
        raise SystemExit(1) from None

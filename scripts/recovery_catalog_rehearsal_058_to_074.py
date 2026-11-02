#!/usr/bin/env python3
"""Run a synthetic 058-to-074 catalog rehearsal; never connect to an existing database."""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
import time
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
PRE_SOURCE = "fad70ddcd053b29f3bebcd4e4485e69707088bdb"
PG_IMAGE = "postgres:18.4-alpine@sha256:9a8afca54e7861fd90fab5fdf4c42477a6b1cb7d293595148e674e0a3181de15"


def command(*args: str, timeout: int = 240) -> str:
    result = subprocess.run(
        args, cwd=ROOT, capture_output=True, text=True, timeout=timeout, check=False
    )
    if result.returncode:
        raise RuntimeError(f"{args[0]} failed: {result.stderr[-3000:]}")
    return result.stdout.strip()


def source_snapshot(destination: Path) -> None:
    """Copy the current candidate; no Git checkout or worktree is created."""
    backend = destination / "backend"
    backend.mkdir(parents=True)
    if any(path.is_symlink() for path in (ROOT / "backend/app").rglob("*")):
        raise ValueError("candidate application contains an unexpected symbolic link")
    shutil.copytree(
        ROOT / "backend/app",
        backend / "app",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        symlinks=False,
    )
    shutil.copy2(ROOT / "backend/alembic.ini", backend / "alembic.ini")
    (destination / "scripts").mkdir()
    shutil.copy2(
        ROOT / "scripts/check_migration_safety.py",
        destination / "scripts/check_migration_safety.py",
    )
    shutil.copy2(
        ROOT / "scripts/recovery_catalog_probe_058_to_074.py",
        destination / "scripts/recovery_catalog_probe_058_to_074.py",
    )


def archive_old_source(destination: Path) -> None:
    result = subprocess.run(
        [
            "git",
            "--no-optional-locks",
            "archive",
            PRE_SOURCE,
            "backend/app",
            "backend/alembic.ini",
        ],
        cwd=ROOT,
        capture_output=True,
        check=True,
        timeout=60,
    )
    with tarfile.open(fileobj=io.BytesIO(result.stdout)) as archive:
        for member in archive:
            target = destination / member.name
            if not target.resolve().is_relative_to(destination.resolve()):
                raise ValueError("archive contains an unsafe path")
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
            elif member.isfile():
                source = archive.extractfile(member)
                if source is None:
                    raise ValueError("archive file is unreadable")
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open("wb") as output:
                    shutil.copyfileobj(source, output)
            else:
                raise ValueError("archive contains a non-regular file")


def manifest(root: Path) -> dict[str, str]:
    return {
        path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(root.rglob("*"))
        if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc"
    }


def backend_manifest(root: Path) -> dict[str, str]:
    values = {"app/" + name: digest for name, digest in manifest(root / "app").items()}
    values["alembic.ini"] = hashlib.sha256(
        (root / "alembic.ini").read_bytes()
    ).hexdigest()
    return values


def validate_database_container(
    network: str, network_id: str, container_id: str, project: str, pg_image: str
) -> None:
    net = json.loads(command("docker", "network", "inspect", network_id))[0]
    db = json.loads(command("docker", "inspect", container_id))[0]
    if (
        net.get("Name") != network
        or not net.get("Internal")
        or net.get("Labels", {}).get("alphatrade.rehearsal") != project
        or set(net.get("Containers") or {}) != {container_id}
        or db.get("Image") != pg_image
        or db.get("Config", {}).get("Labels", {}).get("alphatrade.rehearsal") != project
        or not db.get("State", {}).get("Running")
        or set(db.get("NetworkSettings", {}).get("Networks", {})) != {network}
        or "rehearsal-db"
        not in (
            db.get("NetworkSettings", {})
            .get("Networks", {})
            .get(network, {})
            .get("Aliases")
            or []
        )
        or any(db.get("NetworkSettings", {}).get("Ports", {}).values())
        or db.get("HostConfig", {}).get("PortBindings")
        or db.get("HostConfig", {}).get("Binds")
        or db.get("HostConfig", {}).get("VolumesFrom")
        or "/var/lib/postgresql" not in (db.get("HostConfig", {}).get("Tmpfs") or {})
        or db.get("Mounts")
    ):
        raise RuntimeError("disposable database isolation could not be established")


def remove_owned_container(
    container_id: str, project: str, name: str, *, pg_image: str | None = None
) -> None:
    details = json.loads(command("docker", "inspect", container_id))[0]
    if (
        details.get("Id") != container_id
        or details.get("Name") != "/" + name
        or details.get("Config", {}).get("Labels", {}).get("alphatrade.rehearsal")
        != project
        or (
            pg_image is not None
            and (
                details.get("Image") != pg_image
                or "/var/lib/postgresql"
                not in (details.get("HostConfig", {}).get("Tmpfs") or {})
                or details.get("HostConfig", {}).get("Binds")
            )
        )
    ):
        raise RuntimeError("refusing to remove an unowned container")
    command("docker", "rm", "-f", container_id)


def remove_owned_network(network_id: str, project: str, name: str) -> None:
    details = json.loads(command("docker", "network", "inspect", network_id))[0]
    if (
        details.get("Id") != network_id
        or details.get("Name") != name
        or details.get("Labels", {}).get("alphatrade.rehearsal") != project
        or details.get("Containers")
    ):
        raise RuntimeError("refusing to remove an unowned or occupied network")
    command("docker", "network", "rm", network_id)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--test-image", required=True, help="immutable local Python test image ID"
    )
    args = parser.parse_args()
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", args.test_image):
        raise ValueError("test image must be an immutable local image ID")
    if os.environ.get("DOCKER_HOST") or os.environ.get("DOCKER_CONTEXT"):
        raise ValueError("Docker environment overrides are not permitted")
    context = json.loads(command("docker", "context", "inspect"))[0]
    if not context["Endpoints"]["docker"]["Host"].startswith("unix://"):
        raise ValueError("Docker must use a local Unix socket")
    test_image = json.loads(command("docker", "image", "inspect", args.test_image))[0]
    pg_image = json.loads(command("docker", "image", "inspect", PG_IMAGE))[0]
    if test_image["Id"] != args.test_image:
        raise ValueError("test image identity mismatch")

    nonce = uuid4().hex[:16]
    project = "recovery-catalog-074-" + nonce
    network = project + "-net"
    database = "recovery_074_" + nonce
    password, marker = uuid4().hex, uuid4().hex
    container_id = network_id = None
    probe_name = project + "-probe"
    probe_started = False
    cleanup_error = None
    with tempfile.TemporaryDirectory(prefix=project + "-", dir="/tmp") as temporary:
        temp = Path(temporary)
        old, candidate = temp / "older", temp / "candidate"
        old.mkdir()
        archive_old_source(old)
        source_snapshot(candidate)
        # 058 must be the same history in both inputs; neither source may be silently rewritten.
        old_versions = manifest(old / "backend/app/migrations/versions")
        candidate_versions = manifest(candidate / "backend/app/migrations/versions")
        if not old_versions or any(
            candidate_versions.get(path) != digest
            for path, digest in old_versions.items()
        ):
            raise ValueError("candidate changed the archived 058 migration history")
        candidate_manifest = backend_manifest(candidate / "backend")
        try:
            network_id = command(
                "docker",
                "network",
                "create",
                "--internal",
                "--label",
                "alphatrade.rehearsal=" + project,
                network,
            )
            container_id = command(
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
                PG_IMAGE,
            )
            if not re.fullmatch(r"[0-9a-f]{64}", network_id) or not re.fullmatch(
                r"[0-9a-f]{64}", container_id
            ):
                raise RuntimeError("unexpected Docker resource identity")
            validate_database_container(
                network, network_id, container_id, project, pg_image["Id"]
            )
            for _ in range(30):
                ready = subprocess.run(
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
                if ready.returncode == 0:
                    break
                time.sleep(1)
            else:
                raise RuntimeError("disposable PostgreSQL did not become ready")
            # The marker is written through the exact container ID just created,
            # never through a caller-supplied database URL or network endpoint.
            command(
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
            validate_database_container(
                network, network_id, container_id, project, pg_image["Id"]
            )
            probe_started = True
            output = command(
                "docker",
                "run",
                "--rm",
                "--pull=never",
                "--name",
                probe_name,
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
                "-v",
                str(old) + ":/older:ro",
                "-v",
                str(candidate) + ":/candidate:ro",
                "-v",
                str(candidate / "scripts/recovery_catalog_probe_058_to_074.py")
                + ":/probe.py:ro",
                "-e",
                "REHEARSAL_NAME=" + database,
                "-e",
                "REHEARSAL_PASSWORD=" + password,
                "-e",
                "REHEARSAL_MARKER=" + marker,
                "-e",
                "PYTHONDONTWRITEBYTECODE=1",
                "--entrypoint",
                "python",
                args.test_image,
                "-B",
                "/probe.py",
            )
            lines = [
                line.removeprefix("REHEARSAL_RESULT=")
                for line in output.splitlines()
                if line.startswith("REHEARSAL_RESULT=")
            ]
            if len(lines) != 1:
                raise RuntimeError("probe did not return exactly one result")
            result = json.loads(lines[0])
            if result.get("status") != "passed":
                raise RuntimeError("synthetic rehearsal did not pass")
            result.update(
                {
                    "old_source": PRE_SOURCE,
                    "candidate_backend_sha256": hashlib.sha256(
                        json.dumps(candidate_manifest, sort_keys=True).encode()
                    ).hexdigest(),
                    "candidate_backend_changed_during_run": candidate_manifest
                    != backend_manifest(ROOT / "backend"),
                    "probe_sha256": hashlib.sha256(
                        (
                            candidate / "scripts/recovery_catalog_probe_058_to_074.py"
                        ).read_bytes()
                    ).hexdigest(),
                    "test_image": args.test_image,
                    "database": "unique_docker_internal_network_tmpfs",
                }
            )
        finally:
            if probe_started:
                try:
                    inspected = subprocess.run(
                        ["docker", "inspect", probe_name],
                        capture_output=True,
                        text=True,
                        timeout=10,
                        check=False,
                    )
                    if inspected.returncode == 0:
                        details = json.loads(inspected.stdout)[0]
                        remove_owned_container(details["Id"], project, probe_name)
                except Exception as exc:
                    cleanup_error = exc
            if container_id:
                try:
                    remove_owned_container(
                        container_id, project, project + "-db", pg_image=pg_image["Id"]
                    )
                except Exception as exc:
                    cleanup_error = cleanup_error or exc
            if network_id:
                try:
                    remove_owned_network(network_id, project, network)
                except Exception as exc:
                    cleanup_error = cleanup_error or exc
            if cleanup_error:
                raise RuntimeError(
                    "disposable rehearsal cleanup failed"
                ) from cleanup_error
        print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()

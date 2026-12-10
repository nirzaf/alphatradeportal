#!/usr/bin/env python3
"""Run a disposable 076-to-077 migration rehearsal and emit non-authorizing evidence."""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import re
import secrets
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PLAN_PATH = HERE / "recovery_release_plan.py"
PROBE_PATH = HERE / "recovery-forward-probe-076-to-077.py"
OPERATOR_PATH = HERE / "recovery-controlled-release.sh"
FENCE_PATH = HERE / "recovery_writer_fence.py"
POSTGRES_IMAGE = "postgres:18.7-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71"


def _command_description(args: tuple[str, ...]) -> str:
    """Describe the bounded rehearsal operation without echoing arguments/secrets."""
    if len(args) >= 2 and args[:2] == ("docker", "run"):
        image = next((value for value in args if value.startswith("sha256:")), "image")
        if "alembic" in args:
            index = args.index("alembic")
            action = " ".join(args[index + 3 : index + 5])
            return f"docker run {image[:19]} alembic {action}".strip()
        if "python" in args:
            return f"docker run {image[:19]} python rehearsal probe"
        return f"docker run {image[:19]} isolated container"
    if args[:3] == ("docker", "image", "inspect"):
        return "docker image inspect immutable image"
    if len(args) >= 3 and args[:2] == ("docker", "network"):
        return f"docker network {args[2]} isolated rehearsal network"
    if args[:2] == ("docker", "ps"):
        return "docker ps isolated rehearsal labels"
    if args[:2] == ("docker", "stop"):
        return "docker stop isolated rehearsal database"
    if args[:2] == ("docker", "rm"):
        return "docker rm isolated rehearsal containers"
    return "isolated rehearsal operation"


def _sanitize_diagnostic(value: str) -> str:
    value = re.sub(
        r"(?i)(postgres(?:ql)?(?:\+\w+)?://[^:/\s]+:)[^@/\s]+(@)",
        r"\1[REDACTED]\2",
        value,
    )
    value = re.sub(
        r"(?i)(password|token|secret|api[_-]?key)(\s*[=:]\s*)\S+",
        r"\1\2[REDACTED]",
        value,
    )
    value = re.sub(r"(?i)(authorization\s*:\s*bearer\s+)\S+", r"\1[REDACTED]", value)
    value = " ".join(value.split())
    return value[-800:] or "no diagnostic output"


def command(*args: str, timeout: int = 120) -> str:
    result = subprocess.run(
        args,
        check=False,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    if result.returncode:
        raise RuntimeError(
            "isolated rehearsal command failed: "
            f"operation={_command_description(args)}; "
            f"exit_code={result.returncode}; "
            f"details={_sanitize_diagnostic(result.stderr or result.stdout)}"
        )
    return result.stdout.strip()


def require_schema_077(current_output: str) -> None:
    """Validate the authoritative Alembic current result, not upgrade log output."""
    if "077_facebook_publication_history" not in current_output:
        raise RuntimeError("database did not reach schema 077")


def write_json(directory: Path, name: str, value: Any) -> bytes:
    raw = (json.dumps(value, sort_keys=True, indent=2, allow_nan=False) + "\n").encode()
    path = directory / name
    with path.open("xb") as stream:
        os.fchmod(stream.fileno(), 0o600)
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())
    return raw


def code_hashes() -> dict[str, str]:
    paths = {
        "recovery-controlled-release.sh": OPERATOR_PATH,
        "recovery-forward-probe-076-to-077.py": PROBE_PATH,
        "recovery-forward-runtime-076-to-077.py": Path(__file__).resolve(),
        "recovery_release_plan.py": PLAN_PATH,
        "recovery_writer_fence.py": FENCE_PATH,
    }
    return {
        name: hashlib.sha256(path.read_bytes()).hexdigest()
        for name, path in paths.items()
    }


def image_id(reference: str) -> str:
    return command("docker", "image", "inspect", "--format", "{{.Id}}", reference)


def run_rehearsal(plan_path: Path, output: Path) -> dict[str, Any]:
    spec = importlib.util.spec_from_file_location("recovery_release_plan", PLAN_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError("recovery plan validator unavailable")
    policy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(policy)
    plan = json.loads(plan_path.read_bytes(), object_pairs_hook=policy._unique_object)
    profile = policy.prepare_validation(plan)
    if plan["version"] != 5:
        raise RuntimeError("the 076-to-077 runner accepts only recovery profile 5")
    if output.exists() or output.is_symlink():
        raise RuntimeError("output directory must be new")
    if not output.parent.is_dir():
        raise RuntimeError("output parent directory must already exist")

    # Verify every source image identity before creating isolated resources.
    for roles in plan["source_images"].values():
        for image in roles.values():
            if image_id(image) != image:
                raise RuntimeError("a plan-bound immutable image ID is unavailable")
    migrate_image = plan["source_images"]["candidate"]["migrate"]
    network = "recovery-rehearsal-077-" + uuid4().hex[:12]
    database = network + "-db"
    label = "alphatrade.rehearsal=" + network
    password = "synthetic-" + secrets.token_hex(16)
    database_url = (
        f"postgresql+asyncpg://rehearsal:{password}@test-db:5432/forward_test"
    )
    network_created = False
    database_created = False
    measurements: dict[str, Any]
    try:
        existing = command("docker", "ps", "-aq", "--filter", "label=" + label).split()
        if existing:
            raise RuntimeError("rehearsal label is already in use")
        command("docker", "network", "create", "--label", label, network)
        network_created = True
        command(
            "docker",
            "run",
            "--detach",
            "--rm",
            "--name",
            database,
            "--network",
            network,
            "--network-alias",
            "test-db",
            "--label",
            label,
            "--env",
            "POSTGRES_DB=forward_test",
            "--env",
            "POSTGRES_USER=rehearsal",
            "--env",
            "POSTGRES_PASSWORD=" + password,
            "--tmpfs",
            "/var/lib/postgresql:rw,noexec,nosuid,size=512m",
            POSTGRES_IMAGE,
        )
        database_created = True
        ready = False
        for _ in range(90):
            state = subprocess.run(
                [
                    "docker",
                    "exec",
                    database,
                    "pg_isready",
                    "-U",
                    "rehearsal",
                    "-d",
                    "forward_test",
                ],
                check=False,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
            )
            if state.returncode == 0:
                ready = True
                break
            time.sleep(1)
        if not ready:
            raise RuntimeError("disposable PostgreSQL did not become ready")

        environment = ["--env", "DATABASE_URL=" + database_url]
        command(
            "docker",
            "run",
            "--rm",
            "--pull=never",
            "--network",
            network,
            "--label",
            label,
            *environment,
            migrate_image,
            "alembic",
            "-c",
            "/code/alembic.ini",
            "upgrade",
            "076_coordinated_pwa_updates",
            timeout=300,
        )
        result_probe = command(
            "docker",
            "run",
            "--rm",
            "--pull=never",
            "--network",
            network,
            "--label",
            label,
            "--mount",
            "type=bind,source="
            + str(PROBE_PATH)
            + ",target=/rehearsal/probe.py,readonly",
            *environment,
            migrate_image,
            "python",
            "/rehearsal/probe.py",
            timeout=180,
        )
        prefix = "REHEARSAL_077="
        report_line = next(
            (line for line in result_probe.splitlines() if line.startswith(prefix)),
            None,
        )
        if report_line is None:
            raise RuntimeError("migration preservation report is missing")
        measurements = json.loads(report_line[len(prefix) :])
        if measurements.get("source_rows_preserved") is not True:
            raise RuntimeError("legacy publication data was not preserved")
        command(
            "docker",
            "run",
            "--rm",
            "--pull=never",
            "--network",
            network,
            "--label",
            label,
            *environment,
            migrate_image,
            "alembic",
            "-c",
            "/code/alembic.ini",
            "upgrade",
            "head",
            timeout=300,
        )
        current = command(
            "docker",
            "run",
            "--rm",
            "--pull=never",
            "--network",
            network,
            "--label",
            label,
            *environment,
            migrate_image,
            "alembic",
            "-c",
            "/code/alembic.ini",
            "current",
            timeout=120,
        )
        require_schema_077(current)
    finally:
        if database_created:
            subprocess.run(
                ["docker", "stop", "--time", "20", database],
                check=False,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
            )
        if network_created:
            owned = subprocess.run(
                ["docker", "ps", "-aq", "--filter", "label=" + label],
                check=False,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
            )
            if owned.returncode == 0 and owned.stdout.strip():
                subprocess.run(
                    ["docker", "rm", "-f", *owned.stdout.split()],
                    check=False,
                    stdin=subprocess.DEVNULL,
                    capture_output=True,
                    text=True,
                )
        if network_created:
            subprocess.run(
                ["docker", "network", "rm", network],
                check=False,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
            )
        if network_created:
            leftovers = command(
                "docker", "ps", "-aq", "--filter", "label=" + label
            ).split()
            if leftovers:
                raise RuntimeError(
                    "an isolated rehearsal container could not be removed"
                )
    expected_checks = set(profile["required_checks"])
    observations = {
        "migration": {
            "from": profile["migration_chain"][0],
            "to": profile["migration_chain"][-1],
            "registry_version": profile["registry_version"],
        },
        "data_preservation": measurements,
    }
    if set(observations) != expected_checks:
        raise RuntimeError("runner output set does not match the reviewed profile")
    receipt = {
        "version": 1,
        "runner": profile["runner"],
        "isolation": "disposable_compose",
        "rehearsal_project": network,
        "completed_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "plan_sha256": policy.digest(plan),
        "source_images_sha256": policy.digest(plan["source_images"]),
        "outputs": {},
    }
    artifacts: dict[str, bytes] = {}
    for name in sorted(expected_checks):
        raw = (
            json.dumps(
                {
                    "check": name,
                    "plan_sha256": receipt["plan_sha256"],
                    "source_images_sha256": receipt["source_images_sha256"],
                    "exit_code": 0,
                    "observations": observations[name],
                },
                sort_keys=True,
                separators=(",", ":"),
            )
        ).encode()
        artifacts[name] = raw
        receipt["outputs"][name] = hashlib.sha256(raw).hexdigest()
    validated = policy.validate_evidence(plan, receipt, artifacts)
    output.mkdir(mode=0o700, parents=False, exist_ok=False)
    write_json(output, "receipt.json", receipt)
    write_json(output, "code-provenance.json", code_hashes())
    for name, raw in artifacts.items():
        with (output / (name + ".json")).open("xb") as stream:
            os.fchmod(stream.fileno(), 0o600)
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
    write_json(
        output,
        "summary.json",
        {
            "status": "passed_isolated_077_migration_rehearsal",
            "activation_authorized": False,
            "evidence": validated["evidence_status"],
            "migration": profile["migration_chain"],
            "live_writer_fence": "not_checked_by_isolated_runner",
            "production_maintenance": "not_checked_by_isolated_runner",
            "application_readiness": "must_pass_exact_release_gate_and_live_activation",
            "recovery_point": plan["recovery_point"]["id"],
        },
    )
    descriptor = os.open(output, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)
    return {
        "status": "passed",
        "evidence_directory": str(output),
        "activation_authorized": False,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(run_rehearsal(args.plan, args.output), sort_keys=True))
        return 0
    except Exception as exc:
        # command() includes only a bounded operation label and sanitized diagnostics.
        # Other failures use fixed runner messages and never include the database URL.
        detail = _sanitize_diagnostic(str(exc))
        print(
            f"077 recovery rehearsal failed: {type(exc).__name__}: {detail}",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

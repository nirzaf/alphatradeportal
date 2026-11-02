#!/usr/bin/env python3
"""Isolated exact-image runtime measurements only. Never activates production.

Requires immutable local runtime IDs, a bundled auth migration image, and the
final plan. Captures every profile-required check and validates a complete receipt
before cleaning up only this runner's nonce project.
"""

import argparse
import hashlib
import io
import importlib
import importlib.util
import json
import os
import re
import subprocess
import tarfile
import time
import traceback
import uuid
import urllib.request
import urllib.error
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent


def load_local_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ValueError("Required rehearsal module is unavailable")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


validator = load_local_module(
    "recovery_release_plan", HERE / "recovery_release_plan.py"
)
fence_collector = load_local_module(
    "recovery_writer_fence", HERE / "recovery_writer_fence.py"
)

PG = "postgres:18.4-alpine@sha256:9a8afca54e7861fd90fab5fdf4c42477a6b1cb7d293595148e674e0a3181de15"


def command(*args, timeout=240):
    return subprocess.run(args, check=True, capture_output=True, timeout=timeout).stdout


def image(value):
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", value):
        raise ValueError("Use full immutable local Docker image ID")
    data = json.loads(command("docker", "image", "inspect", value))[0]
    if data["Id"] != value:
        raise ValueError("Image identity mismatch")
    return data


def git_manifest(sha, recovery_root: Path):
    archive = command(
        "git",
        "--git-dir=" + str(recovery_root / "source.git"),
        "archive",
        sha,
        "backend/app",
    )
    files = {}
    with tarfile.open(fileobj=io.BytesIO(archive)) as stream:
        for member in stream:
            if member.isfile():
                source = stream.extractfile(member)
                if source is None:
                    raise ValueError("Unable to read archived application source")
                files[member.name.removeprefix("backend/app/")] = hashlib.sha256(
                    source.read()
                ).hexdigest()
    return files


def verify_source(image_id, sha, recovery_root: Path):
    script = "import pathlib,json,hashlib;root=pathlib.Path('/code/app');print(json.dumps({str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest() for p in root.rglob('*') if p.is_file() and '__pycache__' not in p.parts and p.suffix!='.pyc'}))"
    actual = json.loads(
        command(
            "docker",
            "run",
            "--rm",
            "--network",
            "none",
            "--read-only",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--entrypoint",
            "python",
            image_id,
            "-c",
            script,
        )
    )
    expected = git_manifest(sha, recovery_root)
    if actual != expected:
        raise ValueError("Application files differ from exact git revision " + sha)
    return validator.digest(actual)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", required=True, type=Path)
    parser.add_argument("--recovery-root", required=True, type=Path)
    args = parser.parse_args()
    recovery_root = args.recovery_root.resolve(strict=True)
    require_plan = recovery_root / "input/plan.json"
    if args.plan.resolve(strict=True) != require_plan.resolve(strict=True):
        raise ValueError("Only the root-reviewed input plan is accepted")
    # Refuse remote/SSH daemons: this runner is local disposable work only.
    if os.environ.get("DOCKER_HOST") or os.environ.get("DOCKER_CONTEXT"):
        raise ValueError(
            "Use explicit current local Docker context without environment overrides"
        )
    context = json.loads(command("docker", "context", "inspect"))[0]
    if not context["Endpoints"]["docker"]["Host"].startswith("unix://"):
        raise ValueError("Only a local Unix-socket Docker context is permitted")
    started = time.monotonic()
    plan = json.loads(args.plan.read_text())
    summary = validator.prepare_validation(plan)
    profile = validator.plan_profile(plan["version"])
    candidate = image(plan["source_images"]["candidate"]["app"])
    candidate_migration = image(plan["source_images"]["candidate"]["migrate"])
    fallback = image(plan["source_images"]["post_schema_fallback"]["app"])
    auxiliary = image(plan["source_images"]["candidate"]["auth-migrate"])
    nginx_image = image(plan["source_images"]["candidate"]["nginx"])
    for role in ("candidate", "pre_change", "post_schema_fallback"):
        for image_id in plan["source_images"][role].values():
            image(image_id)
    validator.validate_migration_image_config(candidate_migration["Config"])
    for service, image_id in (
        ("app", candidate["Id"]),
        ("migrate", candidate_migration["Id"]),
    ):
        validator.validate_migration_image_graph(
            plan,
            command(
                *validator.migration_image_probe_command(
                    plan, image_id, service=service
                )
            ),
        )
    manifests = {
        "candidate": verify_source(
            candidate["Id"], plan["approved_candidate_sha"], recovery_root
        ),
        "fallback": verify_source(
            fallback["Id"], plan["post_schema_fallback_sha"], recovery_root
        ),
    }
    project = "recovery-rehearsal-" + uuid.uuid4().hex[:16]
    work = HERE / ("runtime-" + project)
    work.mkdir(mode=0o700)
    probe_copy = work / "probe.py"
    probe_copy.write_bytes((HERE / "recovery-forward-probe-058-to-069.py").read_bytes())
    probe_copy.chmod(0o444)
    password = uuid.uuid4().hex
    network = project + "-net"
    maintenance_network = project + "-maintenance-net"
    db = project + "-db"
    labels = [
        "--label",
        "com.docker.compose.project=" + project,
        "--label",
        "alphatrade.rehearsal=" + project,
    ]
    database_url = (
        "postgresql+asyncpg://rehearsal:" + password + "@test-db:5432/forward_test"
    )
    # Never accept arbitrary database URLs or production environment files.
    environment = {
        "DATABASE_URL": database_url,
        "ENVIRONMENT": "test",
        "AUTH_JWKS_URL": "http://127.0.0.1:39001/api/auth/jwks",
        "AUTH_JWT_ISSUER": "http://isolated-rehearsal.test",
        "AUTH_JWT_AUDIENCE": "isolated-rehearsal",
        "EXPECTED_TARGET_SCHEMA": profile["target_schema"],
        "EXPECTED_REGISTRY_VERSION": str(profile["registry_version"]),
        "INVOICE_SIGNING_SECRET": uuid.uuid4().hex + uuid.uuid4().hex,
    }
    containers = []
    created_network = False
    created_maintenance_network = False
    created_db = False
    measured = {}
    try:
        command("docker", "network", "create", "--internal", *labels, network)
        created_network = True
        command(
            "docker",
            "run",
            "-d",
            "--name",
            db,
            "--network",
            network,
            "--network-alias",
            "test-db",
            *labels,
            "--label",
            "com.docker.compose.service=db",
            "--tmpfs",
            "/var/lib/postgresql",
            "-e",
            "POSTGRES_DB=forward_test",
            "-e",
            "POSTGRES_USER=rehearsal",
            "-e",
            "POSTGRES_PASSWORD=" + password,
            PG,
        )
        created_db = True
        for _ in range(60):
            result = subprocess.run(
                [
                    "docker",
                    "exec",
                    db,
                    "pg_isready",
                    "-U",
                    "rehearsal",
                    "-d",
                    "forward_test",
                ],
                capture_output=True,
            )
            if result.returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("Disposable database readiness timeout")

        def run_probe(role, image_id, release) -> dict[str, Any] | None:
            name = project + "-" + role
            containers.append(name)
            env = {**environment, "RELEASE_SHA": release}
            options = [
                arg for key, value in env.items() for arg in ("-e", key + "=" + value)
            ]
            # No source tree mount: app imports only /code from exact image.
            raw = command(
                "docker",
                "run",
                "--name",
                name,
                "--network",
                network,
                *labels,
                "--label",
                "com.docker.compose.service="
                + (
                    {
                        "migrate058": "migrate",
                        "seed_auth_account": "app",
                        "candidate": "app",
                        "candidate_post_auth_migrate": "app",
                        "fallback": "app",
                    }[role]
                ),
                "--cap-drop",
                "ALL",
                "--security-opt",
                "no-new-privileges",
                "--mount",
                "type=bind,source=" + str(probe_copy) + ",target=/probe.py,readonly",
                *options,
                "--entrypoint",
                "python",
                image_id,
                "/probe.py",
                role,
                timeout=420,
            )
            (work / (role + ".log")).write_bytes(raw)
            results = [
                line.removeprefix("REHEARSAL_RESULT=")
                for line in raw.decode().splitlines()
                if line.startswith("REHEARSAL_RESULT=")
            ]
            if role != "migrate058" and len(results) != 1:
                raise ValueError("Missing measured runtime result")
            if not results:
                return None
            result = json.loads(results[0])
            if not isinstance(result, dict):
                raise ValueError("Measured runtime result must be an object")
            return result

        # Both auth migrations share this database and its encrypted JWKS rows.
        # Reusing one synthetic secret lets the second migration decrypt the
        # key created by the first without involving any production secret.
        better_auth_secret = uuid.uuid4().hex + uuid.uuid4().hex

        def run_auth_migration(name_suffix: str) -> None:
            auth_name = project + name_suffix
            containers.append(auth_name)
            auth_env = {
                "ENVIRONMENT": "test",
                "NODE_ENV": "test",
                "AUTH_DATABASE_URL": database_url.replace(
                    "postgresql+asyncpg:", "postgres:"
                ),
                "BETTER_AUTH_SECRET": better_auth_secret,
                "AUTH_BASE_URL": "http://auth-service:3000",
                "AUTH_JWT_ISSUER": environment["AUTH_JWT_ISSUER"],
                "AUTH_JWT_AUDIENCE": environment["AUTH_JWT_AUDIENCE"],
                "SUPER_ADMIN_OTP_EMAIL": "synthetic-super@example.com",
                "SMTP_FROM": "synthetic@example.com",
                "SMTP_USERNAME": "synthetic@example.com",
                "SMS_PROVIDER": "disabled",
                "MAIL_PROVIDER": "smtp",
                "SMTP_HOST": "127.0.0.1",
                "SMTP_PORT": "9",
            }
            auth_options = [
                arg
                for key, value in auth_env.items()
                for arg in ("-e", key + "=" + value)
            ]
            output = command(
                "docker",
                "run",
                "--name",
                auth_name,
                "--network",
                network,
                *labels,
                "--label",
                "com.docker.compose.service=auth-migrate",
                *auth_options,
                auxiliary["Id"],
                timeout=300,
            )
            (work / (name_suffix.removeprefix("-") + ".log")).write_bytes(output)

        run_probe("migrate058", candidate["Id"], plan["approved_candidate_sha"])
        run_auth_migration("-auth-migrate-initial")
        seeded_account = run_probe(
            "seed_auth_account", candidate["Id"], plan["approved_candidate_sha"]
        )
        if seeded_account is None:
            raise ValueError("Synthetic existing credential account was not seeded")
        candidate_measurement = run_probe(
            "candidate", candidate["Id"], plan["approved_candidate_sha"]
        )
        run_auth_migration("-auth-migrate-post-schema")
        candidate_post_auth = run_probe(
            "candidate_post_auth_migrate",
            candidate["Id"],
            plan["approved_candidate_sha"],
        )
        fallback_measurement = run_probe(
            "fallback", fallback["Id"], plan["post_schema_fallback_sha"]
        )
        if (
            candidate_measurement is None
            or candidate_post_auth is None
            or fallback_measurement is None
        ):
            raise ValueError("Candidate and fallback measurements are required")
        measured["candidate"] = candidate_measurement
        measured["candidate_post_auth_migrate"] = candidate_post_auth
        measured["fallback"] = fallback_measurement
        if (
            candidate_measurement["auth_account_sha256"]
            != candidate_post_auth["auth_account_sha256"]
            or candidate_post_auth["auth_account_sha256"]
            != fallback_measurement["auth_account_sha256"]
            or candidate_post_auth["after_http_sha256"]
            != fallback_measurement["before_http_sha256"]
        ):
            raise ValueError(
                "Credential or persisted database state changed across post-schema auth migration or fallback"
            )
        if (
            seeded_account["auth_account_sha256"]
            != candidate_measurement["auth_account_sha256"]
        ):
            raise ValueError(
                "Alembic changed the existing Better Auth credential account"
            )
        # Derive validator observations only after real HTTP/database assertions.
        current = candidate_measurement
        http = {row["scenario"]: row["status"] for row in current["requests"]}
        fallback_http = {
            row["scenario"]: row["status"] for row in fallback_measurement["requests"]
        }
        observations = {
            "migration": current["migration"],
            "security": {
                "revoked_session_status": http["revoked_session"],
                "revoked_invoice_status": http["superseded_invoice"],
                "restricted_request_status": http["restricted"],
                "low_stock_ungranted_status": http["low_stock_settings_ungranted"],
            },
            "application_fallback": {
                "release_sha": fallback_measurement["release_sha"],
                "schema": fallback_measurement["schema"],
                "registry_version": fallback_measurement["registry_version"],
                "restricted_request_status": fallback_http["restricted"],
            },
        }
        if plan["version"] >= 3:
            preservation = current["preservation"]
            observations["data_preservation"] = {
                "preexisting_rows": {
                    "pre_058_sha256": preservation["058_before_sha256"],
                    "post_059_sha256": preservation["058_after059_sha256"],
                    "unchanged_at_059": preservation["058_before_sha256"]
                    == preservation["058_after059_sha256"],
                    "058_table_manifest_sha256": preservation[
                        "058_table_manifest_sha256"
                    ],
                    "059_table_manifest_sha256": preservation[
                        "059_table_manifest_sha256"
                    ],
                    "058_sequence_manifest_sha256": preservation[
                        "058_sequence_manifest_sha256"
                    ],
                    "059_sequence_manifest_sha256": preservation[
                        "059_sequence_manifest_sha256"
                    ],
                    "058_sequence_count": preservation["058_sequence_count"],
                    "059_sequence_count": preservation["059_sequence_count"],
                    "059_sequences_nonregressing": preservation[
                        "059_sequences_nonregressing"
                    ],
                    "observed_later_revisions": list(preservation["revisions"]),
                    "later_revision_sha256": preservation["revisions"],
                    "later_revision_evidence": preservation["revision_evidence"],
                    "legacy_table_count": preservation["tables"],
                    "legacy_row_count": preservation["rows"],
                    "pending_sms": preservation["pending_sms"],
                    "invoice_version": preservation["invoice_version"],
                    "access_version": preservation["access_version"],
                    "auth_account_sha256_after_alembic": preservation[
                        "auth_account_sha256_after_alembic"
                    ],
                },
                "credential_account": {
                    "seeded_before_alembic_sha256": seeded_account[
                        "auth_account_sha256"
                    ],
                    "after_alembic_sha256": candidate_measurement[
                        "auth_account_sha256"
                    ],
                    "after_auth_migrate_sha256": candidate_post_auth[
                        "auth_account_sha256"
                    ],
                    "after_fallback_sha256": fallback_measurement[
                        "auth_account_sha256"
                    ],
                    "preserved": candidate_measurement["auth_account_sha256"]
                    == candidate_post_auth["auth_account_sha256"]
                    == fallback_measurement["auth_account_sha256"],
                },
                "low_stock_rows": preservation["low_stock_counts"],
                "candidate_fallback": {
                    "candidate_after_http_sha256": candidate_post_auth[
                        "after_http_sha256"
                    ],
                    "fallback_before_http_sha256": fallback_measurement[
                        "before_http_sha256"
                    ],
                    "unchanged_after_http": candidate_measurement["after_http_sha256"]
                    == fallback_measurement["before_http_sha256"],
                },
            }
        # Serve actual maintenance responses with the plan-pinned Nginx image.
        maintenance_config = work / "maintenance.conf"
        maintenance_config.write_text(
            "pid /tmp/nginx.pid; error_log /dev/stderr notice; events {} "
            "http { access_log off; client_body_temp_path /tmp/client; proxy_temp_path /tmp/proxy; "
            "fastcgi_temp_path /tmp/fastcgi; uwsgi_temp_path /tmp/uwsgi; scgi_temp_path /tmp/scgi; "
            "server { listen 8080; server_name _; "
            "add_header Retry-After 60 always; return 503 'Isolated rehearsal maintenance'; } }\n"
        )
        maintenance_config.chmod(0o444)
        command(
            "docker",
            "network",
            "create",
            "--opt",
            "com.docker.network.bridge.enable_icc=false",
            *labels,
            maintenance_network,
        )
        created_maintenance_network = True
        maintenance = project + "-nginx"
        containers.append(maintenance)
        command(
            "docker",
            "run",
            "-d",
            "--name",
            maintenance,
            "--network",
            maintenance_network,
            *labels,
            "--label",
            "com.docker.compose.service=nginx",
            "--user",
            "101:101",
            "--read-only",
            "--tmpfs",
            "/tmp",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "-p",
            "127.0.0.1::8080",
            "--mount",
            "type=bind,source="
            + str(maintenance_config)
            + ",target=/rehearsal.conf,readonly",
            "--entrypoint",
            "nginx",
            nginx_image["Id"],
            "-c",
            "/rehearsal.conf",
            "-g",
            "daemon off;",
        )
        published = json.loads(command("docker", "inspect", maintenance))[0][
            "NetworkSettings"
        ]["Ports"]["8080/tcp"]
        if (
            not published
            or len(published) != 1
            or published[0]["HostIp"] != "127.0.0.1"
        ):
            raise ValueError("Maintenance listener is not exclusive loopback")
        port = int(published[0]["HostPort"])
        maintenance_requests = []
        observed_maintenance = {}
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        for field, host, path in [
            ("public_http_status", "public.rehearsal.test", "/"),
            ("auth_http_status", "api.rehearsal.test", "/api/auth/session"),
            ("api_http_status", "api.rehearsal.test", "/api/v1/health"),
        ]:
            for attempt in range(30):
                try:
                    request = urllib.request.Request(
                        "http://127.0.0.1:" + str(port) + path, headers={"Host": host}
                    )
                    try:
                        response = opener.open(request, timeout=3)
                    except urllib.error.HTTPError as response_error:
                        response = response_error
                    with response:
                        status = response.code
                        body_hash = hashlib.sha256(response.read()).hexdigest()
                        retry_after = response.headers.get("Retry-After")
                    if status != 503 or retry_after != "60":
                        raise ValueError(
                            "Maintenance did not return 503 with Retry-After"
                        )
                    maintenance_requests.append(
                        {
                            "host": host,
                            "path": path,
                            "status": status,
                            "body_sha256": body_hash,
                            "retry_after": retry_after,
                        }
                    )
                    observed_maintenance[field] = status
                    break
                except (urllib.error.URLError, ConnectionError, TimeoutError):
                    if attempt == 29:
                        raise
                    time.sleep(1)
        command("docker", "stop", "--time", "10", maintenance)
        observations["maintenance"] = observed_maintenance

        # Observe all real project containers and every network member after all
        # runtime and maintenance processes have exited. assess() is pure and
        # accepts this project's recovery-rehearsal-* name; observe() is unused.
        identifiers = (
            command(
                "docker",
                "ps",
                "-aq",
                "--filter",
                "label=com.docker.compose.project=" + project,
            )
            .decode()
            .split()
        )
        inspected = json.loads(command("docker", "inspect", *identifiers))
        inventory = [
            {
                "id": row["Id"],
                "service": row["Config"]["Labels"].get("com.docker.compose.service"),
                "project": row["Config"]["Labels"].get("com.docker.compose.project"),
                "running": row["State"]["Running"],
                "networks": sorted(row["NetworkSettings"]["Networks"]),
                "image": row["Image"],
                "state": row["State"]["Status"],
                "exit_code": row["State"]["ExitCode"],
            }
            for row in inspected
        ]
        network_members = set()
        for own_network in (network, maintenance_network):
            network_inventory = json.loads(
                command("docker", "network", "inspect", own_network)
            )[0]
            network_members.update(network_inventory.get("Containers") or {})
        clients = int(
            command(
                "docker",
                "exec",
                db,
                "psql",
                "-U",
                "rehearsal",
                "-d",
                "forward_test",
                "-At",
                "-v",
                "ON_ERROR_STOP=1",
                "-c",
                "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type IN ('client backend','walsender')",
            )
            .decode()
            .strip()
        )
        fence_report = fence_collector.assess(
            project, inventory, network_members, clients
        )
        if fence_report["status"] != "fenced":
            raise ValueError("Actual isolated writer fence failed")
        if any(row["exit_code"] != 0 for row in inventory if row["service"] != "db"):
            raise ValueError("A rehearsal process exited unsuccessfully")
        facts = [
            {
                "service": row["service"],
                "project": row["project"],
                "container_id": row["id"],
                "state": row["state"],
            }
            for row in inventory
            if row["service"] != "db"
        ]
        present = {row["service"] for row in inventory}
        for expected in plan["expected_fenced_inventory"]:
            if expected["service"] not in present:
                facts.append(
                    {
                        "service": expected["service"],
                        "project": project,
                        "container_id": None,
                        "state": "absent",
                    }
                )
        observations["writer_fence"] = {
            "expected_inventory_sha256": validator.digest(
                plan["expected_fenced_inventory"]
            ),
            "captured_at": datetime.now(timezone.utc).isoformat(),
            "captured_container_facts": facts,
            "active_database_writers": clients,
            "active_storage_writers": sum(
                row["running"] for row in inventory if row["service"] == "rustfs"
            ),
            "active_network_writer_peers": fence_report[
                "running_non_database_containers"
            ]
            + len(network_members - {row["id"] for row in inventory}),
            "stop_scope": "rehearsal_project_network_peers",
            "docker_operation_scope": "project_only",
            "external_project": "l4l_excluded",
        }
        (work / "fence-observation.json").write_text(
            json.dumps(
                {
                    "assessment": fence_report,
                    "docker_inventory": inventory,
                    "network_members": sorted(network_members),
                    "database_clients": clients,
                },
                indent=2,
                sort_keys=True,
            )
            + "\n"
        )
        (work / "maintenance-observation.json").write_text(
            json.dumps(
                {"image": nginx_image["Id"], "requests": maintenance_requests},
                indent=2,
                sort_keys=True,
            )
            + "\n"
        )
        for check, observed in observations.items():
            payload = {
                "check": check,
                "plan_sha256": summary["plan_sha256"],
                "source_images_sha256": validator.digest(plan["source_images"]),
                "exit_code": 0,
                "observations": observed,
            }
            (work / (check + ".json")).write_text(
                json.dumps(payload, sort_keys=True) + "\n"
            )
        inspect = json.loads(command("docker", "inspect", db, *containers))
        provenance = {
            "artifact_kind": "actual_isolated_runtime_measurements",
            "completed_at": datetime.now(timezone.utc).isoformat(),
            "project": project,
            "plan_sha256": summary["plan_sha256"],
            "source_images_sha256": validator.digest(plan["source_images"]),
            "images": {
                "candidate": candidate["Id"],
                "fallback": fallback["Id"],
                "auth_migration_auxiliary": auxiliary["Id"],
                "maintenance_nginx": nginx_image["Id"],
            },
            "source_manifest_sha256": manifests,
            "auth_migrations": [
                "initial_before_legacy_account_seed",
                "after_alembic_target_migrations",
            ],
            "measured": measured,
            "containers": [
                {
                    "id": row["Id"],
                    "image": row["Image"],
                    "project": row["Config"]["Labels"]["com.docker.compose.project"],
                    "state": row["State"]["Status"],
                }
                for row in inspect
            ],
            "outstanding": [
                "production root fence must be collected independently",
            ],
            "restore_status": "untested_not_required_for_forward_only",
        }
        (work / "measurements.json").write_text(
            json.dumps(provenance, indent=2, sort_keys=True) + "\n"
        )
        # Bind the runner/collector source bytes and every measured check.
        code_files = (
            Path(__file__).resolve(),
            HERE / "recovery-forward-probe-058-to-069.py",
            HERE / "recovery_release_plan.py",
            HERE / "recovery_writer_fence.py",
            HERE / "recovery-controlled-release.sh",
        )
        code_hashes = {
            path.name: hashlib.sha256(path.read_bytes()).hexdigest()
            for path in code_files
        }
        required_checks = validator.checks_for_version(plan["version"])
        artifacts = {
            check: (work / (check + ".json")).read_bytes() for check in required_checks
        }
        receipt = {
            "version": 1,
            "runner": profile["runner"],
            "isolation": "disposable_compose",
            "rehearsal_project": project,
            "completed_at": datetime.now(timezone.utc).isoformat(),
            "plan_sha256": summary["plan_sha256"],
            "source_images_sha256": validator.digest(plan["source_images"]),
            "outputs": {
                check: hashlib.sha256(raw).hexdigest()
                for check, raw in artifacts.items()
            },
        }
        if time.monotonic() - started >= 600:
            raise ValueError("Rehearsal exceeded the 10-minute final-input window")
        rp_age = datetime.now(timezone.utc) - datetime.fromisoformat(
            plan["recovery_point"]["created_at"].replace("Z", "+00:00")
        )
        if not 0 <= rp_age.total_seconds() <= 90 * 60:
            raise ValueError(
                "Final Recovery Point metadata exceeds 90-minute freshness"
            )
        verified = validator.validate_evidence(plan, receipt, artifacts)
        (work / "code-provenance.json").write_text(
            json.dumps(code_hashes, indent=2, sort_keys=True) + "\n"
        )
        (work / "validation-result.json").write_text(
            json.dumps(verified, indent=2, sort_keys=True) + "\n"
        )
        (work / "receipt.json").write_text(
            json.dumps(receipt, indent=2, sort_keys=True) + "\n"
        )
        ledger = {
            path.name: hashlib.sha256(path.read_bytes()).hexdigest()
            for path in work.iterdir()
            if path.is_file()
        }
        (work / "bundle-sha256.json").write_text(
            json.dumps(ledger, indent=2, sort_keys=True) + "\n"
        )
        print(
            json.dumps(
                {
                    "status": "validated_isolated_receipt",
                    "directory": str(work),
                    "project": project,
                }
            )
        )
    except BaseException as exc:
        if not isinstance(exc, subprocess.CalledProcessError):
            (work / "failure.traceback").write_text(
                "".join(traceback.format_exception(exc))
            )
        (work / "failure.json").write_text(
            json.dumps(
                {
                    "status": "failed",
                    "error_type": type(exc).__name__,
                    "outputs_are_not_acceptance": True,
                }
            )
            + "\n"
        )
        # Keep logs without printing commands/environment containing local secrets.
        if isinstance(exc, subprocess.CalledProcessError):
            (work / "failure.stdout").write_bytes(exc.stdout or b"")
            (work / "failure.stderr").write_bytes(exc.stderr or b"")
        raise RuntimeError(
            "Rehearsal failed; inspect private logs at " + str(work)
        ) from None
    finally:
        for name in reversed(containers):
            # Every name is minted above; no global Docker stop/prune commands.
            subprocess.run(["docker", "rm", "-f", name], capture_output=True)
        if created_db:
            subprocess.run(["docker", "rm", "-f", db], capture_output=True)
        if created_maintenance_network:
            subprocess.run(
                ["docker", "network", "rm", maintenance_network], capture_output=True
            )
        if created_network:
            subprocess.run(["docker", "network", "rm", network], capture_output=True)


if __name__ == "__main__":
    main()

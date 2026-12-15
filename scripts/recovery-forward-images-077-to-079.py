#!/usr/bin/env python3
"""Run profile 7 or 8 in disposable Docker and emit non-authorizing evidence."""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

HERE = Path(__file__).resolve().parent
PLAN_PATH = HERE / "recovery_release_plan.py"
PROBE_PATH = HERE / "recovery-forward-probe-077-to-079.py"
OPERATOR_PATH = HERE / "recovery-controlled-release.sh"
FENCE_PATH = HERE / "recovery_writer_fence.py"
POSTGRES_IMAGE = "postgres:18.7-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71"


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
        "recovery-forward-probe-077-to-079.py": PROBE_PATH,
        "recovery-forward-images-077-to-079.py": Path(__file__).resolve(),
        "recovery_release_plan.py": PLAN_PATH,
        "recovery_writer_fence.py": FENCE_PATH,
    }
    return {
        name: hashlib.sha256(path.read_bytes()).hexdigest()
        for name, path in paths.items()
    }


class RehearsalFailure(Exception):
    """Only fixed operation labels and exit codes may reach diagnostics."""


class ReadOnlyRejection(RehearsalFailure):
    """Only this expected PostgreSQL denial satisfies the pre-change failure probe."""


def check(ok, reason):
    if not ok:
        raise RehearsalFailure(reason)


def docker(*args, stdin=None, env=None, allow=False):
    try:
        result = subprocess.run(
            ["docker", *args],
            input=stdin,
            text=True,
            capture_output=True,
            env={**os.environ, **(env or {})},
            timeout=160,
        )
    except subprocess.TimeoutExpired:
        raise RehearsalFailure("docker " + args[0] + " timed out") from None
    if result.returncode and not allow:
        if (
            args[0] == "run"
            and "alembic" in args
            and (
                "ReadOnlySQLTransactionError" in result.stderr
                or "in a read-only transaction" in result.stderr
            )
        ):
            raise ReadOnlyRejection("read-only transaction rejected")
        operation = "docker " + args[0]
        if "alembic" in args:
            operation += " alembic upgrade " + args[-1]
        elif "pg_restore" in args:
            operation += " pg_restore"
        elif "pg_dump" in args:
            operation += " pg_dump"
        raise RehearsalFailure(f"{operation} exited {result.returncode}")
    return result.stdout.strip()


def maintenance_ready(response: str) -> bool:
    """Only a refused loopback connection during ingress startup warrants waiting."""
    statuses = [
        line.strip()
        for line in response.splitlines()
        if line.strip().startswith("HTTP/")
    ]
    if not statuses and "Connection refused" in response:
        return False
    check(
        statuses == ["HTTP/1.1 503 Service Temporarily Unavailable"],
        "unexpected maintenance behavior",
    )
    return True


def rehearse(plan, policy, folder, prefix):
    sha = plan["approved_candidate_sha"]
    chain = list(policy.plan_profile(plan["version"])["migration_chain"])
    buyer_upgrade = plan["version"] == 8
    ids = plan["source_images"]["candidate"]
    pg = POSTGRES_IMAGE
    for image in set(plan["source_images"]["pre_change"].values()):
        check(
            docker("image", "inspect", "--format", "{{.Id}}", image) == image,
            "pre-change image missing",
        )
    for role, image in ids.items():
        info = json.loads(docker("image", "inspect", image))[0]
        check(
            info["Config"]["Labels"].get("org.opencontainers.image.revision") == sha
            and info["Id"] == image,
            role + " image mismatch",
        )
        check(
            info["Architecture"] == "amd64" and info["Os"] == "linux",
            role + " unexpected platform",
        )
        if role in ("migrate", "app"):
            policy.validate_migration_image_config(info["Config"])
            command = policy.migration_image_probe_command(plan, image, service=role)
            policy.validate_migration_image_graph(plan, docker(*command[1:]))
    probe = PROBE_PATH.read_text()
    fixture = importlib.util.spec_from_file_location("fixture", PROBE_PATH)
    if fixture is None or fixture.loader is None:
        raise RehearsalFailure("missing fixture")
    data = importlib.util.module_from_spec(fixture)
    fixture.loader.exec_module(data)
    media = folder / data.MEDIA_FILENAME
    media.write_bytes(data.MEDIA)
    backup = folder / "backup"
    shutil.copyfile(media, backup)
    restored = folder / "restored"
    restored.mkdir()
    shutil.copyfile(backup, restored / data.MEDIA_FILENAME)
    restored_bytes = (restored / data.MEDIA_FILENAME).read_bytes()
    observations = {"maintenance": {}}
    password = secrets.token_hex(32)
    dsn = "postgresql://probe:" + password + "@db:5432/"
    auth = {
        "AUTH_DATABASE_URL": dsn + "restored",
        "BETTER_AUTH_SECRET": secrets.token_hex(40),
        "AUTH_BASE_URL": "http://localhost:3000",
        "AUTH_JWT_ISSUER": "http://localhost:3000",
        "ENVIRONMENT": "test",
        "SMS_PROVIDER": "disabled",
        "BETTER_AUTH_TELEMETRY": "0",
        "DO_NOT_TRACK": "1",
    }
    backend = {
        "DATABASE_URL": dsn.replace("postgresql:", "postgresql+asyncpg:") + "restored",
        "ENVIRONMENT": "test",
        "AUTH_SERVICE_URL": "http://auth:3000",
        "WHATSAPP_ENABLED": "false",
        "WHATSAPP_LIVE_ENABLED": "false",
        "WHATSAPP_MARKETING_ENABLED": "false",
        "WHATSAPP_FLOWS_ENABLED": "false",
        "WHATSAPP_PILOT_RECIPIENTS": "",
        "RELEASE_SHA": sha,
    }
    containers = {}

    def run(name, image, env, *args, daemon=False, stdin=None, opts=()):
        switches = [s for k in env for s in ("-e", k)]
        mode = (
            ["-d", "--name", prefix + "-" + name, "--network-alias", name]
            if daemon
            else ["--rm", "-i"]
        )
        platform = [] if image == pg else ["--platform", "linux/amd64"]
        result = docker(
            "run",
            *platform,
            "--pull=never",
            "--network",
            prefix,
            "--label",
            "wc027=" + prefix,
            *switches,
            *mode,
            *opts,
            image,
            *args,
            env=env,
            stdin=stdin,
        )
        if daemon:
            containers[name] = result
        return result

    def stop(name):
        docker("rm", "-f", containers[name])
        del containers[name]

    def wait(callback, what):
        for _ in range(100):
            if callback():
                return
            time.sleep(1)
        raise RehearsalFailure("timeout waiting for " + what)

    def sql(query, db="restored"):
        return docker(
            "exec",
            containers["db"],
            "psql",
            "-U",
            "probe",
            "-d",
            db,
            "-v",
            "ON_ERROR_STOP=1",
            "-Atc",
            query,
        )

    def revision():
        return sql("select version_num from alembic_version")

    def measure(action, env=backend):
        return json.loads(
            run(
                "measure",
                ids["app"],
                {**env, "MEDIA_FIXTURE_HEX": restored_bytes.hex()},
                "python",
                "-",
                stdin=probe
                + """
import asyncio,asyncpg,os,tempfile
from pathlib import Path
async def run():
 db=await asyncpg.connect(os.environ['DATABASE_URL'].replace('+asyncpg',''))
 try:
  rev=await db.fetchval('select version_num from alembic_version')
  action="""
                + repr(action)
                + """
  if action=='seed079':
   await seed_077(db)
   await seed_078(db, after_review_migration=True)
  if action=='seed077': await seed_077(db)
  if action=='seed078': await seed_078(db)
  if action=='check': await check_structure(db)
  with tempfile.TemporaryDirectory() as folder:
   (Path(folder)/MEDIA_FILENAME).write_bytes(bytes.fromhex(os.environ['MEDIA_FIXTURE_HEX']))
   await media_reference(db,Path(folder))
  result=await snapshot(db,PRE_TABLES)
  if not rev.startswith('077'): result.update(await snapshot(db,WA_TABLES,advanced=rev.startswith(('079','080'))))
  if action in ('seed079','baseline079','check080','verify080'):
   result.update(await buyer_profiles(db, action))
  print(json.dumps(result))
 finally: await db.close()
asyncio.run(run())
""",
            ).splitlines()[-1]
        )

    def migrate(target, env=backend):
        run(
            "migration",
            ids["migrate"],
            env,
            "alembic",
            "-c",
            "alembic.ini",
            "upgrade",
            target,
        )
        print("migration", target, flush=True)

    def http(path):
        return docker(
            "exec",
            containers["api"],
            "python",
            "-c",
            """import urllib.request,urllib.error
try:
 with urllib.request.urlopen('http://127.0.0.1:8000/api/v1/"""
            + path
            + """',timeout=4) as r: print(r.status)
except urllib.error.HTTPError as e: print(e.code)
""",
            allow=True,
        )

    def start_api():
        run(
            "api",
            ids["app"],
            backend,
            "uvicorn",
            "app.main:app",
            "--host",
            "0.0.0.0",
            "--port",
            "8000",
            daemon=True,
        )

    maintenance = folder / "maintenance.conf"
    maintenance.write_text(
        "events {}\nhttp { server { listen 80 default_server; add_header Retry-After 300 always; location / { return 503; } } }\n"
    )
    nginx = "nginx:1.31.10-alpine@sha256:7fc0fb4af7bf006aeb31aea88069976060f8f0a0a86b667126742cc17f4e31ae"

    def hold_response(path):
        return docker(
            "exec",
            containers["ingress"],
            "sh",
            "-c",
            "wget -S -O /dev/null http://127.0.0.1" + path + " 2>&1 || true",
        )

    def verify_hold(phase):
        statuses = []
        for path in ("/", "/api/auth/get-session", "/api/v1/catalog/v2"):
            response = hold_response(path)
            check(maintenance_ready(response), "unexpected maintenance behavior")
            statuses.append(int(response.split("HTTP/1.1 ")[1].split()[0]))
        observations["maintenance"][phase] = statuses

    docker("network", "create", "--internal", "--label", "wc027=" + prefix, prefix)
    try:
        run(
            "db",
            pg,
            {
                "POSTGRES_DB": "original",
                "POSTGRES_USER": "probe",
                "POSTGRES_PASSWORD": password,
            },
            daemon=True,
            opts=["--tmpfs", "/var/lib/postgresql"],
        )
        wait(
            lambda: docker(
                "exec",
                containers["db"],
                "pg_isready",
                "-U",
                "probe",
                "-d",
                "original",
                "-h",
                "127.0.0.1",
                allow=True,
            ).endswith("accepting connections"),
            "postgres",
        )
        original = {
            **backend,
            "DATABASE_URL": backend["DATABASE_URL"].replace("/restored", "/original"),
        }
        migrate(chain[0], original)
        run(
            "migrateauth",
            ids["auth-migrate"],
            {**auth, "AUTH_DATABASE_URL": dsn + "original"},
        )
        baseline = measure("seed079" if buyer_upgrade else "seed077", original)
        sql("create database restored", "original")
        docker(
            "exec",
            containers["db"],
            "pg_dump",
            "-U",
            "probe",
            "-Fc",
            "-f",
            "/tmp/checkpoint.dump",
            "original",
        )
        docker(
            "exec",
            containers["db"],
            "pg_restore",
            "--exit-on-error",
            "--single-transaction",
            "-U",
            "probe",
            "-d",
            "restored",
            "/tmp/checkpoint.dump",
        )
        recovered = measure("baseline079" if buyer_upgrade else "verify")
        check(revision() == chain[0] and baseline == recovered, "restored baseline")
        print("restored", flush=True)
        run(
            "ingress",
            nginx,
            {},
            daemon=True,
            opts=[
                "--mount",
                f"type=bind,source={maintenance},target=/etc/nginx/nginx.conf,readonly",
            ],
        )
        docker("exec", containers["ingress"], "nginx", "-t")
        wait(lambda: maintenance_ready(hold_response("/")), "maintenance listener")
        verify_hold("before")
        # Fail before the schema change, then exercise the exact production upgrade
        # command on a separate copy. The staged database also carries legacy 078 rows.
        sql("CREATE DATABASE atomic TEMPLATE restored", "original")
        atomic = {
            **backend,
            "DATABASE_URL": backend["DATABASE_URL"].replace("/restored", "/atomic"),
        }
        sql("ALTER DATABASE atomic SET default_transaction_read_only=on", "original")
        try:
            migrate("head", atomic)
        except ReadOnlyRejection:
            check(
                sql("select version_num from alembic_version", "atomic") == chain[0],
                "failed migration drift",
            )
        else:
            raise RehearsalFailure("read-only migration unexpectedly succeeded")
        sql("ALTER DATABASE atomic RESET default_transaction_read_only", "original")
        migrate("head", atomic)
        atomic_head = sql("select version_num from alembic_version", "atomic")
        check(atomic_head == chain[-1], "single-step migration failed")
        migrate(chain[1])
        if not buyer_upgrade:
            staged = measure("seed078")
            check(
                revision() == chain[1] and baseline.items() <= staged.items(),
                "078 preservation",
            )
            migrate(chain[2])
        run("migrateauth", ids["auth-migrate"], auth)
        target_rows = measure("check080" if buyer_upgrade else "check")
        observations["migration"] = {
            "chain": chain,
            "single_transaction_head": atomic_head,
        }
        check(revision() == chain[-1], "target revision")
        if buyer_upgrade:
            check(baseline.items() <= target_rows.items(), "080 preservation")
        else:
            check(target_rows == staged, "079 preservation")
        start_api()
        wait(lambda: http("health/ready") == "503", "unavailable auth")
        verify_hold("outage")
        network = json.loads(docker("network", "inspect", prefix))[0]
        check(
            network["Internal"]
            and set(network["Containers"]) == set(containers.values()),
            "unexpected network peer",
        )
        observations["resume"] = {
            "unavailable_auth": int(http("health/ready")),
            "active_peers": sorted(containers),
            "schema": revision(),
            "candidate_sha": sha,
        }
        stop("api")
        after_outage = measure("verify080" if buyer_upgrade else "verify")
        check(
            revision() == chain[-1] and after_outage == target_rows,
            "post-failure drift",
        )
        print("Candidate outage and writer hold verified", flush=True)
        run("auth", ids["auth-service"], auth, daemon=True)
        start_api()
        wait(lambda: http("health/ready") == "200", "private readiness")
        check(http("catalog/v2") == "401", "anonymous catalogue authorization")
        check(http("business-content") == "200", "public content")
        for group in ["notification", "media", "maintenance"]:
            run(
                group,
                ids["worker" if group == "notification" else "worker-" + group],
                {**backend, "WORKER_GROUP": group},
                "python",
                "-m",
                "app.worker",
                daemon=True,
            )

        def beats():
            return sql(
                "select count(distinct worker_group) from worker_heartbeats where worker_group in ('notification','media','maintenance') and heartbeat_at > now()-interval '45 seconds'"
            )

        wait(lambda: beats() == "3", "worker startup")
        first = sql("select max(heartbeat_at) from worker_heartbeats")
        wait(
            lambda: (
                sql(
                    "select count(distinct worker_group) from worker_heartbeats where heartbeat_at > '"
                    + first
                    + "'"
                )
                == "3"
            ),
            "advancing heartbeat",
        )
        after_restart = measure("verify080" if buyer_upgrade else "verify")
        check(
            revision() == chain[-1]
            and after_restart == target_rows
            and http("health/ready") == "200",
            "post-restart drift",
        )
        verify_hold("restored_private")
        stop("ingress")
        check(http("business-content") == "200", "restored business content")
        advancing = sql(
            "select distinct worker_group from worker_heartbeats where heartbeat_at > '"
            + first
            + "' order by worker_group"
        ).splitlines()
        observations["service_restoration"] = {
            "ready": int(http("health/ready")),
            "anonymous_catalogue": int(http("catalog/v2")),
            "public_content": int(http("business-content")),
            "advancing_workers": advancing,
            "schema": revision(),
        }
        observations["data_preservation"] = {
            "original": baseline,
            "restored": recovered,
            **(
                {"at_080": target_rows}
                if buyer_upgrade
                else {"at_078": staged, "at_079": target_rows}
            ),
            "after_outage": after_outage,
            "after_restart": after_restart,
            "media_sha256": hashlib.sha256(media.read_bytes()).hexdigest(),
            "restored_media_sha256": hashlib.sha256(restored_bytes).hexdigest(),
        }
    finally:
        for container in docker(
            "ps",
            "-aq",
            "--no-trunc",
            "--filter",
            "label=wc027=" + prefix,
            "--filter",
            "network=" + prefix,
        ).splitlines():
            docker("rm", "-f", container, allow=True)
        docker("network", "rm", prefix)
        check(
            not docker("ps", "-aq", "--filter", "label=wc027=" + prefix),
            "isolated container cleanup incomplete",
        )
    return observations


def run_rehearsal(plan_path: Path, output: Path) -> dict[str, Any]:
    spec = importlib.util.spec_from_file_location("recovery_release_plan", PLAN_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError("recovery plan validator unavailable")
    policy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(policy)
    check(plan_path.stat().st_size <= policy.MAX_BYTES, "oversized plan")
    plan = json.loads(plan_path.read_bytes(), object_pairs_hook=policy._unique_object)
    profile = policy.prepare_validation(plan)
    if plan["version"] not in (7, 8):
        raise RuntimeError("expected recovery profile 7 or 8")
    if output.exists() or output.is_symlink():
        raise RuntimeError("output directory must be new")
    if not output.parent.is_dir():
        raise RuntimeError("output parent directory must already exist")

    target = plan["target_schema"].split("_")[0]
    network = f"recovery-rehearsal-{target}-" + uuid4().hex[:12]
    with tempfile.TemporaryDirectory(prefix=network) as temporary:
        observations = rehearse(plan, policy, Path(temporary), network)
    expected_checks = set(profile["required_checks"])
    if set(observations) != expected_checks:
        raise RuntimeError("runner output set does not match the reviewed profile")
    receipt = {
        "version": 1,
        "runner": profile["runner"],
        "isolation": "disposable_docker",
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
            "status": f"passed_isolated_{target}_migration_rehearsal",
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
        detail = str(exc) if isinstance(exc, RehearsalFailure) else type(exc).__name__
        print(f"Isolated rehearsal failed: {detail}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

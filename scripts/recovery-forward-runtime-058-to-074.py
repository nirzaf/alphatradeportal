#!/usr/bin/env python3
"""Run a non-authorizing 058--074 rehearsal on a newly created Docker database.

The full existing 069 runtime and its actual evidence validator run first with
synthetic plan/Recovery Point fixtures. The same database is then advanced by
the 074 migration image and exercised by both supplied 074 application images.
With --receipt-directory, all measured checks are bound to a profile-4 receipt.
Neither a receipt nor a review summary grants production activation authority.
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib.util
import io
import ipaddress
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tarfile
import tempfile
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Protocol, cast
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
BASELINE_SHA = "dcbc23e5cf008e49a1fc05cb9c6ac027bc109506"
FALLBACK_SHA = "a44f5e37a3360285de21307476cf0455c9e18fcf"
PG_IMAGE = "postgres:18.4-alpine@sha256:9a8afca54e7861fd90fab5fdf4c42477a6b1cb7d293595148e674e0a3181de15"
PREFLIGHT_OWNER = "recovery-image-probe-" + uuid4().hex[:16]
RUNNER_CODE_FILES = (
    "recovery-controlled-release.sh",
    "recovery_release_plan.py",
    "recovery_writer_fence.py",
    "recovery-forward-runtime-058-to-069.py",
    "recovery-forward-probe-058-to-069.py",
    "recovery-forward-runtime-058-to-074.py",
    "recovery-forward-probe-058-to-074.py",
    "recovery_preservation_070_to_073.py",
    "check_migration_safety.py",
)


def write_json_bundle(directory, payloads, status):
    """Retain original measured inputs without converting them into authority.

    A fresh private directory prevents overwriting a previous run or following
    a substituted receipt path. Publish the manifest last; incomplete directories
    have no completion manifest and are never usable as completed evidence.
    """
    directory.mkdir(mode=0o700, parents=False, exist_ok=False)
    digests = {}
    for name, value in payloads.items():
        raw = (json.dumps(value, sort_keys=True, indent=2) + "\n").encode()
        with (directory / name).open("xb") as stream:
            os.fchmod(stream.fileno(), 0o600)
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        digests[name] = hashlib.sha256(raw).hexdigest()
    manifest = {
        "status": status,
        "activation_authorized": False,
        "artifacts_sha256": digests,
    }
    with (directory / "manifest.json").open("x") as stream:
        os.fchmod(stream.fileno(), 0o600)
        json.dump(manifest, stream, sort_keys=True, indent=2)
        stream.write("\n")
        stream.flush()
        os.fsync(stream.fileno())
    descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def write_evidence_bundle(directory, summary, baseline):
    write_json_bundle(
        directory,
        {"summary.json": summary, "baseline-069.json": baseline},
        "completed_non_authorizing_rehearsal",
    )


def capture_receipt_fence(project, pg_image, plan):
    measured = final_database_fence(project, pg_image)
    ids = (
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
    rows = json.loads(command("docker", "inspect", *ids))
    facts = []
    for row in rows:
        labels = row["Config"].get("Labels") or {}
        if labels.get("com.docker.compose.project") != project:
            raise RuntimeError("receipt fence project mismatch")
        service = labels.get("com.docker.compose.service")
        if service == "db":
            continue
        if row["State"]["Running"] or row["State"]["ExitCode"] != 0:
            raise RuntimeError("receipt fence contains running or failed process")
        facts.append(
            {
                "service": service,
                "project": project,
                "container_id": row["Id"],
                "state": row["State"]["Status"],
            }
        )
    present = {row["service"] for row in facts}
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
    return {
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "captured_container_facts": facts,
        "active_database_writers": measured["clients"],
        "active_storage_writers": measured["running_non_database_processes"],
        "active_network_writer_peers": measured["running_non_database_processes"],
        "stop_scope": "rehearsal_project_network_peers",
        "docker_operation_scope": "project_only",
        "external_project": "l4l_excluded",
    }


def make_074_receipt(policy, plan, baseline, measured, fence):
    """Derive final outputs from both real measured phases, without activation."""
    policy.validate_evidence(
        baseline["plan"],
        baseline["receipt"],
        {name: raw.encode() for name, raw in baseline["artifacts_utf8"].items()},
    )
    observed = {
        name: json.loads(raw)["observations"]
        for name, raw in baseline["artifacts_utf8"].items()
    }
    profile = policy.plan_profile(4)
    if (
        plan["version"] != 4
        or observed["migration"]["to"] != "069_staff_low_stock_alerts"
        or set(measured["revisions"]) != set(profile["migration_chain"][-5:])
    ):
        raise RuntimeError("incomplete measured migration chain")
    smokes = measured["security_smoke_measurements"]
    for role, sha in (
        ("candidate", plan["approved_candidate_sha"]),
        ("fallback", plan["post_schema_fallback_sha"]),
    ):
        validate_smoke(smokes[role], sha)
    if (
        smokes["candidate"]["after_http_sha256"]
        != smokes["fallback"]["before_http_sha256"]
    ):
        raise RuntimeError("074 fallback persisted state differs")
    statuses = {
        row["scenario"]: row["status"] for row in smokes["candidate"]["requests"]
    }
    observed["security"] = {
        "revoked_session_status": statuses["revoked_session"],
        "revoked_invoice_status": statuses["superseded_invoice"],
        "restricted_request_status": statuses["restricted"],
        "low_stock_ungranted_status": statuses["low_stock_settings_ungranted"],
    }
    fallback = smokes["fallback"]
    observed["application_fallback"] = {
        "release_sha": fallback["release_sha"],
        "schema": fallback["schema"],
        "registry_version": fallback["registry_version"],
        "restricted_request_status": next(
            row["status"]
            for row in fallback["requests"]
            if row["scenario"] == "restricted"
        ),
    }
    observed["migration"] = {
        "from": observed["migration"]["from"],
        "to": measured["final_database_fence"]["revision"],
        "registry_version": fallback["registry_version"],
    }
    observed["writer_fence"] = {
        **fence,
        "expected_inventory_sha256": policy.digest(plan["expected_fenced_inventory"]),
    }
    observed["post_069_preservation"] = measured["preservation_measurements"]
    reviews = supplemental_reviews(
        policy,
        plan,
        measured,
        {
            "candidate": plan["source_images"]["candidate"]["app"],
            "migration": plan["source_images"]["candidate"]["migrate"],
            "fallback": plan["source_images"]["post_schema_fallback"]["app"],
        },
        plan["approved_candidate_sha"],
    )
    observed["promotion_fallback"] = {
        name: value["artifact"] for name, value in reviews.items()
    }
    observed["service_startup"] = measured["service_startup"]
    binding = {
        "plan_sha256": policy.digest(plan),
        "source_images_sha256": policy.digest(plan["source_images"]),
    }
    artifacts = {
        name: (
            json.dumps(
                {"check": name, **binding, "exit_code": 0, "observations": value},
                sort_keys=True,
                indent=2,
            )
            + "\n"
        ).encode()
        for name, value in observed.items()
    }
    receipt = {
        "version": 1,
        "runner": profile["runner"],
        "isolation": "disposable_compose",
        "rehearsal_project": baseline["receipt"]["rehearsal_project"],
        "completed_at": datetime.now(timezone.utc).isoformat(),
        **binding,
        "outputs": {
            name: hashlib.sha256(raw).hexdigest() for name, raw in artifacts.items()
        },
    }
    policy.validate_evidence(plan, receipt, artifacts)
    return receipt, artifacts


def runner_code_hashes():
    return {
        name: hashlib.sha256((ROOT / "scripts" / name).read_bytes()).hexdigest()
        for name in RUNNER_CODE_FILES
    }


class RehearsalPolicy(Protocol):
    PRE_CHANGE_SHA: str
    PRE_SCHEMA: str
    PROJECT: str
    validate_evidence: Callable[..., Any]

    def plan_profile(self, version: int) -> dict[str, Any]: ...

    def prepare_validation(self, plan: Any) -> dict[str, Any]: ...

    def validate_migration_image_config(self, config: Any) -> None: ...

    def migration_image_probe_command(
        self, plan: Any, image_id: str, *, service: str = "migrate"
    ) -> list[str]: ...

    def validate_migration_image_graph(
        self, plan: Any, output: str | bytes
    ) -> None: ...

    def digest(self, value: Any) -> str: ...

    def inspect_074_preservation_measurements(
        self, plan: Any, artifact: bytes
    ) -> dict[str, Any]: ...

    def inspect_074_legacy_072_review(
        self, plan: Any, artifact: bytes
    ) -> dict[str, Any]: ...

    def inspect_074_consent_fallback_review(
        self, plan: Any, artifact: bytes
    ) -> dict[str, Any]: ...


class RehearsalRunner(Protocol):
    HERE: Path
    command: Callable[..., bytes]
    validator: RehearsalPolicy

    def verify_source(self, image_id: str, sha: str, recovery_root: Path) -> str: ...

    def main(self) -> None: ...


def label_probe(args):
    if tuple(args[:2]) != ("docker", "run"):
        return args
    owned = any(
        args[index] == "--label"
        and index + 1 < len(args)
        and args[index + 1].startswith("alphatrade.rehearsal=")
        for index in range(len(args))
    )
    if owned:
        return args
    return (*args[:2], "--label", "alphatrade.rehearsal=" + PREFLIGHT_OWNER, *args[2:])


def command(*args, timeout=240, stdin=None):
    try:
        result = subprocess.run(
            label_probe(args),
            cwd=ROOT,
            input=stdin,
            capture_output=True,
            timeout=timeout,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        raise RuntimeError(
            "synthetic command could not complete; output withheld"
        ) from None
    if result.returncode:
        raise RuntimeError("synthetic command failed; output withheld")
    return result.stdout


def require_same_manifest(expected, actual):
    if not expected or actual != expected:
        raise ValueError(
            "auth migration image source does not match the reviewed revision"
        )


def verify_auth_source(image_id, image_config):
    """Compare to the prospective fallback source and rebuild without network."""
    if (
        image_config.get("WorkingDir") != "/workspace/auth-service"
        or image_config.get("Cmd") != ["pnpm", "run", "auth:migrate"]
        or image_config.get("Entrypoint") != ["docker-entrypoint.sh"]
    ):
        raise ValueError(
            "auth migration image command differs from the reviewed workflow"
        )
    roots = ["auth-service/src", "packages/shared/src"]
    files = [
        "package.json",
        "pnpm-lock.yaml",
        "pnpm-workspace.yaml",
        "auth-service/package.json",
        "auth-service/tsconfig.json",
        "packages/shared/package.json",
        "buyers-frontend/package.json",
        "admin-frontend/package.json",
        "super-admin-frontend/package.json",
    ]
    archive = command(
        "git", "--no-optional-locks", "archive", FALLBACK_SHA, *roots, *files
    )
    expected = {}
    with tarfile.open(fileobj=io.BytesIO(archive)) as source:
        for member in source:
            if member.isfile():
                contents = source.extractfile(member)
                if contents is None:
                    raise RuntimeError("auth source archive is unreadable")
                expected[member.name] = hashlib.sha256(contents.read()).hexdigest()
            elif not member.isdir():
                raise ValueError("auth source archive contains an unsupported entry")
    js = """const fs=require('fs'), crypto=require('crypto'), path=require('path');
const cfg=JSON.parse(fs.readFileSync(0,'utf8')); const result={};
function file(p) {const s=fs.lstatSync(p); if(!s.isFile()) throw Error('bad file');
result[p]=crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');}
function walk(p) {for(const e of fs.readdirSync(p,{withFileTypes:true})) {
const v=path.posix.join(p,e.name); if(e.isDirectory()) walk(v); else if(e.isFile()) file(v); else throw Error('bad entry');}}
for(const p of cfg.roots) walk(p); for(const p of cfg.files) file(p); process.stdout.write(JSON.stringify(result));"""
    actual = json.loads(
        command(
            "docker",
            "run",
            "--rm",
            "-i",
            "--pull=never",
            "--network",
            "none",
            "--read-only",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--workdir",
            "/workspace",
            "--entrypoint",
            "node",
            image_id,
            "-e",
            js,
            stdin=json.dumps({"roots": roots, "files": files}).encode(),
        )
    )
    require_same_manifest(expected, actual)
    # The migration command executes built JS, not the checked-in TypeScript.
    # Compare the image's build with a networkless rebuild using its compiler.
    compare = """const f=require('fs'),p=require('path'),c=require('crypto');
function walk(base,dir='',out={}) {for(const e of f.readdirSync(p.join(base,dir),{withFileTypes:true})) {
const n=p.join(dir,e.name); if(e.isDirectory()) walk(base,n,out); else if(e.isFile()) out[n]=c.createHash('sha256').update(f.readFileSync(p.join(base,n))).digest('hex'); else throw Error('bad entry');} return out;}
const a=walk('dist'),b=walk('/tmp/rebuilt'); if(JSON.stringify(Object.entries(a).sort())!==JSON.stringify(Object.entries(b).sort())||!Object.keys(a).length) process.exit(1);"""
    command(
        "docker",
        "run",
        "--rm",
        "--pull=never",
        "--network",
        "none",
        "--read-only",
        "--tmpfs",
        "/tmp",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--entrypoint",
        "sh",
        image_id,
        "-c",
        "./node_modules/.bin/tsc -p tsconfig.json --outDir /tmp/rebuilt >/dev/null && node -e "
        + shlex.quote(compare),
    )


def load_module(name: str, path: Path) -> RehearsalRunner:
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError("required rehearsal module unavailable")
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return cast(RehearsalRunner, result)


def image(value):
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", value):
        raise ValueError("full immutable local image ID required")
    info = json.loads(command("docker", "image", "inspect", value))[0]
    if info.get("Id") != value:
        raise ValueError("local image identity mismatch")
    return info


def local_docker():
    if os.environ.get("DOCKER_HOST") or os.environ.get("DOCKER_CONTEXT"):
        raise ValueError("Docker environment overrides are not permitted")
    context = json.loads(command("docker", "context", "inspect"))[0]
    if not context["Endpoints"]["docker"]["Host"].startswith("unix://"):
        raise ValueError("only a local Unix-socket Docker context is allowed")


def synthetic_plan(policy, baseline, auth, nginx):
    """Fixture only. It does not represent a real Recovery Point or release."""
    profile = policy.plan_profile(3)
    now = datetime.now(timezone.utc)
    stamp = now.isoformat()
    rp_id = now.strftime("RP-%Y%m%d-%H%M%S")
    images = {}
    for role, services in profile["image_sets"].items():
        images[role] = {
            name: (
                auth
                if name == "auth-migrate"
                else nginx
                if name == "nginx"
                else baseline
            )
            for name in services
        }
    return {
        "version": 3,
        "recovery_mode": "forward_only_no_database_restore",
        "forward_only_authorization": "no need to restore from backups, just fix the issues occurs during release and release it",
        "created_at": stamp,
        "approved_candidate_sha": BASELINE_SHA,
        "pre_change_sha": policy.PRE_CHANGE_SHA,
        "pre_schema": profile["pre_schema"],
        "target_schema": profile["target_schema"],
        "post_schema_fallback_sha": profile["post_schema_fallback_sha"],
        "source_images": images,
        "recovery_point": {
            "id": rp_id,
            "status": "verified",
            "created_at": stamp,
            "application_release_sha": policy.PRE_CHANGE_SHA,
            "migration_head": policy.PRE_SCHEMA,
            "database_checksum": "1" * 64,
            "media_manifest_checksum": "2" * 64,
            "archive_available": True,
        },
        "validation_job": {
            "id": "synthetic-only",
            "recovery_point_id": rp_id,
            "status": "validated",
            "mode": "metadata_only",
            "limitation_acknowledgment": "V1_METADATA_ONLY_IS_NOT_A_RESTORE",
            "completed_at": stamp,
        },
        "expected_fenced_inventory": [
            {
                "service": service,
                "project": policy.PROJECT,
                "state": "stopped",
                "instances": 0,
            }
            for service in sorted(profile["writer_services"])
        ],
        "rollback": {
            "decision_boundary": "before_schema_change",
            "pre_schema_fallback_sha": policy.PRE_CHANGE_SHA,
            "after_schema_policy": profile["rollback_policy"],
            "session_invoice_policy": "preserve_current_epochs",
            "queue_policy": "preserve_current_queues",
            "storage_fence": "postgres_and_rustfs",
            "external_project": "l4l_excluded",
        },
    }


def reviewed_plan(policy, raw, images, candidate_sha):
    """Bind only the image roles this synthetic supplement actually measures."""
    if type(raw) is not bytes or len(raw) > 256 * 1024:
        raise ValueError("invalid review plan")

    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("duplicate review plan field")
            result[key] = value
        return result

    plan = json.loads(raw, object_pairs_hook=unique_object)
    summary = policy.prepare_validation(plan)
    if (
        plan.get("version") != 4
        or plan["approved_candidate_sha"] != candidate_sha
        or plan["source_images"]["candidate"]["app"] != images["candidate"]
        or plan["source_images"]["candidate"]["migrate"] != images["migration"]
        or plan["source_images"]["post_schema_fallback"]["app"] != images["fallback"]
        or summary["activation_authorized"] is not False
    ):
        raise ValueError("review plan does not match measured source and image roles")
    return plan


def reviewed_origin(policy, plan, records):
    """Inspect supplied record bytes, without asserting their host provenance."""
    if set(records) != {"marker", "prepared", "runtime_state"}:
        raise ValueError("all three original records are required")
    result = policy.inspect_074_resume_origin(plan, **records)
    if result.get("activation_authorized") is not False:
        raise ValueError("origin review must remain non-authorizing")
    prepared = json.loads(records["prepared"])
    if (
        prepared["sources"]["pre_change"]["images"]
        != plan["source_images"]["pre_change"]
    ):
        raise ValueError("original preparation and plan pre-change images differ")
    return result


def original_record_inputs(plan_path, paths):
    """Reject incomplete input before the runner touches any Docker resources."""
    supplied = [value is not None for value in paths.values()]
    if not any(supplied):
        return None
    if not all(supplied) or plan_path is None:
        raise ValueError("original records require a review plan and all three files")
    records = {}
    for key, path in paths.items():
        with path.open("rb") as stream:
            raw = stream.read(256 * 1024 + 1)
        if not 0 < len(raw) <= 256 * 1024:
            raise ValueError("original record size out of range")
        records[key] = raw
    return records


def supplemental_reviews(policy, plan, measured, images, candidate_sha):
    """Bind and validate only the two newly measured, non-authorizing checks."""
    binding = {
        "plan_sha256": policy.digest(plan),
        "source_images_sha256": policy.digest(plan["source_images"]),
        "candidate_sha": candidate_sha,
        "fallback_sha": FALLBACK_SHA,
        "candidate_image": images["candidate"],
        "fallback_image": images["fallback"],
        "migration_image": images["migration"],
    }
    legacy = {
        **binding,
        "check": "074_legacy_072_synthetic_review",
        "observations": measured["legacy_072_measurements"],
    }
    consent = {
        **binding,
        "check": "074_consent_fallback_synthetic_review",
        "observations": measured["consent_fallback_measurements"],
    }
    legacy_bytes = json.dumps(legacy, sort_keys=True, separators=(",", ":")).encode()
    consent_bytes = json.dumps(consent, sort_keys=True, separators=(",", ":")).encode()
    return {
        "legacy_072": {
            "inspection": policy.inspect_074_legacy_072_review(plan, legacy_bytes),
            "artifact": legacy,
        },
        "consent_fallback": {
            "inspection": policy.inspect_074_consent_fallback_review(
                plan, consent_bytes
            ),
            "artifact": consent,
        },
    }


def validate_owned_database(project, pg_image):
    """Independently identify the runner's sole internal, temporary DB container."""
    if not re.fullmatch(r"recovery-rehearsal-[0-9a-f]{16}", project):
        raise ValueError("unexpected synthetic project")
    network, name = project + "-net", project + "-db"
    net = json.loads(command("docker", "network", "inspect", network))[0]
    db = json.loads(command("docker", "inspect", name))[0]
    container_id = db.get("Id", "")
    labels = db.get("Config", {}).get("Labels") or {}
    host = db.get("HostConfig", {})
    state = db.get("NetworkSettings", {})
    env = dict(
        row.split("=", 1) for row in db.get("Config", {}).get("Env", []) if "=" in row
    )
    password = env.get("POSTGRES_PASSWORD", "")
    if (
        not re.fullmatch(r"[0-9a-f]{64}", container_id)
        or db.get("Name") != "/" + name
        or db.get("Image") != pg_image
        or labels.get("alphatrade.rehearsal") != project
        or labels.get("com.docker.compose.project") != project
        or not db.get("State", {}).get("Running")
        or net.get("Name") != network
        or not net.get("Internal")
        or (net.get("Labels") or {}).get("alphatrade.rehearsal") != project
        or set(net.get("Containers") or {}) != {container_id}
        or set(state.get("Networks") or {}) != {network}
        or "test-db"
        not in (state.get("Networks", {}).get(network, {}).get("Aliases") or [])
        or any((state.get("Ports") or {}).values())
        or host.get("PortBindings")
        or host.get("Binds")
        or host.get("VolumesFrom")
        or "/var/lib/postgresql" not in (host.get("Tmpfs") or {})
        or db.get("Mounts")
        or env.get("POSTGRES_DB") != "forward_test"
        or env.get("POSTGRES_USER") != "rehearsal"
        or not re.fullmatch(r"[0-9a-f]{32}", password)
    ):
        raise RuntimeError("synthetic database isolation could not be established")
    return container_id, network, password


def read_result(raw, prefix):
    lines = [
        line[len(prefix) :]
        for line in raw.decode().splitlines()
        if line.startswith(prefix)
    ]
    if len(lines) != 1:
        raise RuntimeError("synthetic phase did not return exactly one result")
    value = json.loads(lines[0])
    if type(value) is not dict:
        raise RuntimeError("synthetic phase result is invalid")
    return value


def validate_baseline_then_extend(validate, extend, plan, receipt, artifacts):
    """Do not continue if any unmodified 069 receipt check fails."""
    verified = validate(plan, receipt, artifacts)
    extend(receipt["rehearsal_project"])
    return verified


def validate_smoke(smoke, sha):
    requests = smoke.get("requests")
    if (
        type(requests) is not list
        or len(requests) != 5
        or any(type(row) is not dict for row in requests)
    ):
        raise RuntimeError("074 application security measurements incomplete")
    statuses = {row.get("scenario"): row.get("status") for row in requests}
    before_digest = smoke.get("before_http_sha256")
    if (
        statuses
        != {
            "authenticated_control": 200,
            "restricted": 403,
            "low_stock_settings_ungranted": 403,
            "revoked_session": 401,
            "superseded_invoice": 401,
        }
        or smoke.get("schema") != "074_promotion_attribution"
        or smoke.get("registry_version") != 4
        or smoke.get("release_sha") != sha
        or before_digest != smoke.get("after_http_sha256")
        or not isinstance(before_digest, str)
        or not re.fullmatch(r"[0-9a-f]{64}", before_digest)
    ):
        raise RuntimeError("074 application security or data smoke failed")


def remove_owned_phase(name, project):
    """Clean up an interrupted phase only after verifying its owned identity."""
    result = subprocess.run(
        ["docker", "inspect", name], capture_output=True, timeout=10, check=False
    )
    if result.returncode:
        return
    detail = json.loads(result.stdout)[0]
    container_id = detail.get("Id", "")
    if (
        not re.fullmatch(r"[0-9a-f]{64}", container_id)
        or detail.get("Name") != "/" + name
        or (detail.get("Config", {}).get("Labels") or {}).get("alphatrade.rehearsal")
        != project
    ):
        raise RuntimeError("refusing to remove an unowned phase container")
    command("docker", "rm", "-f", container_id)


def final_database_fence(project, pg_image):
    """Measure the disposable post-074 fence; this is not a live-host fence."""
    db_id, _network, _password = validate_owned_database(project, pg_image)
    running = (
        command(
            "docker",
            "ps",
            "-q",
            "--no-trunc",
            "--filter",
            "label=alphatrade.rehearsal=" + project,
        )
        .decode()
        .split()
    )
    if running != [db_id]:
        raise RuntimeError("post-074 rehearsal still has running processes")
    measured = json.loads(
        command(
            "docker",
            "exec",
            db_id,
            "psql",
            "-X",
            "-At",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "rehearsal",
            "-d",
            "forward_test",
            "-c",
            "SELECT json_build_object('revision', (SELECT version_num FROM alembic_version), "
            "'clients', (SELECT count(*) FROM pg_stat_activity "
            "WHERE datname=current_database() AND pid<>pg_backend_pid() "
            "AND backend_type IN ('client backend','walsender')))",
        )
    )
    if measured != {"revision": "074_promotion_attribution", "clients": 0}:
        raise RuntimeError("post-074 database revision or client fence failed")
    return {
        **measured,
        "scope": "disposable_database_only",
        "running_non_database_processes": 0,
    }


def service_startup_images(plan, domain):
    """Pin the additional startup probes to a supplied non-authorizing plan."""
    if plan is None or not re.fullmatch(
        r"[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?", domain
    ):
        raise ValueError("service startup requires a review plan and its build domain")
    result = {}
    for role, sha in (
        ("candidate", plan["approved_candidate_sha"]),
        ("post_schema_fallback", plan["post_schema_fallback_sha"]),
    ):
        result[role] = {"sha": sha, "images": {}}
        for service in (
            "app",
            "auth-service",
            "nginx",
            "auth-migrate",
            "rustfs-init",
            "worker",
            "worker-media",
            "worker-maintenance",
        ):
            value = plan["source_images"][role][service]
            detail = image(value)
            if (detail["Config"].get("Labels") or {}).get(
                "org.opencontainers.image.revision"
            ) != sha:
                raise ValueError("service startup source label differs from bound plan")
            result[role]["images"][service] = value
    return result


def fixture_gateway(project, network):
    detail = json.loads(command("docker", "network", "inspect", network))[0]
    if (
        detail.get("Name") != network
        or not detail.get("Internal")
        or (detail.get("Labels") or {}).get("alphatrade.rehearsal") != project
    ):
        raise RuntimeError("startup fixture network ownership changed")
    configs = detail.get("IPAM", {}).get("Config", [])
    gateways = [
        ipaddress.ip_address(row["Gateway"]) for row in configs if row.get("Gateway")
    ]
    ipv4 = [
        gateway for gateway in gateways if gateway.version == 4 and gateway.is_private
    ]
    if len(ipv4) != 1:
        raise RuntimeError("startup fixture requires one private IPv4 gateway")
    return str(ipv4[0])


def fixture_auth_secret(project, migration_image):
    """Reuse the owned fixture's JWKS encryption secret without exporting it."""
    name = project + "-auth-migrate-post-schema"
    detail = json.loads(command("docker", "inspect", name))[0]
    labels = detail.get("Config", {}).get("Labels") or {}
    state = detail.get("State", {})
    values = dict(
        row.split("=", 1)
        for row in detail.get("Config", {}).get("Env", [])
        if "=" in row
    )
    secret = values.get("BETTER_AUTH_SECRET", "")
    if (
        detail.get("Name") != "/" + name
        or labels.get("alphatrade.rehearsal") != project
        or labels.get("com.docker.compose.project") != project
        or detail.get("Image") != image(migration_image)["Id"]
        or state.get("Running") is not False
        or state.get("ExitCode") != 0
        or values.get("ENVIRONMENT") != "test"
        or not re.fullmatch(r"[0-9a-f]{64}", secret)
    ):
        raise RuntimeError("auth migration fixture identity or secret is invalid")
    return secret


def service_startup(
    project, pg_image, support, sets, domain, auth_migration_image, storage_image=None
):
    """Boot actual images on the owned internal network; publish no host ports."""
    _db, network, password = validate_owned_database(project, pg_image)
    gateway = fixture_gateway(project, network)
    auth_secret = fixture_auth_secret(project, auth_migration_image)
    certs = support / "startup-certs"
    certs.mkdir(mode=0o700)
    command(
        "openssl",
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=" + domain,
        "-keyout",
        str(certs / "privkey.pem"),
        "-out",
        str(certs / "fullchain.pem"),
    )
    rustfs = (
        storage_image
        or "sha256:ed9210d6411d77ffceb70d94b964a3cb7d225983368bc25bebe01e995293dcc2"
    )
    image(rustfs)  # Never pull an unreviewed fixture during execution.
    observations = {}
    for role, bound in sets.items():
        validate_owned_database(project, pg_image)
        names = []

        def start(service, image_id, options=(), env=None, args=()):
            name = project + "-074-" + uuid4().hex[:12]
            names.append(name)
            aliases = {
                "app": "app-ingress",
                "auth-service": "auth-ingress",
                "nginx": "startup-nginx",
                "rustfs": "rustfs",
            }
            command(
                "docker",
                "run",
                "-d",
                "--pull=never",
                "--name",
                name,
                "--network",
                network,
                "--network-alias",
                aliases.get(service, service),
                "--label",
                "alphatrade.rehearsal=" + project,
                "--label",
                "com.docker.compose.project=" + project,
                "--label",
                "com.docker.compose.service=" + service,
                *options,
                *(
                    item
                    for key, val in (env or {}).items()
                    for item in ("-e", key + "=" + val)
                ),
                image_id,
                *args,
            )
            return name

        secret = uuid4().hex + uuid4().hex
        common = {
            "ENVIRONMENT": "test",
            "RELEASE_SHA": bound["sha"],
            "AUTH_JWT_ISSUER": "http://api." + domain,
            "AUTH_JWT_AUDIENCE": "isolated-rehearsal",
        }
        storage_env = {
            "RUSTFS_ENDPOINT": "http://rustfs:9000",
            "RUSTFS_ACCESS_KEY": "rehearsal",
            "RUSTFS_SECRET_KEY": secret,
        }
        worker_records = {}
        try:
            start(
                "rustfs",
                rustfs,
                (
                    "--tmpfs",
                    "/data:uid=10001,gid=10001,mode=0700",
                    "--tmpfs",
                    "/logs:uid=10001,gid=10001,mode=0700",
                ),
                {"RUSTFS_ACCESS_KEY": "rehearsal", "RUSTFS_SECRET_KEY": secret},
            )
            # Run each exact release set's real auth migration on schema 074.
            auth_migration = start(
                "auth-migrate",
                bound["images"]["auth-migrate"],
                env={
                    **common,
                    "NODE_ENV": "test",
                    "AUTH_DATABASE_URL": "postgresql://rehearsal:"
                    + password
                    + "@test-db:5432/forward_test",
                    "AUTH_BASE_URL": "http://api." + domain,
                    "BETTER_AUTH_SECRET": auth_secret,
                    "SUPER_ADMIN_OTP_EMAIL": "synthetic-super@example.com",
                    "SMTP_FROM": "synthetic@example.com",
                    "SMTP_USERNAME": "synthetic@example.com",
                    "MAIL_PROVIDER": "disabled",
                    "SMS_PROVIDER": "disabled",
                },
            )
            if command("docker", "wait", auth_migration, timeout=240).strip() != b"0":
                raise RuntimeError("bound auth migration failed")
            # By this point RustFS has had the auth migration's startup time.
            storage_init = start(
                "rustfs-init",
                bound["images"]["rustfs-init"],
                env=storage_env,
                args=("python", "/code/scripts/init-rustfs-bucket.py"),
            )
            if command("docker", "wait", storage_init, timeout=120).strip() != b"0":
                raise RuntimeError("bound storage initialization failed")
            auth = start(
                "auth-service",
                bound["images"]["auth-service"],
                env={
                    **common,
                    "AUTH_DATABASE_URL": "postgresql://rehearsal:"
                    + password
                    + "@test-db:5432/forward_test",
                    "AUTH_BASE_URL": "http://api." + domain,
                    "BASE_DOMAIN": domain,
                    "BETTER_AUTH_SECRET": auth_secret,
                    "MAIL_PROVIDER": "disabled",
                    "MAIL_FALLBACK_PROVIDER": "disabled",
                    "SMS_PROVIDER": "disabled",
                },
            )
            app = start(
                "app",
                bound["images"]["app"],
                env={
                    **common,
                    "DATABASE_URL": "postgresql+asyncpg://rehearsal:"
                    + password
                    + "@test-db:5432/forward_test",
                    "AUTH_SERVICE_URL": "http://auth-ingress:3000",
                    "AUTH_JWKS_URL": "http://auth-ingress:3000/api/auth/jwks",
                    "INVOICE_SIGNING_SECRET": secret,
                },
            )
            start(
                "nginx",
                bound["images"]["nginx"],
                (
                    "--cap-add",
                    "NET_ADMIN",
                    "--entrypoint",
                    "sh",
                    "--mount",
                    "type=bind,source="
                    + str(certs)
                    + ",target=/etc/nginx/ssl,readonly",
                ),
                args=(
                    "-c",
                    "set -e; ip route add default via "
                    + gateway
                    + "; exec /docker-entrypoint.sh nginx -g 'daemon off;'",
                ),
            )
            probe = r"""
import json,time,urllib.request,urllib.error,hashlib
cfg=json.loads(input()); results=[]
def request(url,host=None):
 req=urllib.request.Request(url,headers={'Host':host or 'api.'+cfg['domain'],'X-Forwarded-Proto':'https'})
 try:
  with urllib.request.urlopen(req,timeout=3) as r:return r.status,r.read(),r.headers.get('Content-Type','')
 except urllib.error.HTTPError as e:return e.code,e.read(),e.headers.get('Content-Type','')
for service,url in [('auth','http://auth-ingress:3000/health/ready'),('backend','http://127.0.0.1:8000/api/v1/health/ready')]:
 for attempt in range(90):
  try:
   status,raw,_=request(url); data=json.loads(raw)
   if status==200 and data.get('status')=='ready' and data.get('release')==cfg['sha']:break
  except Exception:pass
  time.sleep(1)
 else:raise RuntimeError('service readiness failed')
 results.append({'probe':service+'_ready','status':status,'release':data['release']})
for prefix in ['', 'admin.', 'superadmin.']:
 host=prefix+cfg['domain']
 for path in ['/', '/manifest.webmanifest', '/sw.js']:
  for attempt in range(30):
   try:
    status,raw,ctype=request('http://startup-nginx'+path,host)
    if status==200 and raw:break
   except Exception:pass
   time.sleep(1)
  else:raise RuntimeError('portal asset failed')
  if path=='/' and 'text/html' not in ctype:raise RuntimeError('portal is not HTML')
  if path=='/manifest.webmanifest':json.loads(raw)
  results.append({'probe':host+path,'status':status,'sha256':hashlib.sha256(raw).hexdigest()})
for path,expected in [('/api/auth/jwks',200),('/api/v1/health/ready',200),('/api/v1/admin/orders',401)]:
 status,raw,_=request('http://startup-nginx'+path)
 if status!=expected:raise RuntimeError('edge routing or authentication failed')
 data=json.loads(raw)
 if path.endswith('/jwks') and not data.get('keys'):raise RuntimeError('auth route did not serve keys')
 if path.endswith('/ready') and data.get('release')!=cfg['sha']:raise RuntimeError('backend route release differs')
 results.append({'probe':path,'status':status})
print(json.dumps({'requests':results,'scope':'startup_readiness_static_assets_and_unauthenticated_edge_only'}))
"""
            raw = command(
                "docker",
                "exec",
                "-i",
                app,
                "python",
                "-c",
                probe,
                stdin=json.dumps({"domain": domain, "sha": bound["sha"]}).encode(),
                timeout=240,
            )
            # Exercise each actual worker entrypoint and require two advancing
            # heartbeats from this nonce run, never a pre-existing fixture row.
            for service, group in (
                ("worker", "notification"),
                ("worker-media", "media"),
                ("worker-maintenance", "maintenance"),
            ):
                identity = uuid4().hex
                name = start(
                    service,
                    bound["images"][service],
                    env={
                        **common,
                        **storage_env,
                        "WORKER_GROUP": group,
                        "WORKER_ID": identity,
                        "DATABASE_URL": "postgresql+asyncpg://rehearsal:"
                        + password
                        + "@test-db:5432/forward_test",
                        "AUTH_SERVICE_URL": "http://auth-ingress:3000",
                        "AUTH_JWKS_URL": "http://auth-ingress:3000/api/auth/jwks",
                        "INVOICE_SIGNING_SECRET": secret,
                        "GEMINI_WORKER_ENABLED": "false",
                        "GEMINI_BATCH_ENABLED": "false",
                    },
                    args=("python", "-m", "app.worker"),
                )
                worker_records[service] = {
                    "container": name,
                    "group": group,
                    "heartbeat_name": "worker-" + group + ":" + identity,
                }
            heartbeat_probe = r"""
import asyncio,json
from sqlalchemy import text
from app.platform.database.database import async_session
cfg=json.loads(input())
async def main():
 first={}; result={}
 for attempt in range(90):
  async with async_session() as db:
   for service,record in cfg.items():
    row=(await db.execute(text('SELECT worker_group, heartbeat_at FROM worker_heartbeats WHERE worker_name=:name'),{'name':record['heartbeat_name']})).first()
    if row is None:continue
    if row[0]!=record['group']:raise RuntimeError('worker group mismatch')
    first.setdefault(service,row[1])
    if row[1]>first[service]:result[service]={'group':row[0],'first_heartbeat':first[service].isoformat(),'second_heartbeat':row[1].isoformat()}
  if len(result)==len(cfg):return result
  await asyncio.sleep(1)
 raise RuntimeError('worker heartbeats did not advance')
print(json.dumps(asyncio.run(main())))
"""
            worker_observations = json.loads(
                command(
                    "docker",
                    "exec",
                    "-i",
                    app,
                    "python",
                    "-c",
                    heartbeat_probe,
                    stdin=json.dumps(worker_records).encode(),
                    timeout=120,
                )
            )
            for service, record in worker_records.items():
                detail = json.loads(command("docker", "inspect", record["container"]))[
                    0
                ]
                if (
                    detail["Image"] != bound["images"][service]
                    or detail["State"]["Running"] is not True
                    or detail["RestartCount"] != 0
                ):
                    raise RuntimeError("bound worker did not remain stable")
                worker_observations[service].update(
                    image=detail["Image"], restart_count=0
                )
            observations[role] = {
                "images": bound["images"],
                "source_sha": bound["sha"],
                "observations": json.loads(raw),
                "auth_container_started": bool(auth),
                "auth_migration_exit_code": 0,
                "storage_init_exit_code": 0,
                "workers": worker_observations,
            }
        finally:
            for name in reversed(names):
                remove_owned_phase(name, project)
        final_database_fence(project, pg_image)
    return observations


def extend_074(
    project,
    pg_image,
    support,
    images,
    candidate_sha,
    startup_sets=None,
    domain=None,
    storage_image=None,
):
    db_id, network, password = validate_owned_database(project, pg_image)
    marker, secret = uuid4().hex, uuid4().hex + uuid4().hex
    command(
        "docker",
        "exec",
        db_id,
        "psql",
        "-X",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "rehearsal",
        "-d",
        "forward_test",
        "-c",
        "CREATE TABLE rehearsal_074_guard(marker text NOT NULL); INSERT INTO rehearsal_074_guard VALUES ('"
        + marker
        + "')",
    )
    url = "postgresql+asyncpg://rehearsal:" + password + "@test-db:5432/forward_test"
    env = {
        "DATABASE_URL": url,
        "REHEARSAL_MARKER": marker,
        "ENVIRONMENT": "test",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONPATH": "/rehearsal:/code",
        "AUTH_JWKS_URL": "http://127.0.0.1:39001/api/auth/jwks",
        "AUTH_JWT_ISSUER": "http://isolated-rehearsal.test",
        "AUTH_JWT_AUDIENCE": "isolated-rehearsal",
        "EXPECTED_TARGET_SCHEMA": "074_promotion_attribution",
        "EXPECTED_REGISTRY_VERSION": "4",
        "INVOICE_SIGNING_SECRET": secret,
    }

    def phase(image_id, script, mode, extra=None):
        validate_owned_database(project, pg_image)
        options = [
            value
            for key, val in {**env, **(extra or {})}.items()
            for value in ("-e", key + "=" + val)
        ]
        name = project + "-074-" + uuid4().hex[:12]
        try:
            return command(
                "docker",
                "run",
                "--rm",
                "--pull=never",
                "--name",
                name,
                "--network",
                network,
                "--label",
                "alphatrade.rehearsal=" + project,
                "--read-only",
                "--tmpfs",
                "/tmp",
                "--cap-drop",
                "ALL",
                "--security-opt",
                "no-new-privileges",
                "--mount",
                "type=bind,source=" + str(support) + ",target=/rehearsal,readonly",
                *options,
                "--entrypoint",
                "python",
                image_id,
                "-B",
                script,
                mode,
                timeout=420,
            )
        finally:
            remove_owned_phase(name, project)

    upgrade = read_result(
        phase(images["migration"], "/rehearsal/probe074.py", "upgrade"),
        "REHEARSAL_074=",
    )
    if set(upgrade.get("revisions", {})) != {
        "070_task_comments_and_reminders",
        "071_order_update_prefs",
        "072_promotion_approvals",
        "073_order_webhook_outbox",
        "074_promotion_attribution",
    }:
        raise RuntimeError("074 extension migration measurements incomplete")
    # Re-run all existing 069 HTTP/security and persisted-state smoke checks on
    # both 074 application images after the actual 074 migration.
    smokes = []
    for role, sha in (("candidate", candidate_sha), ("fallback", FALLBACK_SHA)):
        smoke = read_result(
            phase(
                images[role],
                "/rehearsal/old_probe.py",
                "fallback",
                {"RELEASE_SHA": sha},
            ),
            "REHEARSAL_RESULT=",
        )
        validate_smoke(smoke, sha)
        smokes.append(smoke)
    if smokes[0]["after_http_sha256"] != smokes[1]["before_http_sha256"]:
        raise RuntimeError("candidate and fallback persisted states differ")
    cap = read_result(
        phase(
            images["candidate"],
            "/rehearsal/probe074.py",
            "candidate",
            {"REHEARSAL_REVISION": upgrade["revision"]},
        ),
        "REHEARSAL_074=",
    )
    fallback = read_result(
        phase(
            images["fallback"],
            "/rehearsal/probe074.py",
            "fallback",
            {"REHEARSAL_CAPABILITIES": json.dumps(cap)},
        ),
        "REHEARSAL_074=",
    )
    expected_flags = {
        "selective_discard": True,
        "cross_subject_discard": True,
        "discard_replay_denied": True,
        "manipulated_age_denied": True,
        "revoked_session_denied": True,
        "withdrawal": True,
    }
    if (
        set(fallback) != set(expected_flags) | {"measurements"}
        or any(fallback[key] is not True for key in expected_flags)
        or type(fallback["measurements"]) is not dict
    ):
        raise RuntimeError("074 consent fallback measurements incomplete")
    startup = (
        service_startup(
            project,
            pg_image,
            support,
            startup_sets,
            domain,
            images["auth"],
            storage_image,
        )
        if startup_sets is not None
        else None
    )
    final_fence = final_database_fence(project, pg_image)
    return {
        "revisions": upgrade["revisions"],
        "preservation_measurements": upgrade["preservation"],
        "legacy_072_measurements": upgrade["legacy_072"],
        "consent_fallback_measurements": fallback["measurements"],
        "candidate_and_fallback_069_security_smokes": True,
        "security_smoke_measurements": {"candidate": smokes[0], "fallback": smokes[1]},
        "consent_selective_discard_and_withdrawal": True,
        "final_database_fence": final_fence,
        "service_startup": startup,
    }


def main():
    initial_code_hashes = runner_code_hashes()
    parser = argparse.ArgumentParser(description=__doc__)
    for item in (
        "baseline-image",
        "auth-migrate-image",
        "nginx-image",
        "candidate-image",
        "migration-image",
        "fallback-image",
        "candidate-sha",
    ):
        parser.add_argument("--" + item, required=True)
    parser.add_argument("--evidence-directory", type=Path)
    parser.add_argument("--receipt-directory", type=Path)
    parser.add_argument(
        "--storage-image",
        help="Immutable local RustFS fixture image ID; never a production container",
    )
    parser.add_argument("--review-plan", type=Path)
    parser.add_argument("--original-marker", type=Path)
    parser.add_argument("--original-prepared", type=Path)
    parser.add_argument("--original-runtime-state", type=Path)
    parser.add_argument(
        "--service-domain",
        help="Enable whole-service startup using this review plan's image build domain",
    )
    args = parser.parse_args()
    if args.evidence_directory is not None and (
        args.evidence_directory.exists() or args.evidence_directory.is_symlink()
    ):
        raise ValueError("evidence directory must not already exist")
    if args.receipt_directory is not None:
        if args.review_plan is None or args.service_domain is None:
            raise ValueError(
                "receipt requires a bound plan and complete service startup"
            )
        if args.receipt_directory.exists() or args.receipt_directory.is_symlink():
            raise ValueError("receipt directory must not already exist")
    original_records = original_record_inputs(
        args.review_plan,
        {
            "marker": args.original_marker,
            "prepared": args.original_prepared,
            "runtime_state": args.original_runtime_state,
        },
    )
    local_docker()
    if args.storage_image is not None:
        image(args.storage_image)
    if (
        not re.fullmatch(r"[0-9a-f]{40}", args.candidate_sha)
        or args.candidate_sha == FALLBACK_SHA
    ):
        raise ValueError("distinct full candidate source SHA required")
    command(
        "git",
        "--no-optional-locks",
        "merge-base",
        "--is-ancestor",
        FALLBACK_SHA,
        args.candidate_sha,
    )
    values = {
        "baseline": args.baseline_image,
        "auth": args.auth_migrate_image,
        "nginx": args.nginx_image,
        "candidate": args.candidate_image,
        "migration": args.migration_image,
        "fallback": args.fallback_image,
    }
    inspected = {name: image(value) for name, value in values.items()}
    pg_image = json.loads(command("docker", "image", "inspect", PG_IMAGE))[0]["Id"]
    runner = load_module(
        "old_recovery_runner", ROOT / "scripts/recovery-forward-runtime-058-to-069.py"
    )
    # Keep the unchanged 069 workflow, but label even its network-none image
    # probes with this run's owner and suppress all subprocess diagnostics.
    runner.command = command
    policy = runner.validator
    profile = policy.plan_profile(4)
    if profile["post_schema_fallback_sha"] != FALLBACK_SHA:
        raise ValueError("runner and review policy fallback sources differ")
    verify_auth_source(values["auth"], inspected["auth"]["Config"])
    bound_plan = (
        reviewed_plan(policy, args.review_plan.read_bytes(), values, args.candidate_sha)
        if args.review_plan is not None
        else None
    )
    startup_sets = (
        service_startup_images(bound_plan, args.service_domain)
        if args.service_domain is not None
        else None
    )
    origin_review = (
        reviewed_origin(policy, bound_plan, original_records)
        if original_records is not None
        else None
    )
    graph_plan = {
        "version": 4,
        "pre_schema": profile["pre_schema"],
        "target_schema": profile["target_schema"],
        "source_images": {
            "candidate": {"app": values["candidate"], "migrate": values["migration"]}
        },
    }
    policy.validate_migration_image_config(inspected["migration"]["Config"])
    for service in ("app", "migrate"):
        value = graph_plan["source_images"]["candidate"][service]
        policy.validate_migration_image_graph(
            graph_plan,
            command(
                *policy.migration_image_probe_command(
                    graph_plan, value, service=service
                )
            ),
        )
    fallback_plan = {
        **graph_plan,
        "source_images": {"candidate": {"app": values["fallback"]}},
    }
    policy.validate_migration_image_graph(
        fallback_plan,
        command(
            *policy.migration_image_probe_command(
                fallback_plan, values["fallback"], service="app"
            )
        ),
    )
    with tempfile.TemporaryDirectory(prefix="recovery-forward-074-", dir="/tmp") as tmp:
        base = Path(tmp)
        (base / "input").mkdir()
        (base / "source.git").symlink_to(ROOT / ".git", target_is_directory=True)
        for role, sha in (
            ("candidate", args.candidate_sha),
            ("migration", args.candidate_sha),
            ("fallback", FALLBACK_SHA),
        ):
            runner.verify_source(values[role], sha, base)
        plan = synthetic_plan(
            policy, values["baseline"], values["auth"], values["nginx"]
        )
        policy.prepare_validation(plan)
        plan_path = base / "input/plan.json"
        plan_path.write_text(json.dumps(plan))
        support = base / "support"
        (support / "scripts").mkdir(parents=True)
        (support / "scripts/__init__.py").write_text("")
        for source, target in (
            ("recovery-forward-probe-058-to-069.py", "old_probe.py"),
            ("recovery-forward-probe-058-to-074.py", "probe074.py"),
            (
                "recovery_preservation_070_to_073.py",
                "scripts/recovery_preservation_070_to_073.py",
            ),
            ("check_migration_safety.py", "scripts/check_migration_safety.py"),
        ):
            shutil.copy2(ROOT / "scripts" / source, support / target)
        # The old runner writes only in a private temporary copy of its source directory.
        runner_dir = base / "runner"
        runner_dir.mkdir()
        for name in (
            "recovery-forward-probe-058-to-069.py",
            "recovery_release_plan.py",
            "recovery_writer_fence.py",
            "recovery-controlled-release.sh",
        ):
            shutil.copy2(ROOT / "scripts" / name, runner_dir / name)
        runner.HERE = runner_dir
        actual_validate = policy.validate_evidence
        measured = {}
        baseline_evidence = {}
        final_receipt_fence = {}

        def validate_then_extend(plan_arg, receipt, artifacts):
            def extend(project):
                measured.update(
                    extend_074(
                        project,
                        pg_image,
                        support,
                        values,
                        args.candidate_sha,
                        startup_sets,
                        args.service_domain,
                        args.storage_image,
                    )
                )

            verified = validate_baseline_then_extend(
                actual_validate, extend, plan_arg, receipt, artifacts
            )
            if args.receipt_directory is not None:
                final_receipt_fence.update(
                    capture_receipt_fence(
                        receipt["rehearsal_project"], pg_image, bound_plan
                    )
                )
            baseline_evidence.update(
                scope="synthetic_058_to_069_baseline_only",
                plan=plan_arg,
                receipt=receipt,
                artifacts_utf8={
                    name: raw.decode("utf-8") for name, raw in artifacts.items()
                },
                validation=verified,
            )
            return verified

        policy.validate_evidence = validate_then_extend
        original_argv = sys.argv
        try:
            sys.argv = [
                "synthetic-069-baseline",
                "--plan",
                str(plan_path),
                "--recovery-root",
                str(base),
            ]
            with (
                contextlib.redirect_stdout(io.StringIO()),
                contextlib.redirect_stderr(io.StringIO()),
            ):
                runner.main()
        finally:
            sys.argv = original_argv
            policy.validate_evidence = actual_validate
        if not measured:
            raise RuntimeError("synthetic 074 extension was not measured")
        review = None
        if bound_plan is not None:
            artifact = {
                "check": "074_unchanged_rows_synthetic_review",
                "plan_sha256": policy.digest(bound_plan),
                "source_images_sha256": policy.digest(bound_plan["source_images"]),
                "observations": measured["preservation_measurements"],
            }
            raw_artifact = json.dumps(
                artifact, sort_keys=True, separators=(",", ":")
            ).encode()
            review = {
                "inspection": policy.inspect_074_preservation_measurements(
                    bound_plan, raw_artifact
                ),
                "image_roles_checked": [
                    "candidate.app",
                    "candidate.migrate",
                    "post_schema_fallback.app",
                ],
                "other_release_images": "not_verified",
                "artifact": artifact,
            }
            review.update(
                supplemental_reviews(
                    policy, bound_plan, measured, values, args.candidate_sha
                )
            )
        if runner_code_hashes() != initial_code_hashes:
            raise RuntimeError("rehearsal code changed during execution")
        summary = {
            "status": "passed_synthetic_only",
            "activation_authorized": False,
            "profile4_evidence": "validated_isolated_outputs"
            if args.receipt_directory
            else "unqualified",
            "runner_code_sha256": initial_code_hashes,
            "prospective_fallback_sha": FALLBACK_SHA,
            "fallback_qualified": False,
            "auth_migration_source_and_rebuild": "matches_prospective_fallback_source_only",
            "069_runner_and_validator": "passed_with_synthetic_recovery_metadata",
            "post_069": measured,
            "plan_bound_preservation_review": review,
            "original_records_review": origin_review,
            "final_writer_fence_after_074": "not_qualified",
            "real_recovery_point_marker_and_images": "not_verified",
            "restore": "not_performed",
        }
        if args.receipt_directory is not None:
            receipt, artifacts = make_074_receipt(
                policy, bound_plan, baseline_evidence, measured, final_receipt_fence
            )
            write_json_bundle(
                args.receipt_directory,
                {
                    "receipt.json": receipt,
                    "code-provenance.json": initial_code_hashes,
                    **{
                        name + ".json": json.loads(raw)
                        for name, raw in artifacts.items()
                    },
                },
                "validated_isolated_074_outputs",
            )
        if args.evidence_directory is not None:
            write_evidence_bundle(args.evidence_directory, summary, baseline_evidence)
        print(json.dumps(summary, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print(
            "Synthetic 074 rehearsal failed; diagnostic output withheld.",
            file=sys.stderr,
        )
        raise SystemExit(1) from None

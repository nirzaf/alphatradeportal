#!/usr/bin/env python3
"""Pure recovery plan/evidence validation. Never authorizes or executes activation.

The caller supplies independently collected JSON and runner output bytes. Digests
bind observations to artifacts; they do not authenticate the runner or operator.
A trusted execution layer must establish provenance before using this result.
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any, cast

PRE_CHANGE_SHA = "fad70ddcd053b29f3bebcd4e4485e69707088bdb"
INCOMPATIBLE_REVISIONS = ("059_staff_access_policy", "060_sales_reporting_targets")
PRE_SCHEMA = "058_explicit_fulfillment"
TARGET_SCHEMA = "060_sales_reporting_targets"
POST_SCHEMA_FALLBACK = "7748c2a2cb2333406a9d5c1a7a099024b0e9e6eb"
PROJECT = "ckc"
OPTIONAL_WRITERS = frozenset({"migrate", "auth-migrate", "rustfs-init"})
NON_WRITERS = frozenset({"vector", "grafana", "loki"})
WRITERS = frozenset(
    {
        "app",
        "auth-service",
        "worker",
        "worker-media",
        "worker-maintenance",
        "health-monitor",
        "seed",
        "seed-auth",
    }
)
CHECKS = frozenset(
    {
        "writer_fence",
        "maintenance",
        "migration",
        "application_fallback",
        "security",
    }
)
MAX_BYTES = 256 * 1024
MAX_AGE = timedelta(hours=24)


class PlanError(ValueError):
    """Evidence is malformed, incomplete, stale or incompatible."""


def require(condition: bool, message: str) -> None:
    if not condition:
        raise PlanError(message)


def fields(value: Any, names: set[str] | frozenset[str], label: str) -> dict[str, Any]:
    require(
        type(value) is dict and set(value) == names,
        f"{label}: unexpected/missing fields",
    )
    return cast(dict[str, Any], value)


def digest(value: Any) -> str:
    try:
        encoded = json.dumps(
            value, sort_keys=True, separators=(",", ":"), allow_nan=False
        ).encode()
    except (TypeError, ValueError, RecursionError) as exc:
        raise PlanError("invalid JSON value") from exc
    require(len(encoded) <= MAX_BYTES, "JSON exceeds size limit")
    return hashlib.sha256(encoded).hexdigest()


def token(value: Any, pattern: str, label: str) -> None:
    require(
        type(value) is str and re.fullmatch(pattern, value) is not None,
        f"invalid {label}",
    )


def fresh(value: Any, now: datetime) -> datetime:
    require(type(value) is str, "timestamp must be a string")
    try:
        result = datetime.fromisoformat(value.replace("Z", "+00:00"))
        require(result.utcoffset() is not None, "timestamp requires timezone")
        require(timedelta(0) <= now - result <= MAX_AGE, "stale/future evidence")
        return result
    except (ValueError, OverflowError) as exc:
        raise PlanError("invalid/stale timestamp") from exc


def validate_plan(plan: Any, *, now: datetime | None = None) -> dict[str, Any]:
    """Return a bounded, deterministic plan summary; no operational actions."""
    now = now or datetime.now(timezone.utc)
    require(now.utcoffset() is not None, "now requires timezone")
    plan_hash = digest(plan)
    p = fields(
        plan,
        {
            "version",
            "recovery_mode",
            "forward_only_authorization",
            "created_at",
            "approved_candidate_sha",
            "pre_change_sha",
            "pre_schema",
            "target_schema",
            "post_schema_fallback_sha",
            "source_images",
            "recovery_point",
            "validation_job",
            "expected_fenced_inventory",
            "rollback",
        },
        "plan",
    )
    require(type(p["version"]) is int and p["version"] == 1, "unsupported plan version")
    require(
        p["recovery_mode"] == "forward_only_no_database_restore",
        "unsupported recovery mode",
    )
    require(
        p["forward_only_authorization"]
        == "no need to restore from backups, just fix the issues occurs during release and release it",
        "missing exact forward-only user authorization",
    )
    fresh(p["created_at"], now)
    for name in (
        "approved_candidate_sha",
        "pre_change_sha",
        "post_schema_fallback_sha",
    ):
        token(p[name], r"[0-9a-f]{40}", name)
    require(
        p["pre_schema"] == PRE_SCHEMA and p["target_schema"] == TARGET_SCHEMA,
        "schema boundary mismatch",
    )
    require(
        p["post_schema_fallback_sha"] == POST_SCHEMA_FALLBACK,
        "unapproved post-schema fallback",
    )
    require(p["pre_change_sha"] == PRE_CHANGE_SHA, "unapproved pre-change release")
    require(p["pre_change_sha"] == PRE_CHANGE_SHA, "unapproved pre-change release")
    images = fields(
        p["source_images"],
        {"candidate", "pre_change", "post_schema_fallback"},
        "source images",
    )
    for image_set in images.values():
        fields(image_set, {"app", "auth-service", "nginx"}, "image set")
        for value in image_set.values():
            token(value, r"sha256:[0-9a-f]{64}", "immutable image digest")
    rp = fields(
        p["recovery_point"],
        {
            "id",
            "status",
            "created_at",
            "application_release_sha",
            "migration_head",
            "database_checksum",
            "media_manifest_checksum",
            "archive_available",
        },
        "recovery point",
    )
    token(rp["id"], r"RP-[0-9]{8}-[0-9]{6}", "recovery point ID")
    require(
        rp["status"] == "verified" and rp["archive_available"] is True,
        "unverified/unavailable recovery archive",
    )
    fresh(rp["created_at"], now)
    require(
        rp["application_release_sha"] == p["pre_change_sha"]
        and rp["migration_head"] == PRE_SCHEMA,
        "recovery point deployed identity mismatch",
    )
    for name in ("database_checksum", "media_manifest_checksum"):
        token(rp[name], r"[0-9a-f]{64}", name)
    job = fields(
        p["validation_job"],
        {
            "id",
            "recovery_point_id",
            "status",
            "mode",
            "limitation_acknowledgment",
            "completed_at",
        },
        "validation job",
    )
    token(job["id"], r"[A-Za-z0-9][A-Za-z0-9_.-]{0,95}", "job ID")
    require(
        job["recovery_point_id"] == rp["id"] and job["status"] == "validated",
        "validation job mismatch",
    )
    require(
        job["mode"] == "metadata_only"
        and job["limitation_acknowledgment"] == "V1_METADATA_ONLY_IS_NOT_A_RESTORE",
        "metadata-only limitation unacknowledged",
    )
    require(
        fresh(job["completed_at"], now) >= fresh(rp["created_at"], now),
        "job predates recovery point",
    )
    inventory = p["expected_fenced_inventory"]
    require(
        type(inventory) is list and 1 <= len(inventory) <= 128,
        "invalid runtime inventory",
    )
    names = set()
    for writer_value in inventory:
        writer = fields(
            writer_value, {"service", "project", "state", "instances"}, "writer"
        )
        token(writer["service"], r"[a-z][a-z0-9-]{0,63}", "writer service")
        require(
            writer["project"] == PROJECT and writer["service"] not in names,
            "foreign/duplicate writer",
        )
        require(
            type(writer["instances"]) is int and 0 <= writer["instances"] <= 128,
            "invalid instance count",
        )
        require(
            (writer["state"] == "stopped" and writer["instances"] == 0)
            or (
                writer["service"] in NON_WRITERS
                and writer["state"] == "running"
                and writer["instances"] > 0
            ),
            "running writer or unclassified peer",
        )
        names.add(writer["service"])
    require(WRITERS <= names, "incomplete writer coverage")
    rollback = fields(
        p["rollback"],
        {
            "decision_boundary",
            "pre_schema_fallback_sha",
            "after_schema_policy",
            "session_invoice_policy",
            "queue_policy",
            "storage_fence",
            "external_project",
        },
        "rollback",
    )
    require(
        rollback
        == {
            "decision_boundary": "before_schema_change",
            "pre_schema_fallback_sha": p["pre_change_sha"],
            "after_schema_policy": "compatible_060_fallback_preserve_data_keep_fenced",
            "session_invoice_policy": "preserve_current_epochs",
            "queue_policy": "preserve_current_queues",
            "storage_fence": "postgres_and_rustfs",
            "external_project": "l4l_excluded",
        },
        "unsafe rollback boundary/policy",
    )
    return {
        "status": "plan_only",
        "plan_sha256": plan_hash,
        "activation_authorized": False,
        "inventory_semantics": "planned_inventory_not_observed",
        "recovery_mode": "forward_only_no_database_restore",
        "restore_status": "untested_not_required_for_forward_only",
    }


def validate_evidence(
    plan: Any, receipt: Any, artifacts: dict[str, bytes], *, now: datetime | None = None
) -> dict[str, Any]:
    """Validate isolated-runner outputs, not generic operator attestations.

    Artifact keys are opaque names, never filesystem paths to open or execute.
    Every output is JSON with shared binding fields and check-specific observations.
    """
    now = now or datetime.now(timezone.utc)
    result = validate_plan(plan, now=now)
    digest(receipt)
    r = fields(
        receipt,
        {
            "version",
            "runner",
            "isolation",
            "rehearsal_project",
            "completed_at",
            "plan_sha256",
            "source_images_sha256",
            "outputs",
        },
        "receipt",
    )
    require(
        type(r["version"]) is int and r["version"] == 1, "unsupported receipt version"
    )
    require(
        r["runner"] == "recovery-rehearsal-v1"
        and r["isolation"] == "disposable_compose",
        "not an isolated runner",
    )
    token(
        r["rehearsal_project"],
        r"recovery-rehearsal-[a-z0-9][a-z0-9-]{0,47}",
        "isolated rehearsal project",
    )
    completed = fresh(r["completed_at"], now)
    require(completed >= fresh(plan["created_at"], now), "receipt predates plan")
    require(
        r["plan_sha256"] == result["plan_sha256"]
        and r["source_images_sha256"] == digest(plan["source_images"]),
        "receipt plan/image mismatch",
    )
    outputs = fields(r["outputs"], CHECKS, "runner outputs")
    require(
        type(artifacts) is dict and set(artifacts) == CHECKS,
        "missing/extra runner artifacts",
    )
    require(
        all(type(v) is bytes and len(v) <= MAX_BYTES for v in artifacts.values()),
        "invalid/oversize artifact",
    )
    require(
        sum(map(len, artifacts.values())) <= MAX_BYTES * 2,
        "artifact total exceeds limit",
    )
    observations: dict[str, Any] = {}
    for check in sorted(CHECKS):
        token(outputs[check], r"[0-9a-f]{64}", "output checksum")
        raw = artifacts[check]
        require(
            hashlib.sha256(raw).hexdigest() == outputs[check],
            "output checksum mismatch",
        )
        try:
            output = json.loads(raw, object_pairs_hook=_unique_object)
        except (ValueError, UnicodeError, RecursionError) as exc:
            raise PlanError("malformed runner output") from exc
        fields(
            output,
            {
                "check",
                "plan_sha256",
                "source_images_sha256",
                "exit_code",
                "observations",
            },
            "runner output",
        )
        require(
            output["check"] == check
            and output["plan_sha256"] == r["plan_sha256"]
            and output["source_images_sha256"] == r["source_images_sha256"],
            "output binding mismatch",
        )
        require(
            type(output["exit_code"]) is int and output["exit_code"] == 0,
            "runner check failed",
        )
        observations[check] = output["observations"]
    fence = observations.get("writer_fence")
    require(type(fence) is dict, "writer_fence: missing captured facts")
    fence = dict(cast(dict[str, Any], fence))
    facts = fence.pop("captured_container_facts", None)
    captured_at = fence.pop("captured_at", None)
    require(
        fresh(plan["created_at"], now) <= fresh(captured_at, now) <= completed,
        "capture outside rehearsal window",
    )
    _validate_container_facts(
        facts,
        r["rehearsal_project"],
        {row["service"] for row in plan["expected_fenced_inventory"]},
    )
    observations["writer_fence"] = fence
    expected = {
        "writer_fence": {
            "expected_inventory_sha256": digest(plan["expected_fenced_inventory"]),
            "active_database_writers": 0,
            "active_storage_writers": 0,
            "active_network_writer_peers": 0,
            "stop_scope": "rehearsal_project_network_peers",
            "docker_operation_scope": "project_only",
            "external_project": "l4l_excluded",
        },
        "maintenance": {
            "public_http_status": 503,
            "auth_http_status": 503,
            "api_http_status": 503,
        },
        "migration": {"from": PRE_SCHEMA, "to": TARGET_SCHEMA, "registry_version": 2},
        "application_fallback": {
            "release_sha": POST_SCHEMA_FALLBACK,
            "schema": TARGET_SCHEMA,
            "registry_version": 2,
            "restricted_request_status": 403,
        },
        "security": {
            "revoked_session_status": 401,
            "revoked_invoice_status": 401,
            "restricted_request_status": 403,
        },
    }
    # Canonical JSON comparison distinguishes true from 1 and false from 0.
    for check, expected_output in expected.items():
        require(
            digest(observations[check]) == digest(expected_output),
            f"{check}: observations failed",
        )
    return {
        **result,
        "evidence_status": "validated_isolated_outputs",
        "receipt_sha256": digest(receipt),
        "provenance": "caller_must_authenticate_runner",
    }


def _unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        require(key not in result, "duplicate JSON key")
        result[key] = value
    return result


def prepare_validation(plan: Any, *, now: datetime | None = None) -> dict[str, Any]:
    """Preflight only; current measured rehearsal and root review remain required."""
    return {
        **validate_plan(plan, now=now),
        "required_checks": sorted(CHECKS),
        "incompatible_revisions": list(INCOMPATIBLE_REVISIONS),
        "restore_gate": "not_applicable_forward_only_restore_untested",
    }


def _validate_container_facts(
    facts: Any, project: str, expected_services: set[str]
) -> None:
    """Check captured isolated Docker facts separately from desired inventory.

    A trusted collector must enumerate project/network peers, including absent
    profile services. This pure validator cannot discover omitted processes.
    """
    require(
        type(facts) is list and 1 <= len(facts) <= 128,
        "invalid captured container facts",
    )
    identities = set()
    services = set()
    for fact_value in facts:
        fact = fields(
            fact_value,
            {"service", "project", "container_id", "state"},
            "captured container",
        )
        token(fact["service"], r"[a-z][a-z0-9-]{0,63}", "captured service")
        require(fact["project"] == project, "captured project mismatch")
        require(type(fact["state"]) is str, "invalid captured state")
        if fact["state"] == "absent":
            require(fact["container_id"] is None, "absent container has identity")
        else:
            token(fact["container_id"], r"[0-9a-f]{64}", "captured container ID")
            require(
                fact["state"] in {"exited", "dead"}
                or (fact["service"] in NON_WRITERS and fact["state"] == "running"),
                "captured running writer",
            )
        identity = (fact["service"], fact["container_id"])
        require(identity not in identities, "duplicate captured container")
        identities.add(identity)
        services.add(fact["service"])
    require(expected_services <= services, "captured writer coverage incomplete")

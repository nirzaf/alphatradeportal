"""Fail-closed contract tests for the non-operational release planner."""

from __future__ import annotations

import copy
import hashlib
import json
from datetime import datetime, timezone

import pytest
from scripts import recovery_release_plan as policy

NOW = datetime(2026, 10, 29, 12, tzinfo=timezone.utc)
STAMP = "2026-10-29T11:00:00Z"


@pytest.fixture
def plan():
    return {
        "version": 1,
        "recovery_mode": "forward_only_no_database_restore",
        "forward_only_authorization": "no need to restore from backups, just fix the issues occurs during release and release it",
        "created_at": STAMP,
        "approved_candidate_sha": "a" * 40,
        "pre_change_sha": policy.PRE_CHANGE_SHA,
        "pre_schema": policy.PRE_SCHEMA,
        "target_schema": policy.TARGET_SCHEMA,
        "post_schema_fallback_sha": policy.POST_SCHEMA_FALLBACK,
        "source_images": {
            role: {service: "sha256:" + "1" * 64 for service in ("app", "auth-service", "nginx")}
            for role in ("candidate", "pre_change", "post_schema_fallback")
        },
        "recovery_point": {
            "id": "RP-20261029-110000",
            "status": "verified",
            "created_at": STAMP,
            "application_release_sha": policy.PRE_CHANGE_SHA,
            "migration_head": policy.PRE_SCHEMA,
            "database_checksum": "2" * 64,
            "media_manifest_checksum": "3" * 64,
            "archive_available": True,
        },
        "validation_job": {
            "id": "validation-123",
            "recovery_point_id": "RP-20261029-110000",
            "status": "validated",
            "mode": "metadata_only",
            "limitation_acknowledgment": "V1_METADATA_ONLY_IS_NOT_A_RESTORE",
            "completed_at": STAMP,
        },
        "expected_fenced_inventory": [
            {"service": name, "project": policy.PROJECT, "state": "stopped", "instances": 0}
            for name in sorted(policy.WRITERS)
        ],
        "rollback": {
            "decision_boundary": "before_schema_change",
            "pre_schema_fallback_sha": policy.PRE_CHANGE_SHA,
            "after_schema_policy": "compatible_060_fallback_preserve_data_keep_fenced",
            "session_invoice_policy": "preserve_current_epochs",
            "queue_policy": "preserve_current_queues",
            "storage_fence": "postgres_and_rustfs",
            "external_project": "l4l_excluded",
        },
    }


def evidence(plan):
    observations = {
        "writer_fence": {
            "expected_inventory_sha256": policy.digest(plan["expected_fenced_inventory"]),
            "captured_at": STAMP,
            "captured_container_facts": [
                {
                    "service": service,
                    "project": "recovery-rehearsal-test",
                    "container_id": None,
                    "state": "absent",
                }
                for service in sorted(row["service"] for row in plan["expected_fenced_inventory"])
            ],
            "active_database_writers": 0,
            "active_storage_writers": 0,
            "active_network_writer_peers": 0,
            "stop_scope": "rehearsal_project_network_peers",
            "docker_operation_scope": "project_only",
            "external_project": "l4l_excluded",
        },
        "maintenance": {"public_http_status": 503, "auth_http_status": 503, "api_http_status": 503},
        "migration": {"from": policy.PRE_SCHEMA, "to": policy.TARGET_SCHEMA, "registry_version": 2},
        "application_fallback": {
            "release_sha": policy.POST_SCHEMA_FALLBACK,
            "schema": policy.TARGET_SCHEMA,
            "registry_version": 2,
            "restricted_request_status": 403,
        },
        "security": {
            "revoked_session_status": 401,
            "revoked_invoice_status": 401,
            "restricted_request_status": 403,
        },
    }
    receipt = {
        "version": 1,
        "runner": "recovery-rehearsal-v1",
        "isolation": "disposable_compose",
        "rehearsal_project": "recovery-rehearsal-test",
        "completed_at": STAMP,
        "plan_sha256": policy.digest(plan),
        "source_images_sha256": policy.digest(plan["source_images"]),
        "outputs": {},
    }
    artifacts = {}
    for name, observed in observations.items():
        artifacts[name] = json.dumps(
            {
                "check": name,
                "plan_sha256": receipt["plan_sha256"],
                "source_images_sha256": receipt["source_images_sha256"],
                "exit_code": 0,
                "observations": observed,
            }
        ).encode()
        receipt["outputs"][name] = hashlib.sha256(artifacts[name]).hexdigest()
    return receipt, artifacts


def test_valid_plan_and_bound_outputs_never_authorize_activation(plan):
    receipt, artifacts = evidence(plan)
    result = policy.validate_evidence(plan, receipt, artifacts, now=NOW)
    assert result["status"] == "plan_only"
    assert result["activation_authorized"] is False
    assert result["evidence_status"] == "validated_isolated_outputs"
    assert result["provenance"] == "caller_must_authenticate_runner"


@pytest.mark.parametrize(
    "path,value",
    [
        (("version",), True),
        (("created_at",), "2026-10-27T11:00:00Z"),
        (("created_at",), "2026-10-29T13:00:00Z"),
        (("created_at",), "2026-10-29T11:00:00"),
        (("created_at",), False),
        (("approved_candidate_sha",), "a" * 8),
        (("post_schema_fallback_sha",), policy.PRE_CHANGE_SHA),
        (("target_schema",), policy.PRE_SCHEMA),
        (("recovery_point", "application_release_sha"), "b" * 40),
        (("recovery_point", "migration_head"), policy.TARGET_SCHEMA),
        (("recovery_point", "archive_available"), 1),
        (("recovery_point", "status"), "available"),
        (("recovery_point", "database_checksum"), ""),
        (("validation_job", "recovery_point_id"), "RP-other"),
        (("validation_job", "completed_at"), "2026-10-29T10:00:00Z"),
        (("validation_job", "limitation_acknowledgment"), True),
        (("rollback", "pre_schema_fallback_sha"), policy.POST_SCHEMA_FALLBACK),
        (("rollback", "decision_boundary"), "after_schema_change"),
        (("rollback", "external_project"), "l4l"),
        (("source_images", "candidate", "app"), "latest"),
    ],
)
def test_invalid_plan_fields_fail_closed(plan, path, value):
    target = plan
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value
    with pytest.raises(policy.PlanError):
        policy.validate_plan(plan, now=NOW)


@pytest.mark.parametrize(
    "mutation", ["missing", "duplicate", "running", "foreign", "boolean_count"]
)
def test_writer_coverage_failures(plan, mutation):
    writers = plan["expected_fenced_inventory"]
    if mutation == "missing":
        writers.pop()
    elif mutation == "duplicate":
        writers.append(copy.deepcopy(writers[0]))
    elif mutation == "running":
        writers[0].update(state="running", instances=1)
    elif mutation == "foreign":
        writers[0]["project"] = "l4l"
    else:
        writers[0]["instances"] = False
    with pytest.raises(policy.PlanError):
        policy.validate_plan(plan, now=NOW)


@pytest.mark.parametrize("value", [None, True, [], {}, {"confirmed": True}, "x" * policy.MAX_BYTES])
def test_malformed_plan(value):
    with pytest.raises(policy.PlanError):
        policy.validate_plan(value, now=NOW)


@pytest.mark.parametrize(
    "field,value",
    [
        ("plan_sha256", "0" * 64),
        ("source_images_sha256", "0" * 64),
        ("completed_at", "2026-10-27T11:00:00Z"),
        ("completed_at", "2026-10-29T10:00:00Z"),
        ("isolation", "production"),
        ("runner", "operator_assertion"),
        ("version", True),
        ("outputs", True),
    ],
)
def test_receipt_failures(plan, field, value):
    receipt, artifacts = evidence(plan)
    receipt[field] = value
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(plan, receipt, artifacts, now=NOW)


@pytest.mark.parametrize("check", sorted(policy.CHECKS))
@pytest.mark.parametrize(
    "mutation", ["missing", "hash", "attestation", "binding", "failure", "observations"]
)
def test_each_output_required_and_observed(plan, check, mutation):
    receipt, artifacts = evidence(plan)
    if mutation == "missing":
        del artifacts[check]
    elif mutation == "hash":
        artifacts[check] += b" "
    else:
        output = json.loads(artifacts[check])
        if mutation == "attestation":
            output = {"passed": True}
        elif mutation == "binding":
            output["plan_sha256"] = "0" * 64
        elif mutation == "failure":
            output["exit_code"] = 1
        else:
            output["observations"] = {"verified": True}
        artifacts[check] = json.dumps(output).encode()
        receipt["outputs"][check] = hashlib.sha256(artifacts[check]).hexdigest()
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(plan, receipt, artifacts, now=NOW)


@pytest.mark.parametrize(
    "payload", [b'{"check":1,"check":2}', b"not json", b"\xff", b"x" * (policy.MAX_BYTES + 1)]
)
def test_malformed_runner_artifact(plan, payload):
    receipt, artifacts = evidence(plan)
    artifacts["maintenance"] = payload
    receipt["outputs"]["maintenance"] = hashlib.sha256(payload).hexdigest()
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(plan, receipt, artifacts, now=NOW)


def test_unknown_plan_fields_and_nan_are_rejected(plan):
    plan["execute"] = True
    with pytest.raises(policy.PlanError):
        policy.validate_plan(plan, now=NOW)
    plan["execute"] = float("nan")
    with pytest.raises(policy.PlanError):
        policy.validate_plan(plan, now=NOW)


def test_old_role_only_source_cannot_be_post_schema_fallback(plan):
    receipt, artifacts = evidence(plan)
    output = json.loads(artifacts["application_fallback"])
    output["observations"]["release_sha"] = plan["pre_change_sha"]
    artifacts["application_fallback"] = json.dumps(output).encode()
    receipt["outputs"]["application_fallback"] = hashlib.sha256(
        artifacts["application_fallback"]
    ).hexdigest()
    with pytest.raises(policy.PlanError, match="application_fallback"):
        policy.validate_evidence(plan, receipt, artifacts, now=NOW)


def test_prepare_is_not_restore_proof(plan):
    result = policy.prepare_validation(plan, now=NOW)
    assert result["activation_authorized"] is False
    assert result["incompatible_revisions"] == list(policy.INCOMPATIBLE_REVISIONS)
    assert result["restore_gate"] == "not_applicable_forward_only_restore_untested"
    assert result["restore_status"] == "untested_not_required_for_forward_only"


@pytest.mark.parametrize("service", ["health-monitor", "seed", "seed-auth"])
@pytest.mark.parametrize("failure", ["missing", "running"])
def test_health_and_profile_seed_writers_must_be_fenced(plan, service, failure):
    if failure == "missing":
        plan["expected_fenced_inventory"] = [
            row for row in plan["expected_fenced_inventory"] if row["service"] != service
        ]
    else:
        next(row for row in plan["expected_fenced_inventory"] if row["service"] == service).update(
            state="running", instances=1
        )
    with pytest.raises(policy.PlanError):
        policy.prepare_validation(plan, now=NOW)


def test_ckc_inventory_allows_running_observability_and_stopped_oneoffs(plan):
    plan["expected_fenced_inventory"] += [
        {"service": service, "project": "ckc", "state": "running", "instances": 1}
        for service in sorted(policy.NON_WRITERS)
    ] + [
        {"service": service, "project": "ckc", "state": "stopped", "instances": 0}
        for service in sorted(policy.OPTIONAL_WRITERS)
    ]
    receipt, artifacts = evidence(plan)
    assert (
        policy.validate_evidence(plan, receipt, artifacts, now=NOW)["activation_authorized"]
        is False
    )


@pytest.mark.parametrize("service", sorted(policy.OPTIONAL_WRITERS) + ["unknown-db-writer"])
def test_running_optional_or_unknown_writer_fails(plan, service):
    plan["expected_fenced_inventory"].append(
        {"service": service, "project": "ckc", "state": "running", "instances": 1}
    )
    with pytest.raises(policy.PlanError):
        policy.validate_plan(plan, now=NOW)


@pytest.mark.parametrize(
    "field,value",
    [
        ("active_network_writer_peers", 1),
        ("stop_scope", "eight_known_services_only"),
        ("docker_operation_scope", "global_docker_stop"),
        ("external_project", "l4l_stopped"),
    ],
)
def test_fence_requires_all_project_peers_and_excludes_global_stops(plan, field, value):
    receipt, artifacts = evidence(plan)
    output = json.loads(artifacts["writer_fence"])
    output["observations"][field] = value
    artifacts["writer_fence"] = json.dumps(output).encode()
    receipt["outputs"]["writer_fence"] = hashlib.sha256(artifacts["writer_fence"]).hexdigest()
    with pytest.raises(policy.PlanError, match="writer_fence"):
        policy.validate_evidence(plan, receipt, artifacts, now=NOW)


def test_preparation_only_describes_desired_fence_without_live_observation(plan):
    result = policy.prepare_validation(plan, now=NOW)
    assert result["inventory_semantics"] == "planned_inventory_not_observed"
    assert "runtime_inventory" not in plan
    assert "captured_container_facts" not in plan
    assert result["activation_authorized"] is False


def test_legacy_runtime_observation_field_is_rejected(plan):
    plan["runtime_inventory"] = plan.pop("expected_fenced_inventory")
    with pytest.raises(policy.PlanError):
        policy.prepare_validation(plan, now=NOW)


@pytest.mark.parametrize(
    "mutation",
    [
        "missing",
        "running",
        "production_project",
        "foreign_project",
        "old_capture",
        "no_facts",
        "production_receipt",
    ],
)
def test_rehearsal_facts_are_independent_from_planned_shape(plan, mutation):
    receipt, artifacts = evidence(plan)
    output = json.loads(artifacts["writer_fence"])
    observed = output["observations"]
    if mutation == "missing":
        observed["captured_container_facts"].pop()
    elif mutation == "running":
        observed["captured_container_facts"][0].update(state="running", container_id="9" * 64)
    elif mutation in ("production_project", "foreign_project"):
        observed["captured_container_facts"][0]["project"] = (
            "ckc" if mutation == "production_project" else "l4l"
        )
    elif mutation == "old_capture":
        observed["captured_at"] = "2026-10-29T10:00:00Z"
    elif mutation == "no_facts":
        del observed["captured_container_facts"]
    else:
        receipt["rehearsal_project"] = "ckc"
    artifacts["writer_fence"] = json.dumps(output).encode()
    receipt["outputs"]["writer_fence"] = hashlib.sha256(artifacts["writer_fence"]).hexdigest()
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(plan, receipt, artifacts, now=NOW)


@pytest.mark.parametrize(
    "path,value",
    [
        (("recovery_mode",), "restore_from_backup"),
        (("recovery_mode",), "archive_restore"),
        (("forward_only_authorization",), True),
        (("forward_only_authorization",), "approved"),
        (
            ("rollback", "after_schema_policy"),
            "compatible_fallback_or_verified_restore_keep_fenced",
        ),
        (("rollback", "session_invoice_policy"), "invalidate_after_restore"),
        (("rollback", "queue_policy"), "quarantine_after_restore"),
    ],
)
def test_forward_only_rejects_restore_modes_and_historical_mutations(plan, path, value):
    target = plan
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value
    with pytest.raises(policy.PlanError):
        policy.validate_plan(plan, now=NOW)


def test_forward_only_receipt_never_claims_restore(plan):
    receipt, artifacts = evidence(plan)
    assert set(artifacts) == {
        "writer_fence",
        "maintenance",
        "migration",
        "application_fallback",
        "security",
    }
    result = policy.validate_evidence(plan, receipt, artifacts, now=NOW)
    assert result["restore_status"] == "untested_not_required_for_forward_only"
    artifacts["data_restore"] = b'{"passed":true}'
    receipt["outputs"]["data_restore"] = hashlib.sha256(artifacts["data_restore"]).hexdigest()
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(plan, receipt, artifacts, now=NOW)

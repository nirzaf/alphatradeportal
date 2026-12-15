"""Fail-closed contract tests for the non-operational release planner."""

from __future__ import annotations

import copy
import hashlib
import json
import subprocess
import sys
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


def schema_068_plan(base):
    profile = policy.plan_profile(2)
    result = copy.deepcopy(base)
    result.update(
        version=2,
        pre_schema=profile["pre_schema"],
        target_schema=profile["target_schema"],
        post_schema_fallback_sha=profile["post_schema_fallback_sha"],
        source_images={
            role: {service: "sha256:" + "4" * 64 for service in services}
            for role, services in profile["image_sets"].items()
        },
    )
    if "rustfs" in profile["writer_services"]:
        result["expected_fenced_inventory"].append(
            {
                "service": "rustfs",
                "project": policy.PROJECT,
                "state": "stopped",
                "instances": 0,
            }
        )
    result["rollback"]["after_schema_policy"] = profile["rollback_policy"]
    return result


def schema_069_plan(base):
    profile = policy.plan_profile(3)
    result = schema_068_plan(base)
    result.update(
        version=3,
        pre_schema=profile["pre_schema"],
        target_schema=profile["target_schema"],
        post_schema_fallback_sha=profile["post_schema_fallback_sha"],
        source_images={
            role: {service: "sha256:" + "5" * 64 for service in services}
            for role, services in profile["image_sets"].items()
        },
    )
    result["rollback"]["after_schema_policy"] = profile["rollback_policy"]
    return result


def schema_077_plan(base):
    profile = policy.plan_profile(5)
    result = copy.deepcopy(base)
    candidate = "6" * 40
    result.update(
        version=5,
        forward_only_authorization="APPROVE AND RELEASE",
        approved_candidate_sha=candidate,
        pre_change_sha=policy.PRE_CHANGE_076_SHA,
        pre_schema=profile["pre_schema"],
        target_schema=profile["target_schema"],
        post_schema_fallback_sha=candidate,
        source_images={
            role: {
                service: "sha256:" + ("6" if role != "pre_change" else "7") * 64
                for service in services
            }
            for role, services in profile["image_sets"].items()
        },
    )
    result["source_images"]["post_schema_fallback"] = copy.deepcopy(
        result["source_images"]["candidate"]
    )
    result["recovery_point"] = {
        **result["recovery_point"],
        "application_release_sha": policy.PRE_CHANGE_076_SHA,
        "migration_head": profile["pre_schema"],
        "evidence_scope": "release_checkpoint",
        "schema_version": 2,
        "metadata_sha256": "4" * 64,
        "media_append_preserving": True,
        "verification_status": "success",
        "verification_mode": "size",
        "verification_manifest_sha256": "5" * 64,
        "media_references_status": "success",
        "media_references_manifest_sha256": "5" * 64,
        "database_completed_at": "2026-10-29T10:59:00Z",
        "media_completed_at": "2026-10-29T10:59:00Z",
    }
    result["rollback"]["pre_schema_fallback_sha"] = policy.PRE_CHANGE_076_SHA
    result["expected_fenced_inventory"].append(
        {"service": "rustfs", "project": policy.PROJECT, "state": "stopped", "instances": 0}
    )
    result["rollback"]["after_schema_policy"] = profile["rollback_policy"]
    return result


def schema_077_post_schema_resume_plan(base):
    result = schema_077_plan(base)
    result["resume_post_schema"] = True
    result["recovery_point"]["migration_head"] = result["target_schema"]
    return result


@pytest.fixture
def local_079_plan(plan):
    result = schema_077_plan(plan)
    profile = policy.plan_profile(6)
    fresh = "2026-10-29T11:55:00Z"
    result.update(
        version=6,
        pre_schema=profile["pre_schema"],
        target_schema=profile["target_schema"],
        forward_only_authorization="LOCAL REHEARSAL ONLY",
        pre_change_sha=profile["pre_change_sha"],
        created_at=fresh,
    )
    result["rollback"]["pre_schema_fallback_sha"] = profile["pre_change_sha"]
    result["recovery_point"].update(
        created_at=fresh,
        database_completed_at=fresh,
        media_completed_at=fresh,
        migration_head=profile["pre_schema"],
        application_release_sha=profile["pre_change_sha"],
        media_manifest_checksum=result["recovery_point"]["verification_manifest_sha256"],
    )
    result["validation_job"]["completed_at"] = fresh
    return result


def test_079_exact_source_plan_is_non_operational_even_with_matched_claims(local_079_plan):
    prepared = policy.prepare_validation(local_079_plan, now=NOW)
    assert prepared["migration_chain"] == [
        "077_facebook_publication_history",
        "078_whatsapp_commerce",
        "079_whatsapp_completion",
    ]
    assert prepared["profile_status"] == "local_rehearsal_only_no_activation_or_resume"
    assert not any(
        prepared[key]
        for key in ("activation_authorized", "fallback_qualified", "live_activation_gates_verified")
    )
    receipt, artifacts = evidence_077(local_079_plan)
    receipt.update(runner=prepared["runner"], plan_sha256=prepared["plan_sha256"])
    with pytest.raises(policy.PlanError, match="not qualified release evidence"):
        policy.validate_evidence(local_079_plan, receipt, artifacts, now=NOW)
    prior_hash = prepared["plan_sha256"]
    local_079_plan["recovery_point"]["database_checksum"] = "7" * 64
    assert policy.prepare_validation(local_079_plan, now=NOW)["plan_sha256"] != prior_hash


@pytest.mark.parametrize(
    ("keys", "value"),
    [
        (("pre_schema",), "078_whatsapp_commerce"),
        (("target_schema",), "078_whatsapp_commerce"),
        (("pre_change_sha",), "3" * 40),
        (("post_schema_fallback_sha",), "2" * 40),
        (("source_images", "post_schema_fallback", "worker"), "sha256:" + "9" * 64),
        (("forward_only_authorization",), "APPROVE AND RELEASE"),
        (("resume_post_schema",), True),
        (("recovery_point", "media_manifest_checksum"), "1" * 64),
        (("recovery_point", "migration_head"), "079_whatsapp_completion"),
        (("recovery_point", "application_release_sha"), "3" * 40),
        (("recovery_point", "archive_available"), False),
        (("recovery_point", "media_completed_at"), "2026-10-29T11:29:59Z"),
        (("recovery_point", "database_completed_at"), "2026-10-29T10:29:59Z"),
        (("validation_job", "recovery_point_id"), "RP-20261029-115500"),
    ],
)
def test_079_preparation_rejects_stale_wrong_or_resumed_boundary(local_079_plan, keys, value):
    target = local_079_plan
    for key in keys[:-1]:
        target = target[key]
    target[keys[-1]] = value
    with pytest.raises(policy.PlanError):
        policy.prepare_validation(local_079_plan, now=NOW)


@pytest.mark.parametrize(
    "chain",
    [
        ["077_facebook_publication_history", "079_whatsapp_completion"],
        ["078_whatsapp_commerce", "079_whatsapp_completion"],
        [
            "077_facebook_publication_history",
            "078_whatsapp_commerce",
            "079_whatsapp_completion",
            "080_other",
        ],
    ],
)
def test_079_migration_graph_must_include_only_reviewed_chain(local_079_plan, chain):
    with pytest.raises(policy.PlanError, match="chain mismatch"):
        policy.validate_migration_image_graph(
            local_079_plan, json.dumps({"head": chain[-1], "chain": chain})
        )


def evidence_077(plan):
    profile = policy.plan_profile(5)
    observations = {
        "migration": {
            "from": profile["pre_schema"],
            "to": profile["target_schema"],
            "registry_version": 4,
        },
        policy.DATA_PRESERVATION_CHECK: {
            "legacy_publication_count": 3,
            "initial_attempt_count": 3,
            "initial_backfill_exact": True,
            "attempt_count_after_reupgrade": 4,
            "retry_attempt_count_after_reupgrade": 1,
            "legacy_ids_sha256": "1" * 64,
            "migrated_legacy_ids_sha256": "1" * 64,
            "legacy_rows_before_sha256": "2" * 64,
            "legacy_rows_after_sha256": "2" * 64,
            "attempts_after_upgrade_sha256": "3" * 64,
            "attempts_after_downgrade_sha256": "3" * 64,
            "attempts_after_reupgrade_sha256": "3" * 64,
            "source_rows_preserved": True,
            "retry_attempt_preserved": True,
            "foreign_keys_valid": True,
            "constraints_valid": True,
            "indexes_valid": True,
            "reupgrade_idempotent": True,
        },
    }
    receipt = {
        "version": 1,
        "runner": profile["runner"],
        "isolation": "disposable_compose",
        "rehearsal_project": "recovery-rehearsal-077-test",
        "completed_at": STAMP,
        "plan_sha256": policy.digest(plan),
        "source_images_sha256": policy.digest(plan["source_images"]),
        "outputs": {},
    }
    artifacts = {}
    for name, observation in observations.items():
        raw = json.dumps(
            {
                "check": name,
                "plan_sha256": receipt["plan_sha256"],
                "source_images_sha256": receipt["source_images_sha256"],
                "exit_code": 0,
                "observations": observation,
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
        artifacts[name] = raw
        receipt["outputs"][name] = hashlib.sha256(raw).hexdigest()
    return receipt, artifacts


def evidence(plan):
    profile = policy.plan_profile(plan["version"])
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
        "migration": {
            "from": profile["pre_schema"],
            "to": profile["target_schema"],
            "registry_version": profile["registry_version"],
        },
        "application_fallback": {
            "release_sha": profile["post_schema_fallback_sha"],
            "schema": profile["target_schema"],
            "registry_version": profile["registry_version"],
            "restricted_request_status": 403,
        },
        "security": {
            "revoked_session_status": 401,
            "revoked_invoice_status": 401,
            "restricted_request_status": 403,
        },
    }
    if plan["version"] >= 3:
        observations["security"]["low_stock_ungranted_status"] = 403
        revisions = [
            "060_sales_reporting_targets",
            "061_internal_capabilities",
            "062_order_activity",
            "063_inventory_ledger",
            "064_inventory_workflows",
            "065_physical_returns",
            "066_customer_pricing",
            "067_catalog_change_plans",
            "068_internal_tasks",
            "069_staff_low_stock_alerts",
        ]
        revision_hashes = {
            revision: hashlib.sha256(revision.encode()).hexdigest() for revision in revisions
        }
        revision_evidence = {
            revision: {
                "before_rows_sha256": revision_hashes[revision],
                "after_rows_sha256": revision_hashes[revision],
                "before_table_manifest_sha256": "c" * 64,
                "after_table_manifest_sha256": "c" * 64,
                "preexisting_table_count": 12,
                "preexisting_row_count": 18,
                "sequences_before_sha256": "d" * 64,
                "preexisting_sequences_after_sha256": "d" * 64,
                "preexisting_sequence_count": 4,
                "sequence_count_after": 4,
                "sequences_nonregressing": True,
                "preexisting_rows_preserved": True,
            }
            for revision in revisions
        }
        observations[policy.DATA_PRESERVATION_CHECK] = {
            "preexisting_rows": {
                "pre_058_sha256": "a" * 64,
                "post_059_sha256": "a" * 64,
                "unchanged_at_059": True,
                "058_table_manifest_sha256": "b" * 64,
                "059_table_manifest_sha256": "b" * 64,
                "058_sequence_manifest_sha256": "c" * 64,
                "059_sequence_manifest_sha256": "c" * 64,
                "058_sequence_count": 4,
                "059_sequence_count": 4,
                "059_sequences_nonregressing": True,
                "observed_later_revisions": revisions,
                "later_revision_sha256": revision_hashes,
                "later_revision_evidence": revision_evidence,
                "legacy_table_count": 12,
                "legacy_row_count": 18,
                "pending_sms": 1,
                "invoice_version": 7,
                "access_version": 9,
                "auth_account_sha256_after_alembic": "f" * 64,
            },
            "credential_account": {
                "seeded_before_alembic_sha256": "f" * 64,
                "after_alembic_sha256": "f" * 64,
                "after_auth_migrate_sha256": "f" * 64,
                "after_fallback_sha256": "f" * 64,
                "preserved": True,
            },
            "low_stock_rows": {
                "config": 1,
                "recipients": 1,
                "inventory_commands": 1,
                "episodes": 1,
                "deliveries": 1,
            },
            "candidate_fallback": {
                "candidate_after_http_sha256": "b" * 64,
                "fallback_before_http_sha256": "b" * 64,
                "unchanged_after_http": True,
            },
        }
    receipt = {
        "version": 1,
        "runner": profile["runner"],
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


def test_schema_068_profile_requires_exact_candidate_fallback_and_registry(plan):
    profile = policy.plan_profile(2)
    schema_068 = schema_068_plan(plan)

    receipt, artifacts = evidence(schema_068)
    result = policy.validate_evidence(schema_068, receipt, artifacts, now=NOW)
    prepared = policy.prepare_validation(schema_068, now=NOW)

    assert result["activation_authorized"] is False
    assert prepared["release_profile"] == "schema-058-to-068"
    assert prepared["target_schema"] == "068_internal_tasks"
    assert prepared["registry_version"] == 3
    assert prepared["post_schema_fallback_sha"] == "bbd7da177e605a4d611f1903f8282c170a082149"
    assert prepared["image_sets"]["candidate"] == list(profile["image_sets"]["candidate"])
    assert prepared["writer_services"] == list(profile["writer_services"])
    assert prepared["incompatible_revisions"] == [
        "059_staff_access_policy",
        "060_sales_reporting_targets",
        "061_internal_capabilities",
        "063_inventory_ledger",
    ]


def test_schema_069_profile_requires_registry_v4_and_an_exact_ancestor_fallback(plan):
    profile = policy.plan_profile(3)
    schema_069 = schema_069_plan(plan)

    receipt, artifacts = evidence(schema_069)
    result = policy.validate_evidence(schema_069, receipt, artifacts, now=NOW)
    prepared = policy.prepare_validation(schema_069, now=NOW)

    assert result["activation_authorized"] is False
    assert prepared["release_profile"] == "schema-058-to-069"
    assert prepared["target_schema"] == "069_staff_low_stock_alerts"
    assert prepared["registry_version"] == 4
    assert prepared["required_checks"] == sorted(policy.checks_for_version(3))
    assert prepared["post_schema_fallback_sha"] == "77ad2fc4c3a4927ef4d3f8219cb8c866bdf61fd0"
    assert prepared["rollback_policy"] == profile["rollback_policy"]
    assert prepared["writer_services"] == list(profile["writer_services"])
    assert prepared["incompatible_revisions"][-1] == "069_staff_low_stock_alerts"
    allowlist = prepared["compatible_source_diff_allowlist"]
    assert len(allowlist) == len(set(allowlist))
    assert "scripts/recovery-forward-probe-058-to-069.py" in allowlist
    assert "scripts/recovery-forward-runtime-058-to-069.py" in allowlist
    assert "scripts/create-release-recovery-point.sh" in allowlist
    assert "scripts/record-recovery-point.py" in allowlist
    assert "backend/tests/test_release_checkpoint.py" in allowlist
    buyer_pagination_runtime = "buyers-frontend/src/components/dashboard/buyer/BuyerOrders.tsx"
    buyer_pagination_test = "buyers-frontend/src/test/BuyerRemediation.test.tsx"
    assert buyer_pagination_runtime in allowlist
    assert buyer_pagination_test in allowlist
    assert "backend/app/platform/auth/permissions.py" not in allowlist
    runtime_prefixes = (
        "auth-service/src/",
        "backend/app/",
        "buyers-frontend/src/",
        "packages/shared/src/",
        "super-admin-frontend/src/",
    )
    assert {
        path
        for path in allowlist
        if path.startswith("buyers-frontend/src/") and "/test/" not in path
    } == {buyer_pagination_runtime}
    approved_buyer_paths = {buyer_pagination_runtime, buyer_pagination_test}
    assert not any(
        path.startswith(runtime_prefixes) and path not in approved_buyer_paths for path in allowlist
    )
    assert not any(
        path.startswith("admin-frontend/src/") and "/test/" not in path for path in allowlist
    )


@pytest.mark.parametrize("version", [1, 2, 3])
def test_migration_probe_binds_the_image_and_complete_profile_chain(plan, version):
    candidate = {1: lambda value: value, 2: schema_068_plan, 3: schema_069_plan}[version](plan)
    profile = policy.plan_profile(version)
    image = candidate["source_images"]["candidate"]["app" if version == 1 else "migrate"]

    command = policy.migration_image_probe_command(candidate, image)
    assert command[:3] == ["docker", "run", "--rm"]
    assert "--pull=never" in command
    assert command[command.index("--network") + 1] == "none"
    assert "--read-only" in command
    assert command[command.index("--entrypoint") + 1 :][:2] == ["python", image]
    assert command[-2:] == ["/code/alembic.ini", profile["pre_schema"]]
    assert profile["migration_chain"][0] == profile["pre_schema"]
    assert profile["migration_chain"][-1] == profile["target_schema"]
    assert policy.prepare_validation(candidate, now=NOW)["migration_chain"] == list(
        profile["migration_chain"]
    )
    policy.validate_migration_image_graph(
        candidate,
        json.dumps({"head": profile["target_schema"], "chain": list(profile["migration_chain"])}),
    )


@pytest.mark.parametrize(
    "change", ["different_image", "app_instead_of_migrate", "unknown_service", "wrong_target"]
)
def test_migration_probe_rejects_unbound_images_or_plan_boundaries(plan, change):
    candidate = schema_069_plan(plan)
    candidate["source_images"]["candidate"]["app"] = "sha256:" + "6" * 64
    image = candidate["source_images"]["candidate"]["migrate"]
    service = "migrate"
    if change == "different_image":
        image = "sha256:" + "7" * 64
    elif change == "app_instead_of_migrate":
        image = candidate["source_images"]["candidate"]["app"]
    elif change == "unknown_service":
        service = "worker"
    else:
        candidate["target_schema"] = "072_promotion_approvals"
    with pytest.raises(policy.PlanError):
        policy.migration_image_probe_command(candidate, image, service=service)


@pytest.mark.parametrize("sources", [None, {}, {"candidate": None}, {"candidate": []}])
def test_migration_probe_rejects_missing_or_invalid_candidate_bindings(plan, sources):
    candidate = schema_069_plan(plan)
    candidate["source_images"] = sources
    with pytest.raises(policy.PlanError, match="missing candidate image bindings"):
        policy.migration_image_probe_command(candidate, "sha256:" + "5" * 64)


@pytest.mark.parametrize(
    "change", ["head", "omitted", "reordered", "extra", "extra_field", "duplicate_key"]
)
def test_migration_graph_rejects_unreviewed_or_malformed_observations(plan, change):
    candidate = schema_069_plan(plan)
    profile = policy.plan_profile(3)
    observed = {"head": profile["target_schema"], "chain": list(profile["migration_chain"])}
    if change == "head":
        observed["head"] = "072_promotion_approvals"
    elif change == "omitted":
        observed["chain"].pop(3)
    elif change == "reordered":
        observed["chain"][3:5] = reversed(observed["chain"][3:5])
    elif change == "extra":
        observed["chain"].insert(3, "unreviewed_revision")
    elif change == "extra_field":
        observed["status"] = "passed"
    output = json.dumps(observed)
    if change == "duplicate_key":
        output = output[:-1] + ', "head": "069_staff_low_stock_alerts"}'
    with pytest.raises(policy.PlanError):
        policy.validate_migration_image_graph(candidate, output)


@pytest.mark.parametrize(
    "config",
    [
        {},
        {"WorkingDir": "/wrong"},
        {"WorkingDir": "/code", "Entrypoint": ["sh"]},
        {"WorkingDir": "/code", "Entrypoint": "sh"},
    ],
)
def test_migration_image_config_rejects_unchecked_execution_context(config):
    with pytest.raises(policy.PlanError):
        policy.validate_migration_image_config(config)


@pytest.mark.parametrize(
    "config",
    [
        {"WorkingDir": "/code"},
        {"WorkingDir": "/code", "Entrypoint": None},
        {"WorkingDir": "/code", "Entrypoint": []},
    ],
)
def test_migration_image_config_accepts_omitted_or_empty_entrypoint(config):
    policy.validate_migration_image_config(config)


@pytest.mark.parametrize("version", [2, 3])
@pytest.mark.parametrize(
    "change",
    [
        "none",
        "later_head",
        "extra_intermediate",
        "branch",
        "merge",
        "missing",
        "duplicate",
        "dependency",
    ],
)
def test_alembic_probe_reads_real_isolated_revision_graph(plan, tmp_path, version, change):
    candidate = {2: schema_068_plan, 3: schema_069_plan}[version](plan)
    chain = list(policy.plan_profile(version)["migration_chain"])
    scripts = tmp_path / "migrations"
    versions = scripts / "versions"
    versions.mkdir(parents=True)
    config = tmp_path / "alembic.ini"
    config.write_text(f"[alembic]\nscript_location = {scripts}\n")

    def revision_file(name, revision, parent, dependency=None):
        (versions / name).write_text(
            f"revision = {revision!r}\ndown_revision = {parent!r}\n"
            f"branch_labels = None\ndepends_on = {dependency!r}\n"
        )

    for index, revision in enumerate(chain):
        if change == "missing" and index == 2:
            continue
        parent = chain[index - 1] if index else None
        if change == "extra_intermediate" and index == len(chain) - 1:
            parent = "extra_intermediate"
        elif change == "merge" and index == len(chain) - 1:
            parent = (chain[-2], "other_branch")
        dependency = chain[1] if change == "dependency" and index == len(chain) - 1 else None
        revision_file(f"{index:03}.py", revision, parent, dependency)
    if change == "later_head":
        revision_file("extra.py", "later_head", chain[-1])
    elif change in {"extra_intermediate", "merge"}:
        branch = "extra_intermediate" if change == "extra_intermediate" else "other_branch"
        revision_file("extra.py", branch, chain[-2])
    elif change == "branch":
        revision_file("extra.py", "other_branch", chain[-2])
    elif change == "duplicate":
        revision_file("extra.py", chain[-1], chain[-2])

    result = subprocess.run(
        [sys.executable, "-B", "-c", policy.MIGRATION_GRAPH_PROBE, str(config), chain[0]],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=False,
        timeout=15,
    )
    if change == "none":
        assert result.returncode == 0, result.stderr
        policy.validate_migration_image_graph(candidate, result.stdout)
    elif change in {"later_head", "extra_intermediate"}:
        assert result.returncode == 0, result.stderr
        with pytest.raises(policy.PlanError, match="head or revision chain mismatch"):
            policy.validate_migration_image_graph(candidate, result.stdout)
    else:
        assert result.returncode != 0


@pytest.mark.parametrize(
    "mutation",
    [
        "missing_revision",
        "malformed_revision_hash",
        "missing_revision_evidence",
        "first_migration_manifest_changed",
        "first_migration_sequence_regressed",
        "migration_row_changed",
        "sequence_regressed",
        "table_manifest_changed",
        "missing_low_stock_episode",
        "credential_account_changed",
        "candidate_fallback_mismatch",
        "boolean_row_count",
    ],
)
def test_schema_069_requires_measured_data_preservation(plan, mutation):
    schema_069 = schema_069_plan(plan)
    receipt, artifacts = evidence(schema_069)
    check = policy.DATA_PRESERVATION_CHECK
    if mutation == "missing_revision":
        del artifacts[check]
    else:
        output = json.loads(artifacts[check])
        observed = output["observations"]
        if mutation == "malformed_revision_hash":
            observed["preexisting_rows"]["later_revision_sha256"]["063_inventory_ledger"] = (
                "not-a-digest"
            )
        elif mutation == "missing_revision_evidence":
            del observed["preexisting_rows"]["later_revision_evidence"]["063_inventory_ledger"]
        elif mutation == "first_migration_manifest_changed":
            observed["preexisting_rows"]["059_table_manifest_sha256"] = "e" * 64
        elif mutation == "first_migration_sequence_regressed":
            observed["preexisting_rows"]["059_sequences_nonregressing"] = False
        elif mutation == "migration_row_changed":
            observed["preexisting_rows"]["later_revision_evidence"]["063_inventory_ledger"][
                "preexisting_rows_preserved"
            ] = False
        elif mutation == "sequence_regressed":
            observed["preexisting_rows"]["later_revision_evidence"]["063_inventory_ledger"][
                "sequences_nonregressing"
            ] = False
        elif mutation == "table_manifest_changed":
            observed["preexisting_rows"]["later_revision_evidence"]["063_inventory_ledger"][
                "after_table_manifest_sha256"
            ] = "e" * 64
        elif mutation == "missing_low_stock_episode":
            observed["low_stock_rows"]["episodes"] = 0
        elif mutation == "credential_account_changed":
            observed["credential_account"]["after_auth_migrate_sha256"] = "e" * 64
        elif mutation == "candidate_fallback_mismatch":
            observed["candidate_fallback"]["fallback_before_http_sha256"] = "c" * 64
        else:
            observed["low_stock_rows"]["episodes"] = True
        artifacts[check] = json.dumps(output).encode()
        receipt["outputs"][check] = hashlib.sha256(artifacts[check]).hexdigest()
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(schema_069, receipt, artifacts, now=NOW)


@pytest.mark.parametrize(
    "path,value",
    [
        (("target_schema",), "068_internal_tasks"),
        (("pre_schema",), "057_index_hygiene"),
        (("post_schema_fallback_sha",), "bbd7da177e605a4d611f1903f8282c170a082149"),
        (("rollback", "after_schema_policy"), "compatible_068_fallback_preserve_data_keep_fenced"),
    ],
)
def test_schema_069_profile_rejects_partial_or_unapproved_transition(plan, path, value):
    schema_069 = schema_069_plan(plan)
    target = schema_069
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value

    with pytest.raises(policy.PlanError):
        policy.validate_plan(schema_069, now=NOW)


@pytest.mark.parametrize(
    "path,value",
    [
        (("target_schema",), "060_sales_reporting_targets"),
        (("pre_schema",), "057_index_hygiene"),
        (("post_schema_fallback_sha",), "88e6e768ba371bc54a492b897cbfa307486d3967"),
        (("rollback", "after_schema_policy"), "compatible_060_fallback_preserve_data_keep_fenced"),
    ],
)
def test_schema_068_profile_rejects_partial_or_unapproved_transition(plan, path, value):
    schema_068 = schema_068_plan(plan)
    target = schema_068
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value

    with pytest.raises(policy.PlanError):
        policy.validate_plan(schema_068, now=NOW)


def test_schema_068_profile_rejects_a_schema_060_rehearsal_observation(plan):
    schema_068 = schema_068_plan(plan)
    receipt, artifacts = evidence(schema_068)
    output = json.loads(artifacts["migration"])
    output["observations"]["to"] = "060_sales_reporting_targets"
    artifacts["migration"] = json.dumps(output).encode()
    receipt["outputs"]["migration"] = hashlib.sha256(artifacts["migration"]).hexdigest()

    with pytest.raises(policy.PlanError, match="migration: observations failed"):
        policy.validate_evidence(schema_068, receipt, artifacts, now=NOW)


def test_schema_077_profile_requires_a_release_checkpoint_and_exact_candidate(plan):
    schema_077 = schema_077_plan(plan)
    prepared = policy.prepare_validation(schema_077, now=NOW)

    assert prepared["release_profile"] == "schema-076-to-077"
    assert prepared["post_schema_fallback_sha"] == schema_077["approved_candidate_sha"]
    assert prepared["rollback_policy"] == "forward_only_candidate_or_keep_fenced_preserve_data"
    assert prepared["required_checks"] == ["data_preservation", "migration"]
    assert "candidate_ready_before_ingress" in prepared["required_live_activation_gates"]

    receipt, artifacts = evidence_077(schema_077)
    result = policy.validate_evidence(schema_077, receipt, artifacts, now=NOW)
    assert result["activation_authorized"] is False
    assert result["evidence_status"] == "validated_isolated_outputs"


def test_schema_077_post_schema_resume_uses_target_checkpoint_and_never_authorizes_activation(plan):
    resume_plan = schema_077_post_schema_resume_plan(plan)

    prepared = policy.prepare_validation(resume_plan, now=NOW)
    receipt, artifacts = evidence_077(resume_plan)
    result = policy.validate_evidence(resume_plan, receipt, artifacts, now=NOW)

    assert prepared["resume_mode"] == "verify_existing_077_without_rerunning_main_migration"
    assert prepared["review_action"] == "RECOVERY_CONTROLLED_RELEASE_077_POST_SCHEMA_RESUME"
    assert (
        prepared["profile_status"]
        == "isolated_077_receipt_and_activation_only_resume_review_required"
    )
    assert result["activation_authorized"] is False
    assert result["evidence_status"] == "validated_isolated_outputs"


@pytest.mark.parametrize("mutation", ["pre_schema_checkpoint", "non_boolean_mode"])
def test_schema_077_post_schema_resume_rejects_ambiguous_or_stale_checkpoint(plan, mutation):
    resume_plan = schema_077_post_schema_resume_plan(plan)
    if mutation == "pre_schema_checkpoint":
        resume_plan["recovery_point"]["migration_head"] = policy.plan_profile(5)["pre_schema"]
    else:
        resume_plan["resume_post_schema"] = 1

    with pytest.raises(policy.PlanError):
        policy.validate_plan(resume_plan, now=NOW)


@pytest.mark.parametrize(
    "path,value",
    [
        (("post_schema_fallback_sha",), "8" * 40),
        (("recovery_point", "evidence_scope"), "routine"),
        (("recovery_point", "migration_head"), "075_meta_facebook_publishing"),
        (("recovery_point", "media_append_preserving"), False),
        (("recovery_point", "verification_status"), "failed"),
        (("recovery_point", "media_references_manifest_sha256"), "9" * 64),
        (("rollback", "after_schema_policy"), "compatible_076_fallback_preserve_data"),
    ],
)
def test_schema_077_profile_rejects_unsafe_checkpoint_or_old_binary(plan, path, value):
    schema_077 = schema_077_plan(plan)
    target = schema_077
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value
    with pytest.raises(policy.PlanError):
        policy.validate_plan(schema_077, now=NOW)


@pytest.mark.parametrize(
    "mutation",
    [
        "migration_wrong_target",
        "legacy_attempt_missing",
        "initial_backfill_not_exact",
        "attempt_audit_changed_on_downgrade",
        "missing_retry_preservation",
        "missing_fk_validation",
    ],
)
def test_schema_077_profile_rejects_incomplete_rehearsal_evidence(plan, mutation):
    schema_077 = schema_077_plan(plan)
    receipt, artifacts = evidence_077(schema_077)
    if mutation == "migration_wrong_target":
        output = json.loads(artifacts["migration"])
        output["observations"]["to"] = "076_coordinated_pwa_updates"
        check = "migration"
    else:
        output = json.loads(artifacts[policy.DATA_PRESERVATION_CHECK])
        facts = output["observations"]
        if mutation == "legacy_attempt_missing":
            facts["initial_attempt_count"] = 2
        elif mutation == "initial_backfill_not_exact":
            facts["initial_backfill_exact"] = False
        elif mutation == "attempt_audit_changed_on_downgrade":
            facts["attempts_after_downgrade_sha256"] = "e" * 64
        elif mutation == "missing_retry_preservation":
            facts["retry_attempt_preserved"] = False
        else:
            facts["foreign_keys_valid"] = False
        check = policy.DATA_PRESERVATION_CHECK
    artifacts[check] = json.dumps(output).encode()
    receipt["outputs"][check] = hashlib.sha256(artifacts[check]).hexdigest()
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(schema_077, receipt, artifacts, now=NOW)


def test_schema_068_plan_pins_every_buildable_candidate_image(plan):
    schema_068 = schema_068_plan(plan)
    del schema_068["source_images"]["candidate"]["worker-media"]

    with pytest.raises(policy.PlanError, match="candidate image set: unexpected/missing fields"):
        policy.validate_plan(schema_068, now=NOW)


def test_schema_068_plan_requires_rustfs_writer_fence(plan):
    schema_068 = schema_068_plan(plan)
    schema_068["expected_fenced_inventory"] = [
        row for row in schema_068["expected_fenced_inventory"] if row["service"] != "rustfs"
    ]

    with pytest.raises(policy.PlanError, match="incomplete writer coverage"):
        policy.validate_plan(schema_068, now=NOW)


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


@pytest.mark.parametrize("version", [1, 2, 3])
def test_existing_profile_cannot_retarget_older_evidence_to_073(plan, version):
    candidate = {1: lambda value: value, 2: schema_068_plan, 3: schema_069_plan}[version](plan)
    receipt, artifacts = evidence(candidate)
    candidate["target_schema"] = "073_order_webhook_outbox"
    with pytest.raises(policy.PlanError, match="schema boundary mismatch"):
        policy.validate_plan(candidate, now=NOW)
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(candidate, receipt, artifacts, now=NOW)


@pytest.fixture
def candidate_079(local_079_plan):
    return {**local_079_plan, "version": 7, "forward_only_authorization": "APPROVE AND RELEASE"}


def observations_079(plan):
    import runpy
    from pathlib import Path

    module = runpy.run_path(
        str(Path(policy.__file__).with_name("recovery-forward-probe-077-to-079.py"))
    )
    rows = {
        name: {
            "count": 2 if name == "whatsapp_outbox" else 1,
            "sha256": hashlib.sha256(name.encode()).hexdigest(),
        }
        for name in module["PRE_TABLES"] + module["WA_TABLES"]
    }
    old = {name: rows[name] for name in module["PRE_TABLES"]}
    target = plan["target_schema"]
    return {
        "migration": {
            "chain": [plan["pre_schema"], "078_whatsapp_commerce", target],
            "single_transaction_head": target,
        },
        "maintenance": {
            phase: [503, 503, 503] for phase in ("before", "outage", "restored_private")
        },
        "resume": {
            "unavailable_auth": 503,
            "active_peers": ["api", "db", "ingress"],
            "schema": target,
            "candidate_sha": plan["approved_candidate_sha"],
        },
        "service_restoration": {
            "ready": 200,
            "anonymous_catalogue": 401,
            "public_content": 200,
            "advancing_workers": ["maintenance", "media", "notification"],
            "schema": target,
        },
        "data_preservation": {
            "original": old,
            "restored": copy.deepcopy(old),
            "at_078": rows,
            "at_079": copy.deepcopy(rows),
            "after_outage": copy.deepcopy(rows),
            "after_restart": copy.deepcopy(rows),
            "media_sha256": "a" * 64,
            "restored_media_sha256": "a" * 64,
        },
    }


def bind_079(plan, observations):
    receipt, _ = evidence_077(plan)
    receipt.update(
        runner="recovery-rehearsal-v7",
        isolation="disposable_docker",
        rehearsal_project="recovery-rehearsal-079-test",
        completed_at="2026-10-29T11:59:00Z",
        outputs={},
    )
    artifacts = {}
    for name, facts in observations.items():
        raw = json.dumps(
            dict(
                check=name,
                plan_sha256=policy.digest(plan),
                source_images_sha256=policy.digest(plan["source_images"]),
                exit_code=0,
                observations=facts,
            )
        ).encode()
        receipt["outputs"][name] = hashlib.sha256(raw).hexdigest()
        artifacts[name] = raw
    return receipt, artifacts


@pytest.mark.parametrize("resume", [False, True])
def test_079_evidence_and_resume_bind_exact_source_and_images(candidate_079, resume):
    if resume:
        candidate_079.update(resume_post_schema=True)
        candidate_079["recovery_point"]["migration_head"] = candidate_079["target_schema"]
    prepared = policy.prepare_validation(candidate_079, now=NOW)
    assert prepared["review_action"] == (
        "RECOVERY_CONTROLLED_RELEASE_079_POST_SCHEMA_RESUME"
        if resume
        else "RECOVERY_CONTROLLED_RELEASE_077_TO_079"
    )
    assert prepared["fallback_qualified"] is False
    assert prepared["live_activation_gates_verified"] is False
    receipt, artifacts = bind_079(candidate_079, observations_079(candidate_079))
    assert (
        policy.validate_evidence(candidate_079, receipt, artifacts, now=NOW)["evidence_status"]
        == "validated_isolated_outputs"
    )
    for role in ("candidate", "post_schema_fallback"):
        candidate_079["source_images"][role]["worker"] = "sha256:" + "2" * 64
    with pytest.raises(policy.PlanError, match="receipt plan/image mismatch"):
        policy.validate_evidence(candidate_079, receipt, artifacts, now=NOW)


@pytest.mark.parametrize(
    "path,value",
    [
        (("maintenance", "outage"), [503, 200, 503]),
        (("migration", "chain"), ["077_facebook_publication_history", "079_whatsapp_completion"]),
        (("migration", "single_transaction_head"), "078_whatsapp_commerce"),
        (("resume", "active_peers"), ["api", "db", "ingress", "worker"]),
        (("resume", "candidate_sha"), policy.PRE_CHANGE_077_SHA),
        (("service_restoration", "advancing_workers"), ["notification"]),
        (("service_restoration", "anonymous_catalogue"), 200),
        (("data_preservation", "restored_media_sha256"), "e" * 64),
        (("data_preservation", "original", "orders", "count"), 2),
        (("data_preservation", "after_restart", "whatsapp_outbox", "count"), 3),
        (("data_preservation", "after_outage", "whatsapp_messages", "sha256"), "b" * 64),
        (("data_preservation", "at_079", "meta_facebook_publication_attempts", "sha256"), "f" * 64),
        (("data_preservation", "at_078", "whatsapp_outbox", "count"), 1),
    ],
)
def test_079_rejects_resigned_unsafe_observations(candidate_079, path, value):
    observations = observations_079(candidate_079)
    item = observations
    for name in path[:-1]:
        item = item[name]
    item[path[-1]] = value
    receipt, artifacts = bind_079(candidate_079, observations)
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(candidate_079, receipt, artifacts, now=NOW)


@pytest.mark.parametrize(
    "field,value",
    [
        ("forward_only_authorization", "LOCAL REHEARSAL ONLY"),
        ("pre_schema", "078_whatsapp_commerce"),
        ("pre_change_sha", "f" * 40),
        ("resume_post_schema", True),
        ("post_schema_fallback_sha", policy.PRE_CHANGE_077_SHA),
    ],
)
def test_079_refuses_unapproved_activation(candidate_079, field, value):
    candidate_079[field] = value
    with pytest.raises(policy.PlanError):
        policy.prepare_validation(candidate_079, now=NOW)


def test_079_expired_media_requires_fresh_checkpoint(candidate_079):
    candidate_079["recovery_point"]["media_completed_at"] = STAMP
    with pytest.raises(policy.PlanError, match="stale 079 checkpoint"):
        policy.prepare_validation(candidate_079, now=NOW)


def test_079_waits_only_for_ingress_startup_and_rejects_unexpected_responses():
    import runpy
    from pathlib import Path

    runner = runpy.run_path(
        str(Path(policy.__file__).with_name("recovery-forward-images-077-to-079.py"))
    )
    ready = runner["maintenance_ready"]
    assert not ready("wget: can't connect to remote host (127.0.0.1): Connection refused")
    hold = "  HTTP/1.1 503 Service Temporarily Unavailable"
    assert ready("Connecting to 127.0.0.1\n" + hold + "\nwget: server returned error: " + hold)
    for response in (
        "",
        "HTTP/1.1 200 OK",
        "HTTP/1.1 302 Found\n" + hold,
        "HTTP/1.1 502 Bad Gateway",
        "wget: timeout",
    ):
        with pytest.raises(runner["RehearsalFailure"], match="unexpected maintenance behavior"):
            ready(response)


@pytest.mark.parametrize("resume", [False, True])
def test_080_requires_exact_nullable_buyer_and_legacy_preservation(candidate_079, resume):
    profile = policy.plan_profile(8)
    plan = candidate_079
    plan.update(
        version=8,
        pre_schema=profile["pre_schema"],
        target_schema=profile["target_schema"],
        pre_change_sha=profile["pre_change_sha"],
    )
    plan["rollback"]["pre_schema_fallback_sha"] = profile["pre_change_sha"]
    plan["recovery_point"].update(
        migration_head=plan["target_schema" if resume else "pre_schema"],
        application_release_sha=profile["pre_change_sha"],
    )
    if resume:
        plan.update(resume_post_schema=True)
    prepared = policy.prepare_validation(plan, now=NOW)
    assert prepared["review_action"] == (
        "RECOVERY_CONTROLLED_RELEASE_080_POST_SCHEMA_RESUME"
        if resume
        else "RECOVERY_CONTROLLED_RELEASE_079_TO_080"
    )
    assert not prepared["activation_authorized"] and not prepared["fallback_qualified"]
    observations = observations_079(plan)
    observations["migration"]["chain"] = list(profile["migration_chain"])
    old = observations["data_preservation"]["at_079"]
    old["legacy_buyer"] = {"count": 1, "sha256": "b" * 64}
    rows = {**old, "staff_guard": True, "incomplete_buyer": {"count": 1, "sha256": "c" * 64}}
    proof = observations["data_preservation"] = {
        "original": old,
        "restored": copy.deepcopy(old),
        "at_080": rows,
        "after_outage": copy.deepcopy(rows),
        "after_restart": copy.deepcopy(rows),
        "media_sha256": "d" * 64,
        "restored_media_sha256": "d" * 64,
    }

    def validate():
        receipt, artifacts = bind_079(plan, observations)
        receipt["runner"] = profile["runner"]
        receipt["rehearsal_project"] = "recovery-rehearsal-080-test"
        return policy.validate_evidence(plan, receipt, artifacts, now=NOW)

    assert validate()["evidence_status"] == "validated_isolated_outputs"
    for key in ("original", "restored", "at_080", "after_outage", "after_restart"):
        original = proof[key]["legacy_buyer"]
        proof[key]["legacy_buyer"] = {"count": 1, "sha256": "e" * 64}
        with pytest.raises(policy.PlanError):
            validate()
        proof[key]["legacy_buyer"] = original
    rows["staff_guard"] = False
    with pytest.raises(policy.PlanError, match="staff protection"):
        validate()

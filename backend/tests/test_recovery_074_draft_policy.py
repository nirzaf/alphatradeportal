"""The 074 profile is candidate-bound planning only, never activation evidence."""

from __future__ import annotations

import copy
import json

import pytest
from scripts import recovery_release_plan as policy

from tests import test_recovery_release_plan as existing


@pytest.fixture
def draft_plan():
    plan = existing.schema_069_plan(existing.plan.__wrapped__())
    profile = policy.plan_profile(4)
    plan.update(
        version=4,
        target_schema=profile["target_schema"],
        post_schema_fallback_sha=profile["post_schema_fallback_sha"],
        resume_from={
            "marker_sha256": "1" * 64,
            "plan_sha256": "2" * 64,
            "candidate_sha": "b" * 40,
            "prepared_sha256": "3" * 64,
            "runtime_state_sha256": "4" * 64,
        },
    )
    plan["rollback"]["after_schema_policy"] = profile["rollback_policy"]
    return plan


def test_draft_pins_distinct_074_source_and_all_required_check_categories(draft_plan):
    profile = policy.plan_profile(4)
    result = policy.prepare_validation(draft_plan, now=existing.NOW)

    assert profile["post_schema_fallback_sha"] == "a52da3484f8b981711f2b26009f67c8c7d42cf32"
    assert draft_plan["approved_candidate_sha"] != profile["post_schema_fallback_sha"]
    assert profile["migration_chain"] == policy.MIGRATION_CHAIN_058_TO_074
    assert profile["migration_chain"][-1] == "074_promotion_attribution"
    assert result["activation_authorized"] is False
    assert result["profile_status"] == "isolated_receipt_and_root_continuation_required"
    assert result["original_marker_verified"] is False
    assert result["fallback_qualified"] is False
    assert result["required_live_activation_gates"] == [
        "same_fence_product_id_count_digest_unchanged"
    ]
    assert result["live_activation_gates_verified"] is False
    assert "same_fence_product_id_count_digest_unchanged" not in result["required_checks"]
    assert result["restore_gate"] == "not_applicable_forward_only_restore_untested"
    assert (
        result["future_restore_policy"]
        == "clear_promotion_consent_attribution_rotate_proofs_and_reconcile_sessions_before_reopening"
    )
    assert result["future_restore_procedure"] == "unqualified"
    assert set(result["required_checks"]) >= {
        "writer_fence",
        "maintenance",
        "migration",
        "application_fallback",
        "security",
        "data_preservation",
        "post_069_preservation",
        "promotion_fallback",
    }
    assert all(
        not path.startswith(("backend/app/", "auth-service/src/", "buyers-frontend/src/"))
        for path in profile["compatible_source_diff_allowlist"]
    )
    assert all(
        not path.startswith("admin-frontend/src/") or "/test/" in path
        for path in profile["compatible_source_diff_allowlist"]
    )
    assert {
        "admin-frontend/src/test/PasswordRecovery.test.tsx",
        "backend/tests/test_migration_safety.py",
        "backend/tests/test_recovery_074_legacy_consent_review.py",
        "backend/tests/test_recovery_control_plane.py",
        "docs/RELIABILITY.md",
        "scripts/alphatrade_recovery_controller.py",
    } <= set(profile["compatible_source_diff_allowlist"])


@pytest.mark.parametrize(
    "damage",
    [
        "same_fallback",
        "wrong_fallback",
        "superseded_074_fallback",
        "same_original_candidate",
        "missing_marker_digest",
        "bad_prepared_digest",
        "bad_runtime_digest",
        "bad_original_plan_digest",
        "extra_original_field",
        "wrong_schema",
        "unbound_image",
    ],
)
def test_draft_rejects_incomplete_identity_or_bindings(draft_plan, damage):
    candidate = copy.deepcopy(draft_plan)
    if damage == "same_fallback":
        candidate["approved_candidate_sha"] = candidate["post_schema_fallback_sha"]
    elif damage == "wrong_fallback":
        candidate["post_schema_fallback_sha"] = policy.plan_profile(3)["post_schema_fallback_sha"]
    elif damage == "superseded_074_fallback":
        candidate["post_schema_fallback_sha"] = "7e2b89f514150c56aa5a42958e7398be0aab06bd"
    elif damage == "same_original_candidate":
        candidate["resume_from"]["candidate_sha"] = candidate["approved_candidate_sha"]
    elif damage == "missing_marker_digest":
        del candidate["resume_from"]["marker_sha256"]
    elif damage == "bad_prepared_digest":
        candidate["resume_from"]["prepared_sha256"] = "bad"
    elif damage == "bad_runtime_digest":
        candidate["resume_from"]["runtime_state_sha256"] = "bad"
    elif damage == "bad_original_plan_digest":
        candidate["resume_from"]["plan_sha256"] = "bad"
    elif damage == "extra_original_field":
        candidate["resume_from"]["unreviewed"] = True
    elif damage == "wrong_schema":
        candidate["target_schema"] = "069_staff_low_stock_alerts"
    else:
        del candidate["source_images"]["candidate"]["migrate"]

    with pytest.raises(policy.PlanError):
        policy.validate_plan(candidate, now=existing.NOW)


def test_draft_cannot_validate_even_fabricated_rehearsal_evidence(draft_plan):
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(draft_plan, {}, {}, now=existing.NOW)


def test_draft_graph_probe_requires_the_exact_bound_074_chain(draft_plan):
    profile = policy.plan_profile(4)
    migration_image = draft_plan["source_images"]["candidate"]["migrate"]
    command = policy.migration_image_probe_command(draft_plan, migration_image)
    assert command[command.index("--network") + 1] == "none"
    assert migration_image in command
    observed = {"head": profile["target_schema"], "chain": list(profile["migration_chain"])}
    policy.validate_migration_image_graph(draft_plan, json.dumps(observed))
    observed["chain"].remove("072_promotion_approvals")
    with pytest.raises(policy.PlanError, match="head or revision chain mismatch"):
        policy.validate_migration_image_graph(draft_plan, json.dumps(observed))


def startup_observations(plan):
    roles = {}
    services = (
        "app",
        "auth-service",
        "nginx",
        "auth-migrate",
        "rustfs-init",
        "worker",
        "worker-media",
        "worker-maintenance",
    )
    groups = {
        "worker": "notification",
        "worker-media": "media",
        "worker-maintenance": "maintenance",
    }
    for role in ("candidate", "post_schema_fallback"):
        sha = (
            plan["approved_candidate_sha"]
            if role == "candidate"
            else plan["post_schema_fallback_sha"]
        )
        requests = [
            {"probe": key, "status": 200, "release": sha} for key in ("auth_ready", "backend_ready")
        ]
        requests += [
            {"probe": host + path, "status": 200, "sha256": "a" * 64}
            for host in ("example.test", "admin.example.test", "superadmin.example.test")
            for path in ("/", "/manifest.webmanifest", "/sw.js")
        ]
        requests += [
            {"probe": path, "status": status}
            for path, status in (
                ("/api/auth/jwks", 200),
                ("/api/v1/health/ready", 200),
                ("/api/v1/admin/orders", 401),
            )
        ]
        roles[role] = {
            "source_sha": sha,
            "images": {name: plan["source_images"][role][name] for name in services},
            "auth_container_started": True,
            "auth_migration_exit_code": 0,
            "storage_init_exit_code": 0,
            "observations": {
                "scope": "startup_readiness_static_assets_and_unauthenticated_edge_only",
                "requests": requests,
            },
            "workers": {
                name: {
                    "group": group,
                    "image": plan["source_images"][role][name],
                    "restart_count": 0,
                    "first_heartbeat": "2026-10-29T11:00:10Z",
                    "second_heartbeat": "2026-10-29T11:00:40Z",
                }
                for name, group in groups.items()
            },
        }
    return roles


def complete_074_evidence(plan):
    import hashlib

    from tests import test_recovery_074_legacy_consent_review as promotion
    from tests import test_recovery_074_preservation_review as preservation

    receipt, artifacts = existing.evidence(plan)
    receipt["completed_at"] = "2026-10-29T11:02:00Z"
    supplements = {
        "post_069_preservation": preservation.measurements(),
        "promotion_fallback": {
            "legacy_072": promotion.legacy_artifact(plan),
            "consent_fallback": promotion.consent_artifact(plan),
        },
        "service_startup": startup_observations(plan),
    }
    for name, value in supplements.items():
        artifacts[name] = json.dumps(
            {
                "check": name,
                "plan_sha256": policy.digest(plan),
                "source_images_sha256": policy.digest(plan["source_images"]),
                "exit_code": 0,
                "observations": value,
            }
        ).encode()
        receipt["outputs"][name] = hashlib.sha256(artifacts[name]).hexdigest()
    return receipt, artifacts


def test_complete_074_isolated_evidence_validates_but_cannot_authorize_activation(draft_plan):
    receipt, artifacts = complete_074_evidence(draft_plan)
    result = policy.validate_evidence(draft_plan, receipt, artifacts, now=existing.NOW)
    assert result["evidence_status"] == "validated_isolated_outputs"
    assert result["activation_authorized"] is False
    assert "live_activation_gates_verified" not in result


@pytest.mark.parametrize(
    "damage",
    [
        "missing_worker",
        "stale_heartbeat",
        "restart",
        "wrong_image",
        "wrong_release",
        "auth_migration_failed",
        "storage_failed",
        "edge_auth",
        "duplicate_portal",
    ],
)
def test_074_service_qualification_rejects_incomplete_or_wrong_observations(draft_plan, damage):
    observed = startup_observations(draft_plan)
    role = observed["candidate"]
    if damage == "missing_worker":
        del role["workers"]["worker-media"]
    elif damage == "stale_heartbeat":
        role["workers"]["worker"]["second_heartbeat"] = role["workers"]["worker"]["first_heartbeat"]
    elif damage == "restart":
        role["workers"]["worker"]["restart_count"] = 1
    elif damage == "wrong_image":
        role["workers"]["worker"]["image"] = "sha256:" + "0" * 64
    elif damage == "wrong_release":
        role["observations"]["requests"][0]["release"] = "0" * 40
    elif damage == "auth_migration_failed":
        role["auth_migration_exit_code"] = 1
    elif damage == "storage_failed":
        role["storage_init_exit_code"] = False
    elif damage == "edge_auth":
        role["observations"]["requests"][-1]["status"] = 200
    else:
        role["observations"]["requests"][2] = role["observations"]["requests"][3]
    with pytest.raises(policy.PlanError):
        policy.inspect_074_service_startup(draft_plan, observed, now=existing.NOW)


@pytest.mark.parametrize(
    "check", ["post_069_preservation", "promotion_fallback", "service_startup"]
)
def test_074_receipt_rejects_each_missing_qualification(draft_plan, check):
    receipt, artifacts = complete_074_evidence(draft_plan)
    del artifacts[check]
    del receipt["outputs"][check]
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(draft_plan, receipt, artifacts, now=existing.NOW)


def test_074_receipt_rejects_worker_observation_after_receipt_completion(draft_plan):
    receipt, artifacts = complete_074_evidence(draft_plan)
    receipt["completed_at"] = "2026-10-29T11:00:20Z"
    with pytest.raises(policy.PlanError):
        policy.validate_evidence(draft_plan, receipt, artifacts, now=existing.NOW)

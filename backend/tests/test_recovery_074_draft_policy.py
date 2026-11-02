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

    assert profile["post_schema_fallback_sha"] == "a44f5e37a3360285de21307476cf0455c9e18fcf"
    assert draft_plan["approved_candidate_sha"] != profile["post_schema_fallback_sha"]
    assert profile["migration_chain"] == policy.MIGRATION_CHAIN_058_TO_074
    assert profile["migration_chain"][-1] == "074_promotion_attribution"
    assert result["activation_authorized"] is False
    assert result["profile_status"] == "review_only_no_074_runner_or_continuation"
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
    with pytest.raises(policy.PlanError, match="rehearsal evidence is not qualified"):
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

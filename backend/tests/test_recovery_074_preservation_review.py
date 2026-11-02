"""Plan-bound synthetic preservation review must remain non-authorizing."""

from __future__ import annotations

import copy
import importlib.util
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest
from scripts import recovery_release_plan as policy

from tests import test_recovery_074_draft_policy as draft
from tests import test_recovery_release_plan as existing

ROOT = Path(__file__).parents[2]
spec = importlib.util.spec_from_file_location(
    "recovery_runtime_074_review", ROOT / "scripts/recovery-forward-runtime-058-to-074.py"
)
assert spec is not None and spec.loader is not None
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


@pytest.fixture
def plan():
    return draft.draft_plan.__wrapped__()


def measurements():
    revisions = list(policy.MIGRATION_CHAIN_058_TO_074[-5:])
    result = {}
    for revision in revisions:
        excluded = ["rehearsal_074_guard"]
        if revision == "072_promotion_approvals":
            excluded = ["campaign_jobs", "rehearsal_074_guard", "system_settings"]
        sequences_before = {"public.product_seq": 7, "public.order_seq": 3, "public.new_seq": None}
        sequences_after = {"public.product_seq": 7, "public.order_seq": 4, "public.new_seq": None}
        result[revision] = {
            "excluded_tables": excluded,
            "preexisting_table_count": 10,
            "compared_table_count": 10 - len(excluded),
            "preexisting_row_count": 15,
            "compared_row_count": 12,
            "preexisting_sequence_count": 3,
            "sequence_count_after": 4,
            "sequences_nonregressing": True,
            "before_rows_sha256": "a" * 64,
            "after_rows_sha256": "a" * 64,
            "before_manifest_sha256": "b" * 64,
            "after_manifest_sha256": "b" * 64,
            "before_sequence_sha256": policy.digest(sequences_before),
            "after_sequence_sha256": policy.digest(sequences_after),
            "sequence_values_before": sequences_before,
            "sequence_values_after": sequences_after,
            "product_count_before": 2,
            "product_count_after": 2,
            "product_ids_before_sha256": "e" * 64,
            "product_ids_after_sha256": "e" * 64,
            "order_refs_count_before": 1,
            "order_refs_count_after": 1,
            "order_refs_before_sha256": "f" * 64,
            "order_refs_after_sha256": "f" * 64,
        }
    return {"revision_order": revisions, "revisions": result}


def envelope(plan, observed=None):
    return {
        "check": "074_unchanged_rows_synthetic_review",
        "plan_sha256": policy.digest(plan),
        "source_images_sha256": policy.digest(plan["source_images"]),
        "observations": measurements() if observed is None else observed,
    }


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def test_plan_bound_preservation_review_never_qualifies_receipt(plan):
    artifact = encoded(envelope(plan))
    result = policy.inspect_074_preservation_measurements(plan, artifact, now=existing.NOW)
    assert result["status"] == "review_only_synthetic_preservation_measurements"
    assert result["activation_authorized"] is False
    assert result["receipt_qualified"] is False
    assert result["provenance"] == "caller_must_authenticate_runner"
    with pytest.raises(policy.PlanError, match="rehearsal evidence is not qualified"):
        policy.validate_evidence(plan, {}, {}, now=existing.NOW)


@pytest.mark.parametrize(
    "damage",
    [
        "plan_hash",
        "image_hash",
        "wrong_check",
        "extra_field",
        "missing_revision",
        "reordered",
        "wrong_exclusions",
        "missing_exclusion",
        "changed_rows",
        "changed_manifest",
        "lost_product",
        "changed_product_id",
        "lost_reference",
        "changed_reference",
        "regressed_sequences",
        "sequence_value_regressed",
        "sequence_value_digest",
        "missing_sequence_value",
        "sequence_count",
        "boolean_count",
        "invalid_digest",
        "missing_table_coverage",
    ],
)
def test_incomplete_or_changed_measurement_is_rejected(plan, damage):
    value = envelope(plan)
    observed = value["observations"]
    revision = "072_promotion_approvals"
    row = observed["revisions"][revision]
    if damage == "plan_hash":
        value["plan_sha256"] = "0" * 64
    elif damage == "image_hash":
        value["source_images_sha256"] = "0" * 64
    elif damage == "wrong_check":
        value["check"] = "post_069_preservation"
    elif damage == "extra_field":
        row["unexpected"] = True
    elif damage == "missing_revision":
        del observed["revisions"][revision]
    elif damage == "reordered":
        observed["revision_order"].reverse()
    elif damage == "wrong_exclusions":
        row["excluded_tables"] = ["rehearsal_074_guard"]
    elif damage == "missing_exclusion":
        row["excluded_tables"].pop()
    elif damage == "changed_rows":
        row["after_rows_sha256"] = "1" * 64
    elif damage == "changed_manifest":
        row["after_manifest_sha256"] = "1" * 64
    elif damage == "lost_product":
        row["product_count_after"] = 1
    elif damage == "changed_product_id":
        row["product_ids_after_sha256"] = "1" * 64
    elif damage == "lost_reference":
        row["order_refs_count_after"] = 0
    elif damage == "changed_reference":
        row["order_refs_after_sha256"] = "1" * 64
    elif damage == "regressed_sequences":
        row["sequences_nonregressing"] = False
    elif damage == "sequence_value_regressed":
        row["sequence_values_after"]["public.order_seq"] = 2
        row["after_sequence_sha256"] = policy.digest(row["sequence_values_after"])
    elif damage == "sequence_value_digest":
        row["sequence_values_after"]["public.order_seq"] = 6
    elif damage == "missing_sequence_value":
        del row["sequence_values_after"]["public.order_seq"]
    elif damage == "sequence_count":
        row["sequence_count_after"] = 2
    elif damage == "boolean_count":
        row["product_count_before"] = True
    elif damage == "invalid_digest":
        row["before_sequence_sha256"] = "invalid"
    else:
        row["compared_table_count"] = 2
    with pytest.raises(policy.PlanError):
        policy.inspect_074_preservation_measurements(plan, encoded(value), now=existing.NOW)


def test_plan_or_image_change_invalidates_prior_artifact(plan):
    artifact = encoded(envelope(plan))
    for change in ("candidate", "image"):
        other = copy.deepcopy(plan)
        if change == "candidate":
            other["approved_candidate_sha"] = "d" * 40
        else:
            other["source_images"]["candidate"]["app"] = "sha256:" + "d" * 64
        with pytest.raises(policy.PlanError, match="binding mismatch"):
            policy.inspect_074_preservation_measurements(other, artifact, now=existing.NOW)


def test_duplicate_json_and_oversized_artifacts_are_rejected(plan):
    with pytest.raises(policy.PlanError, match="malformed preservation artifact"):
        policy.inspect_074_preservation_measurements(
            plan, b'{"check":"a","check":"b"}', now=existing.NOW
        )
    with pytest.raises(policy.PlanError, match="invalid preservation artifact"):
        policy.inspect_074_preservation_measurements(
            plan, b" " * (policy.MAX_BYTES + 1), now=existing.NOW
        )


def test_review_runner_binds_only_its_measured_image_roles(plan):
    now = datetime.now(timezone.utc)
    stamp = now.isoformat()
    plan["created_at"] = stamp
    plan["recovery_point"]["created_at"] = stamp
    plan["validation_job"]["completed_at"] = stamp
    images = {
        "candidate": plan["source_images"]["candidate"]["app"],
        "migration": plan["source_images"]["candidate"]["migrate"],
        "fallback": plan["source_images"]["post_schema_fallback"]["app"],
    }
    assert (
        runner.reviewed_plan(policy, encoded(plan), images, plan["approved_candidate_sha"]) == plan
    )
    for role in images:
        changed = dict(images, **{role: "sha256:" + "e" * 64})
        with pytest.raises(ValueError, match="does not match"):
            runner.reviewed_plan(policy, encoded(plan), changed, plan["approved_candidate_sha"])
    with pytest.raises(ValueError, match="does not match"):
        runner.reviewed_plan(policy, encoded(plan), images, "e" * 40)
    with pytest.raises(ValueError, match="duplicate"):
        runner.reviewed_plan(
            policy, b'{"version":4,"version":4}', images, plan["approved_candidate_sha"]
        )


def test_rehearsal_and_profile_share_the_review_only_fallback():
    assert runner.FALLBACK_SHA == policy.POST_SCHEMA_074_REVIEW_SOURCE
    assert runner.FALLBACK_SHA == "a44f5e37a3360285de21307476cf0455c9e18fcf"


def test_rehearsal_rejects_the_fallback_as_its_candidate_before_image_use(monkeypatch):
    args = ["rehearsal"]
    for option in (
        "baseline-image",
        "auth-migrate-image",
        "nginx-image",
        "candidate-image",
        "migration-image",
        "fallback-image",
    ):
        args.extend(("--" + option, "unused"))
    args.extend(("--candidate-sha", runner.FALLBACK_SHA))
    monkeypatch.setattr(sys, "argv", args)
    monkeypatch.setattr(runner, "local_docker", lambda: None)
    monkeypatch.setattr(
        runner, "command", lambda *_args, **_kwargs: pytest.fail("unexpected image use")
    )
    with pytest.raises(ValueError, match="distinct full candidate source SHA required"):
        runner.main()

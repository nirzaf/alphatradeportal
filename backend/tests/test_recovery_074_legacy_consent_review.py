"""074 synthetic supplemental evidence stays plan-bound and non-authorizing."""

from __future__ import annotations

import asyncio
import copy
import importlib.util
import json
from datetime import datetime, timezone
from pathlib import Path

import pytest
from scripts import recovery_release_plan as policy

from tests import test_recovery_074_draft_policy as draft
from tests import test_recovery_074_preservation_review as preservation_test
from tests import test_recovery_release_plan as existing

ROOT = Path(__file__).parents[2]
spec = importlib.util.spec_from_file_location(
    "review_probe", ROOT / "scripts/recovery-forward-probe-058-to-074.py"
)
assert spec is not None and spec.loader is not None
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


@pytest.fixture
def plan():
    return draft.draft_plan.__wrapped__()


def envelope(plan, check, observations):
    return {
        "check": check,
        "plan_sha256": policy.digest(plan),
        "source_images_sha256": policy.digest(plan["source_images"]),
        "candidate_sha": plan["approved_candidate_sha"],
        "fallback_sha": plan["post_schema_fallback_sha"],
        "candidate_image": plan["source_images"]["candidate"]["app"],
        "fallback_image": plan["source_images"]["post_schema_fallback"]["app"],
        "migration_image": plan["source_images"]["candidate"]["migrate"],
        "observations": observations,
    }


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def legacy_facts():
    settings = [
        {
            "key": "promo_banner_url",
            "value": "https://example.test/synthetic-banner",
            "updated_by": 1,
        },
        {
            "key": "promo_banner_link_url",
            "value": "https://example.test/synthetic-shop",
            "updated_by": 1,
        },
        {"key": "promo_banner_active", "value": True, "updated_by": 1},
        {"key": "campaign_type", "value": "new_products", "updated_by": 1},
        {"key": "other_setting", "value": {"keep": True}, "updated_by": 1},
    ]
    jobs = []
    for status in ("queued", "processing", "completed"):
        jobs.append(
            {
                "id": "synthetic-" + status,
                "status": status,
                "completed_at": None,
                "locked_until": "2026-01-01T00:00:00+00:00",
                "lock_token": "synthetic-lock",
                "last_error": "synthetic-error",
                "created_by": 1,
            }
        )
    before = {"system_settings": settings, "campaign_jobs": jobs}
    after = copy.deepcopy(before)
    next(row for row in after["system_settings"] if row["key"] == "promo_banner_active")[
        "value"
    ] = False
    for job in after["campaign_jobs"]:
        if job["status"] in ("queued", "processing"):
            job.update(
                status="failed",
                completed_at="2026-01-01T00:00:01+00:00",
                locked_until=None,
                lock_token=None,
                last_error="LEGACY_PROMOTION_REQUIRES_REVIEW",
            )
    banner = {row["key"]: row["value"] for row in settings if row["key"] != "other_setting"}
    snapshots = {row["id"]: copy.deepcopy(row) for row in jobs if row["status"] != "completed"}
    bindings = [{"id": row["id"], "promotion_revision_id": None} for row in jobs]
    workflow = [{"id": 1, "enforced": True, "schedule_version": 0}]
    return before, after, banner, snapshots, bindings, workflow


def legacy_artifact(plan):
    facts = legacy_facts()
    observed = probe.legacy_072_measurement(*facts)
    return envelope(plan, "074_legacy_072_synthetic_review", observed)


def counts(first=0, second=0, other=0):
    return {"first": first, "second": second, "other": other}


def state(epoch=None, obs=None, times=None, conversions=None, discards=None, marker=0):
    return {
        "consent_count": 1 if epoch else 0,
        "epoch_sha256": epoch,
        "observations": counts(*(obs or (0, 0, 0))),
        "observed_at_sha256": times or {"first": None, "second": None},
        "conversions": counts(*(conversions or (0, 0, 0))),
        "discards": counts(*(discards or (0, 0, 0))),
        "withdrawal_marker_count": marker,
    }


def consent_artifact(plan):
    ta, tb = "a" * 64, "b" * 64
    a = state("c" * 64, (1, 1, 0), {"first": ta, "second": tb}, (1, 1, 0))
    b0 = state()
    b = state("d" * 64, discards=(1, 0, 0))
    a2 = state("c" * 64, (0, 1, 0), {"first": None, "second": tb}, (0, 1, 0), (1, 0, 0))
    observation = {
        "candidate_a": a,
        "candidate_b": b0,
        "retry_times": [
            {"before_sha256": ta, "after_sha256": ta},
            {"before_sha256": tb, "after_sha256": tb},
        ],
        "cross_a": copy.deepcopy(a),
        "cross_b": b,
        "discard_a": a2,
        "discard_b": copy.deepcopy(b),
        "late_a": copy.deepcopy(a2),
        "late_b": copy.deepcopy(b),
        "withdrawn_a": state(marker=1),
        "withdrawn_b": copy.deepcopy(b),
        "late_post_recorded": False,
    }
    return envelope(plan, "074_consent_fallback_synthetic_review", observation)


def test_review_supplements_validate_without_qualifying_receipt(plan):
    for inspector, artifact in (
        (policy.inspect_074_legacy_072_review, legacy_artifact(plan)),
        (policy.inspect_074_consent_fallback_review, consent_artifact(plan)),
    ):
        result = inspector(plan, encoded(artifact), now=existing.NOW)
        assert result["status"] == "review_only_synthetic_measurements"
        assert result["activation_authorized"] is False
        assert result["receipt_qualified"] is False
        assert result["provenance"] == "caller_must_authenticate_runner"
    with pytest.raises(policy.PlanError, match="rehearsal evidence is not qualified"):
        policy.validate_evidence(plan, {}, {}, now=existing.NOW)


@pytest.mark.parametrize(
    "damage",
    [
        "active",
        "banner_snapshot",
        "settings",
        "missing_snapshot",
        "extra_snapshot",
        "unrelated_job",
        "terminal_job",
        "queued_status",
        "revision_binding",
        "lock",
        "naive_time",
        "workflow_type",
    ],
)
def test_072_measured_changes_reject_corruption(plan, damage):
    before, after, banner, snapshots, bindings, workflow = legacy_facts()
    if damage == "active":
        after["system_settings"][2]["value"] = True
    elif damage == "banner_snapshot":
        banner["promo_banner_url"] = "https://invalid.test/changed"
    elif damage == "settings":
        after["system_settings"][-1]["value"] = {"keep": False}
    elif damage == "missing_snapshot":
        del snapshots["synthetic-queued"]
    elif damage == "extra_snapshot":
        snapshots["synthetic-completed"] = before["campaign_jobs"][2]
    elif damage == "unrelated_job":
        after["campaign_jobs"][0]["created_by"] = 2
    elif damage == "terminal_job":
        after["campaign_jobs"][2]["last_error"] = "changed"
    elif damage == "queued_status":
        after["campaign_jobs"][0]["status"] = "queued"
    elif damage == "revision_binding":
        bindings[0]["promotion_revision_id"] = "synthetic-revision"
    elif damage == "lock":
        after["campaign_jobs"][1]["lock_token"] = "unexpected"
    elif damage == "naive_time":
        after["campaign_jobs"][0]["completed_at"] = "2026-01-01T00:00:01"
    else:
        workflow[0]["id"] = True
    artifact = envelope(
        plan,
        "074_legacy_072_synthetic_review",
        probe.legacy_072_measurement(before, after, banner, snapshots, bindings, workflow),
    )
    with pytest.raises(policy.PlanError):
        policy.inspect_074_legacy_072_review(plan, encoded(artifact), now=existing.NOW)


@pytest.mark.parametrize(
    "damage",
    [
        "candidate_sha",
        "fallback_sha",
        "candidate_image",
        "fallback_image",
        "migration_image",
        "plan_sha256",
        "source_images_sha256",
        "extra",
    ],
)
def test_review_artifacts_reject_wrong_plan_source_or_image(plan, damage):
    for inspector, artifact in (
        (policy.inspect_074_legacy_072_review, legacy_artifact(plan)),
        (policy.inspect_074_consent_fallback_review, consent_artifact(plan)),
    ):
        if damage == "extra":
            artifact["unexpected"] = True
        elif damage.endswith("image"):
            artifact[damage] = "sha256:" + "0" * 64
        else:
            artifact[damage] = "0" * (40 if damage.endswith("sha") else 64)
        with pytest.raises(policy.PlanError):
            inspector(plan, encoded(artifact), now=existing.NOW)


@pytest.mark.parametrize(
    "inspector",
    [policy.inspect_074_legacy_072_review, policy.inspect_074_consent_fallback_review],
)
def test_review_artifacts_reject_duplicate_and_oversize_json(plan, inspector):
    with pytest.raises(policy.PlanError, match="malformed review artifact"):
        inspector(plan, b'{"check":"x","check":"y"}', now=existing.NOW)
    with pytest.raises(policy.PlanError, match="invalid review artifact"):
        inspector(plan, b" " * (policy.MAX_BYTES + 1), now=existing.NOW)


@pytest.mark.parametrize(
    "damage",
    [
        "cross_subject",
        "candidate_epoch",
        "discard_consent",
        "discard_other_observation",
        "discard_other_conversion",
        "discard_tombstone",
        "late_post",
        "late_state",
        "withdraw_marker",
        "withdraw_other",
        "retry",
        "bool_count",
        "extra_state",
    ],
)
def test_consent_fallback_rejects_changed_measured_state(plan, damage):
    artifact = consent_artifact(plan)
    obs = artifact["observations"]
    if damage == "cross_subject":
        obs["cross_a"]["observations"]["first"] = 0
    elif damage == "candidate_epoch":
        obs["candidate_a"]["epoch_sha256"] = None
    elif damage == "discard_consent":
        obs["discard_a"]["consent_count"] = 0
    elif damage == "discard_other_observation":
        obs["discard_a"]["observations"]["second"] = 0
    elif damage == "discard_other_conversion":
        obs["discard_a"]["conversions"]["second"] = 0
    elif damage == "discard_tombstone":
        obs["discard_a"]["discards"]["first"] = 0
    elif damage == "late_post":
        obs["late_post_recorded"] = 0
    elif damage == "late_state":
        obs["late_a"]["observations"]["first"] = 1
    elif damage == "withdraw_marker":
        obs["withdrawn_a"]["withdrawal_marker_count"] = 0
    elif damage == "withdraw_other":
        obs["withdrawn_b"]["consent_count"] = 0
    elif damage == "retry":
        obs["retry_times"][0]["after_sha256"] = "f" * 64
    elif damage == "bool_count":
        obs["candidate_a"]["conversions"]["first"] = True
    else:
        obs["cross_a"]["unexpected"] = 1
    with pytest.raises(policy.PlanError):
        policy.inspect_074_consent_fallback_review(plan, encoded(artifact), now=existing.NOW)


def test_artifacts_exclude_raw_synthetic_source_data(plan):
    raw = encoded(legacy_artifact(plan))
    assert b"https://example.test/synthetic-banner" not in raw
    assert b"synthetic-lock" not in raw
    assert b"synthetic-error" not in raw


def test_subject_measurement_emits_counts_and_hashes_without_identifiers():
    subject, epoch, first, second = (
        "private-subject",
        "private-epoch",
        "private-first",
        "private-second",
    )
    when = datetime(2026, 1, 1, tzinfo=timezone.utc)

    class Result:
        def __init__(self, values):
            self.values = values

        def mappings(self):
            return self

        def scalars(self):
            return self

        def all(self):
            return self.values

    class Session:
        async def scalar(self, statement, params):
            assert params == {"subject": subject}
            return epoch if "consent_epoch" in str(statement) else 0

        async def execute(self, statement, params):
            assert params == {"subject": subject}
            query = str(statement)
            if "promotion_attribution_observations" in query:
                return Result(
                    [
                        {"id": first, "observed_at": when},
                        {"id": second, "observed_at": when},
                    ]
                )
            if "promotion_attribution_conversions" in query:
                return Result([first, second])
            if "promotion_attribution_discards" in query:
                return Result([])
            raise AssertionError("unexpected query")

    observed = asyncio.run(probe.subject_measurement(Session(), subject, first, second))
    assert observed["consent_count"] == 1
    assert observed["observations"] == counts(1, 1, 0)
    assert observed["conversions"] == counts(1, 1, 0)
    assert observed["observed_at_sha256"]["first"] == probe.evidence_sha(when.isoformat())
    raw = encoded(observed)
    for secret in (subject, epoch, first, second):
        assert secret.encode() not in raw


def test_runner_returns_measurements_without_candidate_capabilities(plan, monkeypatch):
    runner = preservation_test.runner
    images = {
        "migration": "synthetic-migration",
        "candidate": "synthetic-candidate",
        "fallback": "synthetic-fallback",
    }
    capabilities = {
        "epoch": "private-epoch",
        "revision": "private-revision",
        "capabilities": [{"id": "private-id", "token": "private-intent"}],
    }
    legacy = legacy_artifact(plan)["observations"]
    consent = consent_artifact(plan)["observations"]
    upgrades = {
        "revisions": {key: {} for key in probe.REVISIONS},
        "preservation": {"synthetic": True},
        "legacy_072": legacy,
        "revision": "private-revision",
    }
    flags = {
        "selective_discard": True,
        "cross_subject_discard": True,
        "discard_replay_denied": True,
        "manipulated_age_denied": True,
        "revoked_session_denied": True,
        "withdrawal": True,
        "measurements": consent,
    }

    def fake_command(*args, **_kwargs):
        if args[1] == "ps":
            return b"id\n"
        if args[1] == "exec":
            if "-At" in args:
                return encoded({"revision": "074_promotion_attribution", "clients": 0})
            return b""
        script, mode = args[-2:]
        if script.endswith("probe074.py"):
            data = {"upgrade": upgrades, "candidate": capabilities, "fallback": flags}[mode]
            return b"REHEARSAL_074=" + encoded(data)
        release = next(
            value.removeprefix("RELEASE_SHA=") for value in args if value.startswith("RELEASE_SHA=")
        )
        smoke = {
            "schema": "074_promotion_attribution",
            "registry_version": 4,
            "release_sha": release,
            "before_http_sha256": "a" * 64,
            "after_http_sha256": "a" * 64,
            "requests": [
                {"scenario": name, "status": status}
                for name, status in (
                    ("authenticated_control", 200),
                    ("restricted", 403),
                    ("low_stock_settings_ungranted", 403),
                    ("revoked_session", 401),
                    ("superseded_invoice", 401),
                )
            ],
        }
        return b"REHEARSAL_RESULT=" + encoded(smoke)

    monkeypatch.setattr(
        runner,
        "validate_owned_database",
        lambda *_args: ("id", "network", "private-password"),
    )
    monkeypatch.setattr(runner, "remove_owned_phase", lambda *_args: None)
    monkeypatch.setattr(runner, "command", fake_command)
    measured = runner.extend_074(
        "synthetic-project",
        "synthetic-pg",
        Path("/tmp/synthetic-support"),
        images,
        plan["approved_candidate_sha"],
    )
    assert measured["legacy_072_measurements"] == legacy
    assert measured["consent_fallback_measurements"] == consent
    output = encoded(measured)
    for private in (
        b"private-password",
        b"private-epoch",
        b"private-revision",
        b"private-id",
        b"private-intent",
    ):
        assert private not in output


def test_runner_binds_both_measurement_artifacts_to_review_plan(plan):
    runner = preservation_test.runner

    class Inspector:
        digest = staticmethod(policy.digest)

        @staticmethod
        def inspect_074_legacy_072_review(plan, artifact):
            return policy.inspect_074_legacy_072_review(plan, artifact, now=existing.NOW)

        @staticmethod
        def inspect_074_consent_fallback_review(plan, artifact):
            return policy.inspect_074_consent_fallback_review(plan, artifact, now=existing.NOW)

    images = {
        "candidate": plan["source_images"]["candidate"]["app"],
        "migration": plan["source_images"]["candidate"]["migrate"],
        "fallback": plan["source_images"]["post_schema_fallback"]["app"],
    }
    measured = {
        "legacy_072_measurements": legacy_artifact(plan)["observations"],
        "consent_fallback_measurements": consent_artifact(plan)["observations"],
    }
    result = runner.supplemental_reviews(
        Inspector, plan, measured, images, plan["approved_candidate_sha"]
    )
    assert set(result) == {"legacy_072", "consent_fallback"}
    assert all(item["inspection"]["receipt_qualified"] is False for item in result.values())
    images["fallback"] = "sha256:" + "0" * 64
    with pytest.raises(policy.PlanError, match="binding mismatch"):
        runner.supplemental_reviews(
            Inspector, plan, measured, images, plan["approved_candidate_sha"]
        )

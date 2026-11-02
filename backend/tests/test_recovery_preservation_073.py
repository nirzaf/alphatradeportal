"""Independent 073 preparation checks; these never authorize a recovery profile."""

from __future__ import annotations

import copy
import io
import shutil
import subprocess
import tarfile
from pathlib import Path

import pytest
from scripts import check_migration_safety
from scripts import recovery_preservation_070_to_073 as preservation
from scripts import recovery_release_plan as policy

ROOT = Path(__file__).parents[2]
FALLBACK_SHA = (ROOT / "backend/tests/recovery_073_fallback.sha").read_text().strip()


@pytest.fixture
def legacy_rows():
    return {
        "internal_tasks": [{"id": 1, "title": "existing task"}],
        "buyer_notification_preferences": [{"buyer_id": 2, "promotional_email": False}],
        "order_status_history": [{"id": 11, "order_id": 21, "to_status": "approved"}],
        "system_settings": [
            {"key": "promo_banner_url", "value": "https://example.test/banner", "updated_by": 1},
            {"key": "promo_banner_link_url", "value": "https://example.test/shop", "updated_by": 1},
            {"key": "promo_banner_active", "value": True, "updated_by": 1},
            {"key": "campaign_type", "value": "new_products", "updated_by": 1},
            {"key": "other_setting", "value": {"keep": True}, "updated_by": 1},
        ],
        "campaign_jobs": [
            {
                "id": state,
                "status": state,
                "completed_at": None,
                "locked_until": "old-lock",
                "lock_token": "token",
                "last_error": "old-error",
                "content": state,
            }
            for state in ("queued", "processing", "completed")
        ],
        "security_state": [{"id": 3, "access_version": 9}],
    }


@pytest.fixture
def transition_072(legacy_rows):
    before = copy.deepcopy(legacy_rows)
    after = copy.deepcopy(before)
    banner = {
        row["key"]: row["value"]
        for row in before["system_settings"]
        if row["key"] in preservation.LEGACY_BANNER_KEYS
    }
    snapshots = {
        row["id"]: copy.deepcopy(row)
        for row in before["campaign_jobs"]
        if row["status"] in {"queued", "processing"}
    }
    for row in after["system_settings"]:
        if row["key"] == "promo_banner_active":
            row["value"] = False
    for row in after["campaign_jobs"]:
        if row["status"] in {"queued", "processing"}:
            row.update(
                status="failed",
                completed_at="2026-11-02T10:00:00+00:00",
                locked_until=None,
                lock_token=None,
                last_error="LEGACY_PROMOTION_REQUIRES_REVIEW",
            )
    return {
        "before": before,
        "after": after,
        "sequences_before": {"public.old": 2},
        "sequences_after": {"public.old": 3, "public.new": 1},
        "banner_snapshot": banner,
        "campaign_snapshots": snapshots,
        "job_revisions": [
            {"id": row["id"], "promotion_revision_id": None} for row in before["campaign_jobs"]
        ],
        "workflow": [{"id": 1, "enforced": True, "schedule_version": 0}],
    }


def test_070_071_defaults_and_073_no_backfill_require_existing_rows(legacy_rows):
    sequences = {"public.old": 2}
    preservation.validate_070(
        legacy_rows,
        copy.deepcopy(legacy_rows),
        sequences,
        sequences,
        [{"id": 1, "reminder_enabled": False}],
        [],
        [],
    )
    preservation.validate_071(
        legacy_rows,
        copy.deepcopy(legacy_rows),
        sequences,
        sequences,
        [
            {
                "buyer_id": 2,
                "order_update_in_app": True,
                "order_update_email": True,
                "order_update_sms": True,
            }
        ],
    )
    preservation.validate_073(legacy_rows, copy.deepcopy(legacy_rows), sequences, sequences, [])


@pytest.mark.parametrize(
    "failure",
    [
        "task_enabled",
        "task_missing",
        "comment",
        "receipt",
        "preference_changed",
        "preference_missing",
        "history_missing",
        "backfill",
        "old_row_changed",
        "sequence_regressed",
        "sequence_missing",
    ],
)
def test_additive_migration_checks_fail_closed(legacy_rows, failure):
    before = copy.deepcopy(legacy_rows)
    after = copy.deepcopy(before)
    sequences_before = {"public.old": 2}
    sequences_after = {"public.old": 2}
    tasks = [{"id": 1, "reminder_enabled": False}]
    preferences = [
        {
            "buyer_id": 2,
            "order_update_in_app": True,
            "order_update_email": True,
            "order_update_sms": True,
        }
    ]
    comments, receipts, outbox = [], [], []
    if failure == "task_enabled":
        tasks[0]["reminder_enabled"] = True
    elif failure == "task_missing":
        tasks.clear()
    elif failure == "comment":
        comments.append({"id": 1})
    elif failure == "receipt":
        receipts.append({"id": 1})
    elif failure == "preference_changed":
        preferences[0]["order_update_sms"] = False
    elif failure == "preference_missing":
        preferences.clear()
    elif failure == "history_missing":
        before["order_status_history"].clear()
        after["order_status_history"].clear()
    elif failure == "backfill":
        outbox.append({"event_id": "unexpected"})
    elif failure == "old_row_changed":
        after["security_state"][0]["access_version"] = 1
    elif failure == "sequence_regressed":
        sequences_after["public.old"] = 1
    elif failure == "sequence_missing":
        sequences_after.clear()
    with pytest.raises(preservation.PreservationError):
        if failure in {"task_enabled", "task_missing", "comment", "receipt"}:
            preservation.validate_070(
                before, after, sequences_before, sequences_after, tasks, comments, receipts
            )
        elif failure in {"preference_changed", "preference_missing"}:
            preservation.validate_071(before, after, sequences_before, sequences_after, preferences)
        else:
            preservation.validate_073(before, after, sequences_before, sequences_after, outbox)


def test_072_exact_legacy_snapshot_and_disposition(transition_072):
    preservation.validate_072(**transition_072)


@pytest.mark.parametrize(
    "failure",
    [
        "banner_snapshot",
        "banner_value_missing",
        "banner_not_disabled",
        "setting_metadata",
        "queued_snapshot",
        "processing_snapshot",
        "extra_snapshot",
        "job_content",
        "job_completion",
        "job_completion_invalid",
        "job_completion_no_timezone",
        "job_lock",
        "terminal_job",
        "job_approval",
        "workflow",
        "other_table",
        "missing_status",
        "sequence",
    ],
)
def test_072_rejects_any_unapproved_loss_or_missing_enforcement(transition_072, failure):
    measurement = copy.deepcopy(transition_072)
    if failure == "banner_snapshot":
        measurement["banner_snapshot"]["promo_banner_url"] = "changed"
    elif failure == "banner_value_missing":
        del measurement["before"]["system_settings"][0]["value"]
        del measurement["after"]["system_settings"][0]["value"]
    elif failure == "banner_not_disabled":
        measurement["after"]["system_settings"][2]["value"] = True
    elif failure == "setting_metadata":
        measurement["after"]["system_settings"][0]["updated_by"] = 9
    elif failure in {"queued_snapshot", "processing_snapshot"}:
        measurement["campaign_snapshots"].pop(failure.removesuffix("_snapshot"))
    elif failure == "extra_snapshot":
        measurement["campaign_snapshots"]["completed"] = measurement["before"]["campaign_jobs"][2]
    elif failure == "job_content":
        measurement["after"]["campaign_jobs"][0]["content"] = "changed"
    elif failure == "job_completion":
        measurement["after"]["campaign_jobs"][0]["completed_at"] = None
    elif failure == "job_completion_invalid":
        measurement["after"]["campaign_jobs"][0]["completed_at"] = "not-a-timestamp"
    elif failure == "job_completion_no_timezone":
        measurement["after"]["campaign_jobs"][0]["completed_at"] = "2026-11-02T10:00:00"
    elif failure == "job_lock":
        measurement["after"]["campaign_jobs"][1]["lock_token"] = "still-locked"
    elif failure == "terminal_job":
        measurement["after"]["campaign_jobs"][2]["last_error"] = "changed"
    elif failure == "job_approval":
        measurement["job_revisions"][0]["promotion_revision_id"] = "unexpected"
    elif failure == "workflow":
        measurement["workflow"][0]["enforced"] = False
    elif failure == "other_table":
        measurement["after"]["security_state"][0]["access_version"] = 1
    elif failure == "missing_status":
        measurement["before"]["campaign_jobs"][1]["status"] = "failed"
    else:
        measurement["sequences_after"]["public.old"] = 1
    with pytest.raises(preservation.PreservationError):
        preservation.validate_072(**measurement)


@pytest.fixture
def disabled_transition():
    events = [
        {"event_id": str(i), "history_id": i, "delivery_status": state, "attempt_count": i}
        for i, state in enumerate(("pending", "processing", "sent", "failed"), 1)
    ]
    history = [{"id": i, "order_id": 100 + i, "to_status": "approved"} for i in range(1, 5)]
    return {
        "role": "candidate",
        "enabled": False,
        "before_outbox": events,
        "after_outbox": copy.deepcopy(events),
        "before_history": history,
        "after_history": copy.deepcopy(history)
        + [{"id": 5, "order_id": 105, "to_status": "processing"}],
    }


@pytest.mark.parametrize("role", ["candidate", "fallback"])
def test_disabled_webhook_preserves_existing_events_across_a_real_transition_shape(
    disabled_transition, role
):
    disabled_transition["role"] = role
    preservation.validate_disabled_outbox_transition(**disabled_transition)


@pytest.mark.parametrize(
    "failure",
    [
        "enabled",
        "unknown",
        "missing_state",
        "changed_event",
        "new_event",
        "no_transition",
        "history_changed",
        "history_deleted",
        "missing_history",
        "unknown_role",
    ],
)
def test_disabled_webhook_requires_complete_unchanged_event_and_history_measurements(
    disabled_transition, failure
):
    measurement = copy.deepcopy(disabled_transition)
    if failure == "enabled":
        measurement["enabled"] = True
    elif failure == "unknown":
        measurement["enabled"] = None
    elif failure == "missing_state":
        measurement["before_outbox"].pop()
        measurement["after_outbox"].pop()
    elif failure == "changed_event":
        measurement["after_outbox"][0]["attempt_count"] += 1
    elif failure == "new_event":
        measurement["after_outbox"].append({"event_id": "new"})
    elif failure == "no_transition":
        measurement["after_history"].pop()
    elif failure == "history_changed":
        measurement["after_history"][0]["to_status"] = "rejected"
    elif failure == "history_deleted":
        measurement["after_history"].pop(0)
    elif failure == "missing_history":
        measurement["before_outbox"][0]["history_id"] = 999
        measurement["after_outbox"][0]["history_id"] = 999
    else:
        measurement["role"] = "unreviewed"
    with pytest.raises(preservation.PreservationError):
        preservation.validate_disabled_outbox_transition(**measurement)


@pytest.fixture
def fallback_tree(tmp_path):
    archive = subprocess.run(
        ["git", "--no-optional-locks", "archive", FALLBACK_SHA, "backend/app/migrations"],
        cwd=ROOT,
        check=True,
        capture_output=True,
    ).stdout
    with tarfile.open(fileobj=io.BytesIO(archive)) as source:
        source.extractall(tmp_path, filter="data")
    return tmp_path


@pytest.fixture
def candidate_073_tree(tmp_path, fallback_tree):
    candidate = tmp_path / "candidate"
    destination = candidate / "backend/app/migrations"
    shutil.copytree(fallback_tree / "backend/app/migrations", destination)
    shutil.copyfile(
        ROOT / "backend/app/migrations/versions/073_order_webhook_outbox.py",
        destination / "versions/073_order_webhook_outbox.py",
    )
    return candidate


def test_actual_073_source_metadata_allows_retained_072_fallback_schema(
    fallback_tree, candidate_073_tree
):
    decision = preservation.validate_retained_073(candidate_073_tree, fallback_tree)
    assert decision["decision"] == "retain"
    assert decision["retainedMigrations"] == ["073_order_webhook_outbox.py"]


def test_retained_schema_rejects_changed_fallback_migration(fallback_tree, candidate_073_tree):
    migration = fallback_tree / "backend/app/migrations/versions/072_promotion_approvals.py"
    migration.write_bytes(migration.read_bytes() + b"\n# unexpected source change\n")
    with pytest.raises(preservation.PreservationError):
        preservation.validate_retained_073(candidate_073_tree, fallback_tree)


def test_retained_schema_rejects_incompatible_073_declaration(fallback_tree, candidate_073_tree):
    migration = candidate_073_tree / "backend/app/migrations/versions/073_order_webhook_outbox.py"
    content = migration.read_text()
    assert '"previous_release_compatible": True' in content
    migration.write_text(
        content.replace(
            '"previous_release_compatible": True', '"previous_release_compatible": False'
        )
    )
    with pytest.raises(preservation.PreservationError):
        preservation.validate_retained_073(candidate_073_tree, fallback_tree)


def test_retained_schema_rejects_a_later_candidate_head(fallback_tree, candidate_073_tree):
    destination = candidate_073_tree / "backend/app/migrations"
    (destination / "versions/074_recovery_test.py").write_text(
        "from alembic import op\n"
        "revision = '074_recovery_test'\n"
        "down_revision = '073_order_webhook_outbox'\n"
        "branch_labels = None\n"
        "depends_on = None\n"
        "migration_safety = {'revision':'074_recovery_test','classification':'expand',"
        "'previous_release_compatible':True,'destructive_operations':[],"
        "'downgrade_strategy':'reversible','requires_recovery_point':False,"
        "'recovery_strategy':'automatic'}\n"
        "def upgrade(): op.execute('SELECT 1')\n"
        "def downgrade(): op.execute('SELECT 1')\n"
    )
    later_tree = check_migration_safety.check_tree(candidate_073_tree)
    assert later_tree.ok, later_tree.as_dict()
    assert later_tree.head == "074_recovery_test"
    with pytest.raises(preservation.PreservationError, match="not exactly 073"):
        preservation.validate_retained_073(candidate_073_tree, fallback_tree)


@pytest.mark.parametrize("version", [0, 73, "3", None])
def test_no_new_or_older_evidence_can_enable_a_073_profile(version):
    with pytest.raises(policy.PlanError, match="unsupported plan version"):
        policy.plan_profile(version)


def test_074_review_profile_does_not_create_a_073_profile():
    assert policy.plan_profile(4)["target_schema"] == "074_promotion_attribution"
    assert all(
        profile["target_schema"] != preservation.TARGET for profile in policy.PLAN_PROFILES.values()
    )

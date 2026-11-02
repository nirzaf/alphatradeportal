"""Independent 070--073 rehearsal checks; not an operator profile or receipt.

These checks consume measurements from a disposable database.  They do not
authenticate the measuring process, bind images, or authorize activation.
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any, cast

from .check_migration_safety import check_database_revision, check_tree

TARGET = "073_order_webhook_outbox"
FALLBACK_HEAD = "072_promotion_approvals"
LEGACY_BANNER_KEYS = frozenset(
    {
        "promo_banner_url",
        "promo_banner_link_url",
        "promo_banner_active",
        "campaign_type",
    }
)


class PreservationError(ValueError):
    """A required rehearsal observation is missing or inconsistent."""


def require(condition: bool, message: str) -> None:
    if not condition:
        raise PreservationError(message)


def _rows(value: Any, label: str) -> list[dict[str, Any]]:
    require(type(value) is list, f"{label}: expected rows")
    require(all(type(row) is dict for row in value), f"{label}: malformed row")
    return value


def _indexed(rows: Any, key: str, label: str) -> dict[Any, dict[str, Any]]:
    result: dict[Any, dict[str, Any]] = {}
    for row in _rows(rows, label):
        value = row.get(key)
        require(
            type(value) in (str, int) and value not in result, f"{label}: invalid {key}"
        )
        result[value] = row
    return result


def _same_rows(before: Any, after: Any, label: str) -> None:
    def canonical(rows: Any) -> list[str]:
        try:
            return sorted(
                json.dumps(row, sort_keys=True, allow_nan=False)
                for row in _rows(rows, label)
            )
        except (TypeError, ValueError) as exc:
            raise PreservationError(f"{label}: rows are not JSON values") from exc

    require(canonical(before) == canonical(after), f"{label}: existing rows changed")


def _tables(before: Any, after: Any) -> None:
    require(
        type(before) is dict and bool(before),
        "missing pre-migration table measurements",
    )
    require(
        type(after) is dict and set(before) == set(after),
        "pre-existing table coverage changed",
    )


def _sequences(before: Any, after: Any) -> None:
    require(type(before) is dict and bool(before), "missing sequence measurements")
    require(
        type(after) is dict and set(before) <= set(after),
        "an existing sequence disappeared",
    )
    for name, old in before.items():
        current = after[name]
        require(old is None or type(old) is int, "invalid sequence measurement")
        require(current is None or type(current) is int, "invalid sequence measurement")
        if old is not None:
            require(current is not None, "existing sequence regressed")
            require(cast(int, current) >= cast(int, old), "existing sequence regressed")


def _additive(
    before: Any, after: Any, sequences_before: Any, sequences_after: Any
) -> None:
    _tables(before, after)
    _sequences(sequences_before, sequences_after)
    for table in before:
        _same_rows(before[table], after[table], table)


def validate_070(
    before: Any,
    after: Any,
    sequences_before: Any,
    sequences_after: Any,
    task_defaults: Any,
    comments: Any,
    receipts: Any,
) -> None:
    _additive(before, after, sequences_before, sequences_after)
    tasks = _indexed(before.get("internal_tasks"), "id", "existing tasks")
    defaults = _indexed(task_defaults, "id", "task reminder defaults")
    require(
        bool(tasks) and set(tasks) == set(defaults),
        "existing task coverage is incomplete",
    )
    require(
        all(
            row == {"id": key, "reminder_enabled": False}
            for key, row in defaults.items()
        ),
        "existing task reminders were enabled",
    )
    require(
        _rows(comments, "task comments") == [], "070 unexpectedly created task comments"
    )
    require(
        _rows(receipts, "task receipts") == [],
        "070 unexpectedly created reminder receipts",
    )


def validate_071(
    before: Any,
    after: Any,
    sequences_before: Any,
    sequences_after: Any,
    preferences: Any,
) -> None:
    _additive(before, after, sequences_before, sequences_after)
    old = _indexed(
        before.get("buyer_notification_preferences"), "buyer_id", "existing preferences"
    )
    new = _indexed(preferences, "buyer_id", "order update defaults")
    require(
        bool(old) and set(old) == set(new), "existing preference coverage is incomplete"
    )
    require(
        all(
            row
            == {
                "buyer_id": key,
                "order_update_in_app": True,
                "order_update_email": True,
                "order_update_sms": True,
            }
            for key, row in new.items()
        ),
        "existing order update defaults changed",
    )


def validate_072(
    before: Any,
    after: Any,
    sequences_before: Any,
    sequences_after: Any,
    banner_snapshot: Any,
    campaign_snapshots: Any,
    job_revisions: Any,
    workflow: Any,
) -> None:
    _tables(before, after)
    _sequences(sequences_before, sequences_after)
    require(
        {"system_settings", "campaign_jobs"} <= set(before), "missing legacy tables"
    )
    for table in set(before) - {"system_settings", "campaign_jobs"}:
        _same_rows(before[table], after[table], table)

    old_settings = _indexed(before["system_settings"], "key", "legacy settings")
    new_settings = _indexed(after["system_settings"], "key", "migrated settings")
    require(
        LEGACY_BANNER_KEYS <= set(old_settings), "legacy banner fixture is incomplete"
    )
    require(
        all("value" in old_settings[key] for key in LEGACY_BANNER_KEYS),
        "legacy banner values are missing",
    )
    require(
        set(old_settings) == set(new_settings), "legacy settings were added or removed"
    )
    require(
        old_settings["promo_banner_active"].get("value") is True,
        "legacy banner was not active",
    )
    expected_banner = {
        key: old_settings[key].get("value") for key in LEGACY_BANNER_KEYS
    }
    require(
        type(banner_snapshot) is dict and banner_snapshot == expected_banner,
        "legacy banner snapshot differs",
    )
    for key, original in old_settings.items():
        expected = dict(original)
        if key == "promo_banner_active":
            expected["value"] = False
        require(new_settings[key] == expected, "unexpected legacy settings change")

    old_jobs = _indexed(before["campaign_jobs"], "id", "legacy campaigns")
    new_jobs = _indexed(after["campaign_jobs"], "id", "migrated campaigns")
    revisions = _indexed(job_revisions, "id", "campaign revision bindings")
    require(
        {"queued", "processing", "completed"}
        <= {row.get("status") for row in old_jobs.values()},
        "legacy campaign fixture is incomplete",
    )
    require(
        set(old_jobs) == set(new_jobs) == set(revisions),
        "legacy campaign coverage changed",
    )
    require(
        all(
            row == {"id": key, "promotion_revision_id": None}
            for key, row in revisions.items()
        ),
        "legacy campaign acquired an approval",
    )
    expected_snapshots = {
        key: row
        for key, row in old_jobs.items()
        if row.get("status") in {"queued", "processing"}
    }
    require(
        type(campaign_snapshots) is dict and campaign_snapshots == expected_snapshots,
        "legacy campaign snapshots differ",
    )
    for key, original in old_jobs.items():
        actual = new_jobs[key]
        require(set(actual) == set(original), "legacy campaign columns changed")
        if original.get("status") in {"queued", "processing"}:
            require(
                type(actual.get("completed_at")) is str,
                "legacy campaign completion is missing",
            )
            try:
                completion = datetime.fromisoformat(actual["completed_at"])
                require(
                    completion.utcoffset() is not None,
                    "legacy campaign completion has no timezone",
                )
            except ValueError as exc:
                raise PreservationError(
                    "invalid legacy campaign completion timestamp"
                ) from exc
            expected = dict(original)
            expected.update(
                status="failed",
                completed_at=actual["completed_at"],
                locked_until=None,
                lock_token=None,
                last_error="LEGACY_PROMOTION_REQUIRES_REVIEW",
            )
            require(actual == expected, "unexpected legacy campaign disposition")
        else:
            require(actual == original, "terminal legacy campaign changed")
    require(
        workflow == [{"id": 1, "enforced": True, "schedule_version": 0}],
        "promotion workflow is not enforced",
    )


def validate_073(
    before: Any,
    after: Any,
    sequences_before: Any,
    sequences_after: Any,
    outbox: Any,
) -> None:
    _additive(before, after, sequences_before, sequences_after)
    require(
        bool(_rows(before.get("order_status_history"), "existing order history")),
        "order history fixture is missing",
    )
    require(_rows(outbox, "new webhook outbox") == [], "073 backfilled order events")


def validate_disabled_outbox_transition(
    role: str,
    enabled: Any,
    before_outbox: Any,
    after_outbox: Any,
    before_history: Any,
    after_history: Any,
) -> None:
    """Compare measured rows around a runtime transition with capture disabled.

    The caller must independently measure the effective setting and execute the
    transition in each exact image; supplying a value here is not that proof.
    """
    require(role in {"candidate", "fallback"}, "unknown runtime role")
    require(enabled is False, "webhook capture is not proven disabled")
    old = _indexed(before_outbox, "event_id", "existing webhook events")
    new = _indexed(after_outbox, "event_id", "webhook events after transition")
    require(
        {row.get("delivery_status") for row in old.values()}
        == {"pending", "processing", "sent", "failed"},
        "webhook event fixture is incomplete",
    )
    require(old == new, "webhook events changed while capture was disabled")
    history_before = _indexed(before_history, "id", "existing order history")
    history_after = _indexed(after_history, "id", "order history after transition")
    require(
        set(history_before) < set(history_after), "no new order transition was measured"
    )
    require(
        all(history_after[key] == row for key, row in history_before.items()),
        "existing order history changed",
    )
    require(
        all(row.get("history_id") in history_before for row in old.values()),
        "webhook event lost its original history",
    )


def validate_retained_073(
    candidate_root: Path, fallback_root: Path
) -> dict[str, object]:
    """Check source metadata only; runtime enforcement still requires rehearsal."""
    candidate = check_tree(candidate_root)
    fallback = check_tree(fallback_root)
    require(
        candidate.ok and candidate.head == TARGET,
        "candidate migration tree is not exactly 073",
    )
    require(
        fallback.ok and fallback.head == FALLBACK_HEAD,
        "fallback migration tree is not exactly 072",
    )
    relative = Path("backend/app/migrations/versions")
    for old_file in (fallback_root / relative).glob("*.py"):
        new_file = candidate_root / relative / old_file.name
        require(
            new_file.is_file() and new_file.read_bytes() == old_file.read_bytes(),
            "shared migration source differs",
        )
    decision = check_database_revision(candidate_root, TARGET, fallback_root)
    require(
        decision.get("status") == "passed"
        and decision.get("decision") == "retain"
        and decision.get("retainedMigrations") == ["073_order_webhook_outbox.py"],
        "073 retained-schema decision is blocked",
    )
    return decision

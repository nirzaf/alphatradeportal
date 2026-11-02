"""Profile 4 can inspect supplied records but cannot authorize a resume."""

from __future__ import annotations

import copy
import hashlib
import json
from types import SimpleNamespace

import pytest
from scripts import recovery_release_plan as policy

from tests import test_recovery_074_draft_policy as draft
from tests import test_recovery_074_forward_rehearsal as runtime_test
from tests import test_recovery_release_plan as existing


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


@pytest.fixture
def records():
    plan = draft.draft_plan.__wrapped__()
    prior = policy.plan_profile(3)
    original = plan["resume_from"]
    marker = {
        "status": "activation_in_progress",
        "plan_sha256": original["plan_sha256"],
        "candidate_sha": original["candidate_sha"],
        "pre_change_sha": plan["pre_change_sha"],
        "target_schema": prior["target_schema"],
        "started_at": "2026-10-28T10:00:00Z",
    }
    source_shas = {
        "candidate": original["candidate_sha"],
        "pre_change": plan["pre_change_sha"],
        "post_schema_fallback": prior["post_schema_fallback_sha"],
    }
    prepared = {
        "plan_version": 3,
        "plan_sha256": original["plan_sha256"],
        "target_schema": prior["target_schema"],
        "sources": {
            role: {
                "sha": sha,
                "archive_sha256": "d" * 64,
                "images": {service: "sha256:" + "5" * 64 for service in prior["image_sets"][role]},
            }
            for role, sha in source_shas.items()
        },
    }
    state = {
        "db": "a" * 64,
        "listener": {
            "effective": "*",
            "source": "configuration file",
            "sourcefile": "/synthetic/postgresql.conf",
            "auto_override": None,
            "published_ports": {},
        },
        "containers": [
            {
                "id": "a" * 64,
                "service": "db",
                "running": True,
                "restart_policy": {"Name": "always"},
            },
            {"id": "b" * 64, "service": "app", "running": False, "restart_policy": {"Name": "no"}},
        ],
        "host_units": {"synthetic": {"active": "inactive"}},
    }
    values = {"marker": marker, "prepared": prepared, "runtime_state": state}
    return plan, values


def bind(plan, values):
    raw = {key: encoded(value) for key, value in values.items()}
    plan["resume_from"].update(
        marker_sha256=hashlib.sha256(raw["marker"]).hexdigest(),
        prepared_sha256=hashlib.sha256(raw["prepared"]).hexdigest(),
        runtime_state_sha256=hashlib.sha256(raw["runtime_state"]).hexdigest(),
    )
    return raw


def test_matching_supplied_records_remain_non_authorizing(records):
    plan, values = records
    raw = bind(plan, values)
    result = policy.inspect_074_resume_origin(plan, **raw, now=existing.NOW)

    assert result["status"] == "review_only_supplied_original_records_match"
    assert result["plan_sha256"] == policy.digest(plan)
    for key in (
        "activation_authorized",
        "record_provenance_verified",
        "source_ancestry_verified",
        "live_runtime_verified",
        "writer_fence_verified",
        "fallback_qualified",
        "real_product_preservation_verified",
    ):
        assert result[key] is False
    with pytest.raises(policy.PlanError, match="rehearsal evidence is not qualified"):
        policy.validate_evidence(plan, {}, {}, now=existing.NOW)


def test_prior_069_resume_metadata_and_listener_override_remain_bound(records):
    plan, values = records
    values["marker"]["resumed_from"] = {"plan_sha256": "6" * 64, "candidate_sha": "7" * 40}
    values["marker"]["resumed_at"] = "2026-10-28T10:30:00Z"
    values["runtime_state"]["listener"]["sourcefile"] = "/synthetic/postgresql.auto.conf"
    values["runtime_state"]["listener"]["auto_override"] = "*"
    result = policy.inspect_074_resume_origin(plan, **bind(plan, values), now=existing.NOW)
    assert result["activation_authorized"] is False


@pytest.mark.parametrize("record", ["marker", "prepared", "runtime_state"])
def test_changed_raw_record_is_rejected_even_when_json_is_equivalent(records, record):
    plan, values = records
    raw = bind(plan, values)
    raw[record] += b" "
    with pytest.raises(policy.PlanError, match="digest mismatch"):
        policy.inspect_074_resume_origin(plan, **raw, now=existing.NOW)


@pytest.mark.parametrize(
    "damage",
    [
        "marker_status",
        "marker_target",
        "marker_previous_release",
        "marker_candidate",
        "marker_plan",
        "prepared_version",
        "prepared_plan",
        "prepared_candidate",
        "prepared_fallback",
        "prepared_image",
        "prepared_archive",
        "missing_image",
        "database_identity",
        "database_stopped",
        "duplicate_container",
        "invalid_running_type",
        "missing_restart_policy",
        "listener_command_line",
        "listener_missing_ports",
        "listener_invalid_override",
        "non_finite_snapshot",
    ],
)
def test_matching_hashes_cannot_hide_inconsistent_original_records(records, damage):
    plan, values = records
    values = copy.deepcopy(values)
    marker, prepared, state = values["marker"], values["prepared"], values["runtime_state"]
    if damage == "marker_status":
        marker["status"] = "completed"
    elif damage == "marker_target":
        marker["target_schema"] = "074_promotion_attribution"
    elif damage == "marker_previous_release":
        marker["pre_change_sha"] = "e" * 40
    elif damage == "marker_candidate":
        marker["candidate_sha"] = "e" * 40
    elif damage == "marker_plan":
        marker["plan_sha256"] = "e" * 64
    elif damage == "prepared_version":
        prepared["plan_version"] = 4
    elif damage == "prepared_plan":
        prepared["plan_sha256"] = "e" * 64
    elif damage == "prepared_candidate":
        prepared["sources"]["candidate"]["sha"] = "e" * 40
    elif damage == "prepared_fallback":
        prepared["sources"]["post_schema_fallback"]["sha"] = "e" * 40
    elif damage == "prepared_image":
        prepared["sources"]["candidate"]["images"]["app"] = "not-an-image-id"
    elif damage == "prepared_archive":
        prepared["sources"]["candidate"]["archive_sha256"] = "bad"
    elif damage == "missing_image":
        del prepared["sources"]["candidate"]["images"]["migrate"]
    elif damage == "database_identity":
        state["db"] = "c" * 64
    elif damage == "database_stopped":
        state["containers"][0]["running"] = False
    elif damage == "duplicate_container":
        state["containers"][1]["id"] = state["containers"][0]["id"]
    elif damage == "invalid_running_type":
        state["containers"][1]["running"] = 1
    elif damage == "missing_restart_policy":
        del state["containers"][1]["restart_policy"]
    elif damage == "listener_command_line":
        state["listener"]["source"] = "command line"
    elif damage == "listener_missing_ports":
        del state["listener"]["published_ports"]
    elif damage == "listener_invalid_override":
        state["listener"]["auto_override"] = "localhost"
    else:
        state["listener"]["published_ports"]["synthetic"] = float("nan")

    with pytest.raises(policy.PlanError):
        policy.inspect_074_resume_origin(plan, **bind(plan, values), now=existing.NOW)


def test_duplicate_json_fields_are_rejected_even_when_digest_matches(records):
    plan, values = records
    raw = bind(plan, values)
    raw["marker"] = b'{"status":"activation_in_progress","status":"other"}'
    plan["resume_from"]["marker_sha256"] = hashlib.sha256(raw["marker"]).hexdigest()
    with pytest.raises(policy.PlanError, match="malformed original marker"):
        policy.inspect_074_resume_origin(plan, **raw, now=existing.NOW)


def origin_policy():
    return SimpleNamespace(
        inspect_074_resume_origin=lambda plan, **raw: policy.inspect_074_resume_origin(
            plan, **raw, now=existing.NOW
        )
    )


def test_runner_binds_original_pre_change_images(records):
    plan, values = records
    values["prepared"]["sources"]["pre_change"]["images"] = copy.deepcopy(
        plan["source_images"]["pre_change"]
    )
    raw = bind(plan, values)
    result = runtime_test.runner.reviewed_origin(origin_policy(), plan, raw)
    assert result["plan_sha256"] == policy.digest(plan)
    assert result["record_provenance_verified"] is False
    assert result["activation_authorized"] is False


def test_runner_rejects_original_pre_change_image_mismatch(records):
    plan, values = records
    images = values["prepared"]["sources"]["pre_change"]["images"]
    images[next(iter(images))] = "sha256:" + "9" * 64
    raw = bind(plan, values)
    with pytest.raises(ValueError, match="pre-change images differ"):
        runtime_test.runner.reviewed_origin(origin_policy(), plan, raw)


@pytest.mark.parametrize("record", ["marker", "prepared", "runtime_state"])
def test_runner_rejects_replaced_original_bytes(records, record):
    plan, values = records
    raw = bind(plan, values)
    raw[record] += b" "
    with pytest.raises(policy.PlanError, match="digest mismatch"):
        runtime_test.runner.reviewed_origin(origin_policy(), plan, raw)


def test_original_file_inputs_require_plan_and_complete_set(tmp_path):
    path = tmp_path / "record.json"
    path.write_bytes(b"{}")
    paths = dict.fromkeys(("marker", "prepared", "runtime_state"), path)
    with pytest.raises(ValueError, match="require a review plan"):
        runtime_test.runner.original_record_inputs(None, paths)
    paths["marker"] = None
    with pytest.raises(ValueError, match="all three files"):
        runtime_test.runner.original_record_inputs(path, paths)


@pytest.mark.parametrize("payload", [b"", b"x" * (256 * 1024 + 1)])
def test_original_file_inputs_reject_unbounded_or_empty_records(tmp_path, payload):
    path = tmp_path / "record.json"
    path.write_bytes(payload)
    paths = dict.fromkeys(("marker", "prepared", "runtime_state"), path)
    with pytest.raises(ValueError, match="size out of range"):
        runtime_test.runner.original_record_inputs(path, paths)


def test_original_file_inputs_are_optional_or_return_exact_bytes(tmp_path):
    keys = ("marker", "prepared", "runtime_state")
    assert runtime_test.runner.original_record_inputs(None, dict.fromkeys(keys)) is None
    path = tmp_path / "record.json"
    path.write_bytes(b'{"original":true}\n')
    result = runtime_test.runner.original_record_inputs(path, dict.fromkeys(keys, path))
    assert result == dict.fromkeys(keys, path.read_bytes())

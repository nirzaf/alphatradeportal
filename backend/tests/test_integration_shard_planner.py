"""Duration-based integration sharding keeps every collected module exactly once."""

import importlib.util
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location(
    "integration_shard_planner",
    Path(__file__).resolve().parents[2] / "scripts/plan-integration-shards.py",
)
assert spec is not None and spec.loader is not None
planner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(planner)


def test_duration_plan_assigns_each_module_once_and_balances_known_cases():
    inventory = [
        "backend/tests/integration/test_slow.py::test_a",
        "backend/tests/integration/test_slow.py::test_b",
        "backend/tests/integration/test_fast.py::test_a",
        "backend/tests/integration/test_mid.py::test_a",
    ]
    profile = {
        "workflow_run_id": 123,
        "source_sha": "a" * 40,
        "files": {
            "backend/tests/integration/test_slow.py": {"seconds": 80, "test_cases": 2},
            "backend/tests/integration/test_fast.py": {"seconds": 10, "test_cases": 1},
            "backend/tests/integration/test_mid.py": {"seconds": 20, "test_cases": 1},
        },
    }

    plan = planner.build_plan(inventory, profile, 2, "b" * 40)
    shards = plan["shards"]
    assigned = [path for shard in shards for path in shard["files"]]

    assert sorted(assigned) == sorted(profile["files"])
    assert len(assigned) == len(set(assigned))
    assert sorted(shard["expected_test_cases"] for shard in shards) == [2, 2]
    assert sorted(shard["expected_seconds"] for shard in shards) == [30.0, 80.0]
    assert plan["expected_test_cases"] == 4
    assert plan["candidate_sha"] == "b" * 40
    assert planner.build_plan(inventory, profile, 2, "b" * 40) == plan


def test_new_or_changed_module_uses_observed_median_per_case_weight():
    inventory = [
        "backend/tests/integration/test_known_a.py::test_a",
        "backend/tests/integration/test_known_b.py::test_a",
        "backend/tests/integration/test_new.py::test_a",
        "backend/tests/integration/test_new.py::test_b",
    ]
    profile = {
        "files": {
            "backend/tests/integration/test_known_a.py": {"seconds": 2, "test_cases": 1},
            "backend/tests/integration/test_known_b.py": {"seconds": 6, "test_cases": 1},
            "backend/tests/integration/test_new.py": {"seconds": 100, "test_cases": 1},
        }
    }

    plan = planner.build_plan(inventory, profile, 2)
    new_module_shard = next(
        shard
        for shard in plan["shards"]
        if "backend/tests/integration/test_new.py" in shard["files"]
    )

    assert new_module_shard["expected_test_cases"] >= 2
    assert sum(shard["expected_test_cases"] for shard in plan["shards"]) == 4


def test_pinned_module_stays_in_required_shard_and_other_modules_remain_assigned():
    pinned_path = "backend/tests/integration/test_guarded_rehearsal.py"
    inventory = [
        f"{pinned_path}::test_database_name_guard",
        "backend/tests/integration/test_slow.py::test_a",
        "backend/tests/integration/test_fast.py::test_a",
        "backend/tests/integration/test_mid.py::test_a",
    ]
    profile = {
        "files": {
            pinned_path: {"seconds": 25, "test_cases": 1},
            "backend/tests/integration/test_slow.py": {"seconds": 80, "test_cases": 1},
            "backend/tests/integration/test_fast.py": {"seconds": 10, "test_cases": 1},
            "backend/tests/integration/test_mid.py": {"seconds": 20, "test_cases": 1},
        }
    }

    plan = planner.build_plan(
        inventory,
        profile,
        2,
        pinned_files={pinned_path: 1},
    )

    assert pinned_path in plan["shards"][0]["files"]
    assert pinned_path not in plan["shards"][1]["files"]
    assert sum(shard["expected_test_cases"] for shard in plan["shards"]) == 4


def test_pinning_an_unknown_module_is_rejected():
    with pytest.raises(ValueError, match="cannot pin uncollected"):
        planner.build_plan(
            ["backend/tests/integration/test_existing.py::test_one"],
            {"files": {}},
            2,
            pinned_files={"backend/tests/integration/test_missing.py": 1},
        )


@pytest.mark.parametrize(
    ("shard_count", "candidate_sha"),
    [(0, None), (9, None), (2, "not-a-full-sha")],
)
def test_shard_plan_rejects_invalid_inputs(shard_count, candidate_sha):
    with pytest.raises(ValueError):
        planner.build_plan(
            ["backend/tests/integration/test_one.py::test_case"],
            {"files": {}},
            shard_count,
            candidate_sha,
        )


def test_shard_plan_rejects_empty_pytest_collection():
    with pytest.raises(ValueError, match="did not include"):
        planner.build_plan([], {"files": {}}, 2)

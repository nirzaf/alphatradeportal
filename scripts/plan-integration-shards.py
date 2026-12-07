#!/usr/bin/env python3
"""Assign whole PostgreSQL integration test files to duration-balanced shards."""

from __future__ import annotations

import argparse
import json
import re
import statistics
import sys
from pathlib import Path
from typing import Any


INTEGRATION_PREFIX = "backend/tests/integration/"


def _inventory_counts(lines: list[str]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for raw_line in lines:
        line = raw_line.strip()
        if "::" not in line:
            continue
        path = line.split("::", 1)[0].replace("\\", "/")
        marker = path.find(INTEGRATION_PREFIX)
        if marker < 0:
            continue
        path = path[marker:]
        counts[path] = counts.get(path, 0) + 1
    if not counts:
        raise ValueError("pytest collection did not include integration test cases")
    return counts


def build_plan(
    inventory_lines: list[str],
    duration_profile: dict[str, Any],
    shard_count: int,
    candidate_sha: str | None = None,
    pinned_files: dict[str, int] | None = None,
) -> dict[str, Any]:
    if shard_count < 1 or shard_count > 8:
        raise ValueError("integration shard count must be between 1 and 8")
    if (
        candidate_sha is not None
        and re.fullmatch(r"[0-9a-f]{40}", candidate_sha) is None
    ):
        raise ValueError("candidate source SHA must be a full lowercase Git commit SHA")

    inventory = _inventory_counts(inventory_lines)
    pinned_files = pinned_files or {}
    for path, index in pinned_files.items():
        if path not in inventory:
            raise ValueError(f"cannot pin uncollected integration module: {path}")
        if index < 1 or index > shard_count:
            raise ValueError(
                f"invalid shard index for pinned integration module: {path}"
            )
    observed = duration_profile.get("files", {})
    rates = []
    for path, case_count in inventory.items():
        baseline = observed.get(path)
        if not baseline or int(baseline.get("test_cases", 0)) != case_count:
            continue
        seconds = float(baseline.get("seconds", 0))
        if seconds > 0:
            rates.append(seconds / case_count)
    fallback_seconds_per_case = statistics.median(rates) if rates else 1.0

    weighted_files = []
    for path, case_count in inventory.items():
        baseline = observed.get(path)
        duration = (
            float(baseline["seconds"])
            if baseline and int(baseline.get("test_cases", 0)) == case_count
            else fallback_seconds_per_case * case_count
        )
        weighted_files.append((path, case_count, duration))

    shards = [
        {"index": index, "files": [], "expected_test_cases": 0, "expected_seconds": 0.0}
        for index in range(1, shard_count + 1)
    ]
    for path, case_count, duration in sorted(
        weighted_files, key=lambda item: (-item[2], item[0])
    ):
        pinned_index = pinned_files.get(path)
        destination = (
            shards[pinned_index - 1]
            if pinned_index is not None
            else min(
                shards, key=lambda shard: (shard["expected_seconds"], shard["index"])
            )
        )
        destination["files"].append(path)
        destination["expected_test_cases"] += case_count
        destination["expected_seconds"] += duration

    for shard in shards:
        shard["files"].sort()
        shard["expected_seconds"] = round(shard["expected_seconds"], 3)

    assigned = [path for shard in shards for path in shard["files"]]
    if sorted(assigned) != sorted(inventory) or len(assigned) != len(set(assigned)):
        raise ValueError(
            "integration shard assignment omitted or duplicated a test module"
        )

    return {
        "candidate_sha": candidate_sha,
        "duration_profile_run_id": duration_profile.get("workflow_run_id"),
        "duration_profile_source_sha": duration_profile.get("source_sha"),
        "pinned_files": pinned_files,
        "shard_count": shard_count,
        "expected_test_cases": sum(inventory.values()),
        "shards": shards,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--inventory", type=Path)
    parser.add_argument("--duration-profile", type=Path)
    parser.add_argument("--shards", type=int)
    parser.add_argument("--candidate-sha")
    parser.add_argument("--pin-file", action="append", default=[])
    parser.add_argument("--output", type=Path)
    parser.add_argument("--plan", type=Path)
    parser.add_argument("--shard", type=int)
    arguments = parser.parse_args()

    try:
        if arguments.plan:
            if arguments.shard is None:
                raise ValueError("--shard is required with --plan")
            plan = json.loads(arguments.plan.read_text(encoding="utf-8"))
            shard = next(
                (item for item in plan["shards"] if item["index"] == arguments.shard),
                None,
            )
            if shard is None:
                raise ValueError("requested integration shard is not in the plan")
            print("\n".join(shard["files"]))
            return 0

        if not all(
            (
                arguments.inventory,
                arguments.duration_profile,
                arguments.shards,
                arguments.output,
            )
        ):
            raise ValueError(
                "inventory, duration profile, shard count and output are required"
            )
        profile = json.loads(arguments.duration_profile.read_text(encoding="utf-8"))
        pinned_files = {}
        for value in arguments.pin_file:
            path, separator, shard_index = value.rpartition("=")
            if not separator or not path:
                raise ValueError(
                    "--pin-file must use backend/tests/integration/module.py=SHARD"
                )
            if path in pinned_files:
                raise ValueError(f"integration module is pinned more than once: {path}")
            pinned_files[path] = int(shard_index)
        plan = build_plan(
            arguments.inventory.read_text(encoding="utf-8").splitlines(),
            profile,
            arguments.shards,
            arguments.candidate_sha or None,
            pinned_files,
        )
        arguments.output.write_text(json.dumps(plan, indent=2) + "\n", encoding="utf-8")
    except (OSError, KeyError, TypeError, ValueError, json.JSONDecodeError) as error:
        print(f"Integration shard planning failed: {error}", file=sys.stderr)
        return 1

    for shard in plan["shards"]:
        print(
            f"shard {shard['index']}/{plan['shard_count']}: "
            f"{len(shard['files'])} modules, {shard['expected_test_cases']} cases, "
            f"weight {shard['expected_seconds']:.1f}s"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

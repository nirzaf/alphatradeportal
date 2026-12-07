#!/usr/bin/env python3
"""Fail closed unless same-run PostgreSQL integration evidence is complete."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


def _testcase_count(path: Path, require_case_records: bool) -> tuple[int, int]:
    root = ET.parse(path).getroot()
    if root.tag not in {"testsuite", "testsuites"}:
        raise ValueError("PostgreSQL integration JUnit report has an invalid root")
    suites = (
        [root] if root.tag == "testsuite" else root.findall(".//testsuite") or [root]
    )
    failure_count = sum(
        int(suite.get("failures", "0")) + int(suite.get("errors", "0"))
        for suite in suites
    )
    case_records = root.findall(".//testcase")
    if case_records:
        return len(case_records), failure_count
    if require_case_records:
        raise ValueError(
            "sharded PostgreSQL integration JUnit is missing testcase records"
        )
    return sum(int(suite.get("tests", "0")) for suite in suites), failure_count


def verify_evidence(
    directory: Path, expected_sha: str, expected_shards: int = 1
) -> None:
    if re.fullmatch(r"[0-9a-f]{40}", expected_sha) is None:
        raise ValueError("expected source SHA must be a full lowercase Git commit SHA")
    if expected_shards < 1 or expected_shards > 8:
        raise ValueError("expected integration shard count must be between 1 and 8")

    source_sha = (directory / "source-sha.txt").read_text(encoding="utf-8").strip()
    if source_sha != expected_sha:
        raise ValueError("integration evidence belongs to a different source SHA")

    report_names = (
        [("backend-integration.xml", "backend-integration-junit.xml")]
        if expected_shards == 1
        else [
            (
                f"backend-integration-{index}.xml",
                f"backend-integration-{index}-junit.xml",
            )
            for index in range(1, expected_shards + 1)
        ]
    )
    expected_files = {name for pair in report_names for name in pair}
    plan_path = directory / "backend-integration-shards.json"
    if expected_shards > 1:
        expected_files.add(plan_path.name)

    checksums: dict[str, str] = {}
    for line in (directory / "SHA256SUMS").read_text(encoding="utf-8").splitlines():
        checksum, filename = line.split(maxsplit=1)
        filename = filename.removeprefix("*").strip()
        if filename in checksums or filename not in expected_files:
            raise ValueError("integration evidence checksum list is invalid")
        if re.fullmatch(r"[0-9a-f]{64}", checksum) is None:
            raise ValueError("integration evidence checksum is invalid")
        checksums[filename] = checksum
    if set(checksums) != expected_files:
        raise ValueError("integration evidence is missing a required report checksum")

    for filename, checksum in checksums.items():
        if hashlib.sha256((directory / filename).read_bytes()).hexdigest() != checksum:
            raise ValueError(
                f"integration evidence report checksum mismatch: {filename}"
            )

    actual_total = 0
    actual_case_ids: set[tuple[str, str]] = set()
    actual_by_shard: dict[int, int] = {}
    for index, (coverage_name, junit_name) in enumerate(report_names, start=1):
        junit_path = directory / junit_name
        test_count, failure_count = _testcase_count(
            junit_path, require_case_records=expected_shards > 1
        )
        junit_root = ET.parse(junit_path).getroot()
        skipped_count = sum(
            int(suite.get("skipped", "0"))
            for suite in (
                [junit_root]
                if junit_root.tag == "testsuite"
                else junit_root.findall(".//testsuite") or [junit_root]
            )
        )
        if test_count <= skipped_count or failure_count:
            raise ValueError(
                f"PostgreSQL integration shard {index} has no passing tests or has failures"
            )
        for case in junit_root.findall(".//testcase"):
            identity = (case.get("classname", ""), case.get("name", ""))
            if identity in actual_case_ids:
                raise ValueError(
                    "PostgreSQL integration JUnit reports contain duplicate cases"
                )
            actual_case_ids.add(identity)
        actual_by_shard[index] = test_count
        actual_total += test_count

        coverage_root = ET.parse(directory / coverage_name).getroot()
        if (
            coverage_root.tag != "coverage"
            or int(coverage_root.get("lines-valid", "0")) <= 0
        ):
            raise ValueError(
                f"PostgreSQL integration shard {index} coverage is missing measured lines"
            )

    if expected_shards > 1:
        plan = json.loads(plan_path.read_text(encoding="utf-8"))
        if not isinstance(plan, dict):
            raise ValueError("integration shard plan is invalid")
        if (
            plan.get("candidate_sha") != expected_sha
            or plan.get("shard_count") != expected_shards
        ):
            raise ValueError(
                "integration shard plan belongs to a different source or shard count"
            )
        plan_shards = plan.get("shards")
        if not isinstance(plan_shards, list) or len(plan_shards) != expected_shards:
            raise ValueError("integration shard plan is incomplete")
        assigned_files: list[str] = []
        seen_indexes: set[int] = set()
        planned_total = 0
        for shard in plan_shards:
            if not isinstance(shard, dict):
                raise ValueError("integration shard plan entry is invalid")
            index = shard.get("index")
            if (
                isinstance(index, bool)
                or not isinstance(index, int)
                or index in seen_indexes
            ):
                raise ValueError(
                    "integration shard plan has duplicate or invalid indexes"
                )
            seen_indexes.add(index)
            expected_cases = shard.get("expected_test_cases")
            if (
                index not in actual_by_shard
                or isinstance(expected_cases, bool)
                or not isinstance(expected_cases, int)
                or expected_cases != actual_by_shard[index]
            ):
                raise ValueError(
                    f"integration shard {index} did not run its full collected inventory"
                )
            files = shard.get("files")
            if (
                not isinstance(files, list)
                or not files
                or not all(isinstance(path, str) for path in files)
            ):
                raise ValueError(f"integration shard {index} has no assigned modules")
            assigned_files.extend(files)
            planned_total += expected_cases
        if seen_indexes != set(actual_by_shard):
            raise ValueError(
                "integration shard plan indexes do not match the required shard set"
            )
        if len(assigned_files) != len(set(assigned_files)):
            raise ValueError("integration shard plan assigns a module more than once")
        pinned_files = plan.get("pinned_files", {})
        if not isinstance(pinned_files, dict):
            raise ValueError("integration shard pin policy is invalid")
        for path, index in pinned_files.items():
            if (
                not isinstance(path, str)
                or isinstance(index, bool)
                or not isinstance(index, int)
            ):
                raise ValueError("integration shard pin policy is invalid")
            matching_shard = next(
                (shard for shard in plan_shards if shard.get("index") == index), None
            )
            if matching_shard is None or path not in matching_shard.get("files", []):
                raise ValueError(
                    "integration shard plan violates a pinned module requirement"
                )
        if (
            planned_total != plan.get("expected_test_cases")
            or actual_total != planned_total
        ):
            raise ValueError(
                "integration shard reports do not cover the full collected test inventory"
            )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--expected-sha", required=True)
    parser.add_argument("--expected-shards", type=int, default=1)
    arguments = parser.parse_args()
    try:
        verify_evidence(
            arguments.directory, arguments.expected_sha, arguments.expected_shards
        )
    except (OSError, ValueError, ET.ParseError) as error:
        print(f"Integration evidence rejected: {error}", file=sys.stderr)
        return 1
    print(
        f"Same-SHA PostgreSQL integration tests and coverage evidence verified "
        f"across {arguments.expected_shards} shard(s)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

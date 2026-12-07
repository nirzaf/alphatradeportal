"""Exact-SHA integration evidence rejects missing, duplicated, and partial shards."""

import hashlib
import importlib.util
import json
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location(
    "verify_integration_evidence",
    Path(__file__).resolve().parents[2] / "scripts/verify-integration-evidence.py",
)
assert spec is not None and spec.loader is not None
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)


def write_shard(directory: Path, index: int, case_name: str) -> tuple[str, str]:
    coverage_name = f"backend-integration-{index}.xml"
    junit_name = f"backend-integration-{index}-junit.xml"
    (directory / coverage_name).write_text(
        '<?xml version="1.0"?><coverage lines-valid="1"><packages/></coverage>\n',
        encoding="utf-8",
    )
    (directory / junit_name).write_text(
        '<?xml version="1.0"?><testsuites><testsuite tests="1" failures="0" '
        'errors="0" skipped="0"><testcase classname="integration.test_one" '
        f'name="{case_name}" time="0.1"/></testsuite></testsuites>\n',
        encoding="utf-8",
    )
    return coverage_name, junit_name


def write_checksums(directory: Path, filenames: list[str]) -> None:
    lines = [
        f"{hashlib.sha256((directory / name).read_bytes()).hexdigest()}  {name}"
        for name in filenames
    ]
    (directory / "SHA256SUMS").write_text("\n".join(lines) + "\n", encoding="utf-8")


def test_sharded_evidence_requires_every_exact_sha_report_and_collected_case(tmp_path):
    source_sha = "a" * 40
    report_names = []
    for shard, case in ((1, "test_one"), (2, "test_two")):
        report_names.extend(write_shard(tmp_path, shard, case))
    plan = {
        "candidate_sha": source_sha,
        "shard_count": 2,
        "expected_test_cases": 2,
        "shards": [
            {
                "index": 1,
                "files": ["backend/tests/integration/test_one.py"],
                "expected_test_cases": 1,
            },
            {
                "index": 2,
                "files": ["backend/tests/integration/test_two.py"],
                "expected_test_cases": 1,
            },
        ],
    }
    plan_name = "backend-integration-shards.json"
    (tmp_path / plan_name).write_text(json.dumps(plan), encoding="utf-8")
    (tmp_path / "source-sha.txt").write_text(source_sha + "\n", encoding="utf-8")
    write_checksums(tmp_path, [*report_names, plan_name])

    verifier.verify_evidence(tmp_path, source_sha, expected_shards=2)

    plan["pinned_files"] = {"backend/tests/integration/test_one.py": 2}
    (tmp_path / plan_name).write_text(json.dumps(plan), encoding="utf-8")
    write_checksums(tmp_path, [*report_names, plan_name])
    with pytest.raises(ValueError, match="violates a pinned module requirement"):
        verifier.verify_evidence(tmp_path, source_sha, expected_shards=2)

    plan["pinned_files"] = {}
    plan["shards"][0]["expected_test_cases"] = 2
    (tmp_path / plan_name).write_text(json.dumps(plan), encoding="utf-8")
    write_checksums(tmp_path, [*report_names, plan_name])
    with pytest.raises(ValueError, match="did not run its full collected inventory"):
        verifier.verify_evidence(tmp_path, source_sha, expected_shards=2)


def test_unsharded_evidence_keeps_the_existing_report_contract(tmp_path):
    source_sha = "b" * 40
    coverage_name = "backend-integration.xml"
    junit_name = "backend-integration-junit.xml"
    (tmp_path / coverage_name).write_text(
        '<?xml version="1.0"?><coverage lines-valid="1"><packages/></coverage>\n',
        encoding="utf-8",
    )
    (tmp_path / junit_name).write_text(
        '<?xml version="1.0"?><testsuite tests="1" failures="0" errors="0" skipped="0">'
        '<testcase classname="integration.test_one" name="test_one" time="0.1"/>'
        "</testsuite>\n",
        encoding="utf-8",
    )
    (tmp_path / "source-sha.txt").write_text(source_sha + "\n", encoding="utf-8")
    write_checksums(tmp_path, [coverage_name, junit_name])

    verifier.verify_evidence(tmp_path, source_sha)

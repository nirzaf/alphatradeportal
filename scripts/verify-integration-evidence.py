#!/usr/bin/env python3
"""Fail closed unless same-run PostgreSQL integration evidence is complete."""

from __future__ import annotations

import argparse
import hashlib
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


def verify_evidence(directory: Path, expected_sha: str) -> None:
    if re.fullmatch(r"[0-9a-f]{40}", expected_sha) is None:
        raise ValueError("expected source SHA must be a full lowercase Git commit SHA")

    source_sha = (directory / "source-sha.txt").read_text(encoding="utf-8").strip()
    if source_sha != expected_sha:
        raise ValueError("integration evidence belongs to a different source SHA")

    expected_files = {"backend-integration.xml", "backend-integration-junit.xml"}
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

    junit_root = ET.parse(directory / "backend-integration-junit.xml").getroot()
    if junit_root.tag not in {"testsuite", "testsuites"}:
        raise ValueError("PostgreSQL integration JUnit report has an invalid root")
    suites = (
        [junit_root]
        if junit_root.tag == "testsuite"
        else junit_root.findall(".//testsuite") or [junit_root]
    )
    test_count = sum(int(suite.get("tests", "0")) for suite in suites)
    failure_count = sum(
        int(suite.get("failures", "0")) + int(suite.get("errors", "0"))
        for suite in suites
    )
    skipped_count = sum(int(suite.get("skipped", "0")) for suite in suites)
    if test_count <= skipped_count or failure_count:
        raise ValueError(
            "PostgreSQL integration JUnit report has no passing tests or has failures"
        )

    coverage_root = ET.parse(directory / "backend-integration.xml").getroot()
    if (
        coverage_root.tag != "coverage"
        or int(coverage_root.get("lines-valid", "0")) <= 0
    ):
        raise ValueError(
            "PostgreSQL integration coverage report is missing measured lines"
        )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--expected-sha", required=True)
    arguments = parser.parse_args()
    try:
        verify_evidence(arguments.directory, arguments.expected_sha)
    except (OSError, ValueError, ET.ParseError) as error:
        print(f"Integration evidence rejected: {error}", file=sys.stderr)
        return 1
    print("Same-SHA PostgreSQL integration tests and coverage evidence verified")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

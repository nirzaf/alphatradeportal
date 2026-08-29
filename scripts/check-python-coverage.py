#!/usr/bin/env python3
"""Enforce independent line and branch floors from coverage.py JSON output."""

from __future__ import annotations

import json
import sys
from pathlib import Path


def percentage(covered: int, total: int) -> float:
    return 100.0 if total == 0 else covered * 100.0 / total


def main() -> int:
    if len(sys.argv) != 4:
        print(
            "usage: check-python-coverage.py REPORT MIN_LINES MIN_BRANCHES",
            file=sys.stderr,
        )
        return 2

    report_path = Path(sys.argv[1])
    minimum_lines = float(sys.argv[2])
    minimum_branches = float(sys.argv[3])
    totals = json.loads(report_path.read_text(encoding="utf-8"))["totals"]

    line_coverage = percentage(totals["covered_lines"], totals["num_statements"])
    branch_coverage = percentage(totals["covered_branches"], totals["num_branches"])
    print(
        f"Backend coverage: {line_coverage:.2f}% lines, {branch_coverage:.2f}% branches"
    )

    failed = line_coverage < minimum_lines or branch_coverage < minimum_branches
    if failed:
        print(
            f"Required: {minimum_lines:.2f}% lines and {minimum_branches:.2f}% branches",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

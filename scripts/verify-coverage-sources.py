#!/usr/bin/env python3
"""Fail when changed executable source is silently absent from coverage reports."""

from __future__ import annotations

import subprocess
import sys
import xml.etree.ElementTree as ElementTree
from pathlib import Path


REPOSITORY_ROOT = Path(__file__).resolve().parent.parent
SOURCE_ROOTS = (
    "backend/app/",
    "buyers-frontend/src/",
    "admin-frontend/src/",
    "super-admin-frontend/src/",
    "auth-service/src/",
    "packages/shared/src/",
)


def git_lines(*arguments: str) -> set[str]:
    result = subprocess.run(
        ["git", *arguments],
        cwd=REPOSITORY_ROOT,
        check=False,
        capture_output=True,
        text=True,
    )
    return {line for line in result.stdout.splitlines() if line}


def changed_tracked_files(*arguments: str) -> set[str]:
    result = subprocess.run(
        ["git", *arguments],
        cwd=REPOSITORY_ROOT,
        check=False,
        capture_output=True,
        text=True,
    )
    paths: set[str] = set()
    for line in result.stdout.splitlines():
        status, _, path = line.partition("\t")
        if status and status[0] != "D" and path:
            paths.add(path)
    return paths


def changed_files() -> set[str]:
    paths = changed_tracked_files("diff", "--name-status") | changed_tracked_files(
        "diff", "--cached", "--name-status"
    )
    paths |= git_lines("ls-files", "--others", "--exclude-standard")
    if (
        subprocess.run(
            ["git", "rev-parse", "--verify", "origin/main"],
            cwd=REPOSITORY_ROOT,
            check=False,
            capture_output=True,
        ).returncode
        == 0
    ):
        paths |= changed_tracked_files("diff", "--name-status", "origin/main...HEAD")
    return paths


def requires_coverage(path: str) -> bool:
    is_source = path.endswith((".py", ".ts", ".tsx")) and path.startswith(SOURCE_ROOTS)
    # Process/browser entrypoints are bootstrap-only modules. SPA provider
    # nesting has dedicated main.test.tsx smoke tests; auth database options
    # and graceful shutdown are tested through configuration and lifecycle
    # components rather than importing a module that binds a real port.
    is_tested_bootstrap = (
        Path(path).name == "main.tsx"
        and path.startswith(
            ("buyers-frontend/src/", "admin-frontend/src/", "super-admin-frontend/src/")
        )
    ) or path in {"auth-service/src/auth.ts", "auth-service/src/server.ts"}
    is_excluded = (
        "/tests/" in path
        or "/test/" in path
        or "/migrations/" in path
        or "/src/types/" in path
        or path.endswith(".d.ts")
        or Path(path).name.startswith(("seed-", "migrate-"))
        or is_tested_bootstrap
    )
    return is_source and not is_excluded


def covered_files(report_paths: list[Path]) -> set[str]:
    covered: set[str] = set()
    for report_path in report_paths:
        root = ElementTree.parse(report_path).getroot()
        sources = [Path(node.text or "") for node in root.findall("./sources/source")]
        for class_node in root.findall(".//class"):
            filename = class_node.attrib.get("filename")
            if not filename:
                continue
            candidates = [
                *(source / filename for source in sources),
                REPOSITORY_ROOT / filename,
            ]
            for candidate in candidates:
                if not candidate.exists():
                    continue
                try:
                    covered.add(
                        candidate.resolve().relative_to(REPOSITORY_ROOT).as_posix()
                    )
                    break
                except ValueError:
                    continue
    return covered


def main() -> int:
    reports = [Path(argument) for argument in sys.argv[1:]]
    if not reports:
        print("usage: verify-coverage-sources.py COBERTURA_XML...", file=sys.stderr)
        return 2
    missing = sorted(
        path
        for path in changed_files()
        if requires_coverage(path) and path not in covered_files(reports)
    )
    if missing:
        print(
            "Changed executable files missing from coverage reports:", file=sys.stderr
        )
        for path in missing:
            print(f"  {path}", file=sys.stderr)
        return 1
    print(
        "Every changed executable Python/TypeScript source file is represented in coverage."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

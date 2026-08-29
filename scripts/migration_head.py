#!/usr/bin/env python3
"""Print the single Alembic head using only Python's standard library."""

from __future__ import annotations

import ast
import sys
from pathlib import Path


def assignment_value(tree: ast.Module, name: str):
    for node in tree.body:
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            if any(
                isinstance(target, ast.Name) and target.id == name for target in targets
            ):
                value = node.value
                if value is not None:
                    return ast.literal_eval(value)
    return None


def migration_head(directory: Path) -> str:
    revisions: set[str] = set()
    parents: set[str] = set()
    for path in sorted(directory.glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        revision = assignment_value(tree, "revision")
        down_revision = assignment_value(tree, "down_revision")
        if isinstance(revision, str):
            revisions.add(revision)
        if isinstance(down_revision, str):
            parents.add(down_revision)
        elif isinstance(down_revision, (tuple, list)):
            parents.update(item for item in down_revision if isinstance(item, str))
    heads = sorted(revisions - parents)
    if len(heads) != 1:
        raise RuntimeError(f"Expected exactly one Alembic head, found: {heads}")
    return heads[0]


if __name__ == "__main__":
    migrations = (
        Path(sys.argv[1])
        if len(sys.argv) > 1
        else Path("backend/app/migrations/versions")
    )
    print(migration_head(migrations))

#!/usr/bin/env python3
"""Validate Alembic migration safety metadata and automatic-release compatibility."""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any


MIGRATION_DIRECTORY = Path("backend/app/migrations/versions")
BASELINE_PATH = Path("backend/app/migrations/safety-baseline.json")
SAFE_CLASSIFICATIONS = {"expand", "compatible_data"}
ALL_CLASSIFICATIONS = SAFE_CLASSIFICATIONS | {"high_risk"}
REQUIRED_DECLARATION_FIELDS = {
    "revision",
    "classification",
    "previous_release_compatible",
    "destructive_operations",
    "downgrade_strategy",
    "requires_recovery_point",
    "recovery_strategy",
}
OPTIONAL_DECLARATION_FIELDS = {"redundant_index_drops"}
MAX_REVISION_LENGTH = 32  # alembic_version.version_num is VARCHAR(32)
REVISION_PATTERN = re.compile(r"[A-Za-z0-9_]{1,32}")
RISKY_MIGRATION_METHODS = {
    "alter_column": "alter_column",
    "delete": "delete_rows",
    "drop_all": "drop_all",
    "drop_column": "drop_column",
    "drop_constraint": "drop_constraint",
    "drop_index": "drop_index",
    "drop_table": "drop_table",
    "rename_table": "rename_table",
}
DESTRUCTIVE_SQL = re.compile(
    r"\b(?:DROP\s+(?:COLUMN|CONSTRAINT|INDEX|TABLE|TYPE)|TRUNCATE\s+TABLE|"
    r"DELETE\s+FROM|ALTER\s+TABLE\b[\s\S]*?\b(?:DROP|RENAME)\b|"
    r"ALTER\s+(?:COLUMN|TYPE)\b|RENAME\s+(?:COLUMN|TABLE)\b)",
    re.IGNORECASE,
)
# Dropping a plain index that another index already covers loses no data and
# leaves the previous release working, so it may stay automatic. Only this
# exact non-blocking form qualifies, and only for indexes the declaration lists
# in redundant_index_drops and the downgrade recreates. Proving the index is
# non-unique and covered is the migration's own runtime duty.
INDEX_NAME_PATTERN = re.compile(r"[a-z_][a-z0-9_]{0,62}")
REDUNDANT_INDEX_DROP_SQL = re.compile(
    r"\s*DROP\s+INDEX\s+CONCURRENTLY\s+IF\s+EXISTS\s+([a-z_][a-z0-9_]*)\s*;?\s*",
    re.IGNORECASE,
)
INDEX_RECREATE_SQL = re.compile(
    r"\s*CREATE\s+INDEX\s+CONCURRENTLY\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)\s+ON\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class PolicyIssue:
    code: str
    path: str
    message: str

    def as_dict(self) -> dict[str, str]:
        return {"code": self.code, "path": self.path, "message": self.message}


@dataclass(frozen=True)
class MigrationRecord:
    path: Path
    revision: str
    down_revisions: tuple[str, ...]
    declaration: dict[str, Any] | None
    detected_risks: tuple[str, ...]
    dropped_indexes: tuple[str, ...]
    recreated_indexes: tuple[str, ...]
    downgrade_reversible: bool
    sha256: str


@dataclass(frozen=True)
class PolicyReport:
    mode: str
    head: str | None
    migration_count: int
    declared_migrations: tuple[str, ...]
    added_migrations: tuple[str, ...]
    modified_migrations: tuple[str, ...]
    removed_migrations: tuple[str, ...]
    issues: tuple[PolicyIssue, ...]

    @property
    def ok(self) -> bool:
        return not self.issues

    def as_dict(self) -> dict[str, object]:
        return {
            "status": "passed" if self.ok else "blocked",
            "mode": self.mode,
            "head": self.head,
            "migrationCount": self.migration_count,
            "declaredMigrations": list(self.declared_migrations),
            "addedMigrations": list(self.added_migrations),
            "modifiedMigrations": list(self.modified_migrations),
            "removedMigrations": list(self.removed_migrations),
            "errors": [issue.as_dict() for issue in self.issues],
        }


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _assignment_value(tree: ast.Module, name: str) -> object | None:
    for node in tree.body:
        value: ast.expr | None = None
        targets: list[ast.expr] = []
        if isinstance(node, ast.Assign):
            value = node.value
            targets = list(node.targets)
        elif isinstance(node, ast.AnnAssign):
            value = node.value
            targets = [node.target]
        if value is not None and any(
            isinstance(target, ast.Name) and target.id == name for target in targets
        ):
            return ast.literal_eval(value)
    return None


def _call_name(function: ast.expr) -> str | None:
    if isinstance(function, ast.Name):
        return function.id
    if isinstance(function, ast.Attribute):
        parent = _call_name(function.value)
        return f"{parent}.{function.attr}" if parent else function.attr
    return None


def _constant_sql(expression: ast.expr) -> str | None:
    if isinstance(expression, ast.Constant) and isinstance(expression.value, str):
        return expression.value
    if isinstance(expression, ast.JoinedStr):
        parts: list[str] = []
        for value in expression.values:
            if not isinstance(value, ast.Constant) or not isinstance(value.value, str):
                return None
            parts.append(value.value)
        return "".join(parts)
    if isinstance(expression, ast.Call) and expression.args:
        function_name = _call_name(expression.func)
        if function_name in {"sa.text", "sqlalchemy.text", "text"}:
            return _constant_sql(expression.args[0])
    return None


def _function(
    tree: ast.Module, name: str
) -> ast.FunctionDef | ast.AsyncFunctionDef | None:
    return next(
        (
            node
            for node in tree.body
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
            and node.name == name
        ),
        None,
    )


def _downgrade_is_reversible(tree: ast.Module) -> bool:
    downgrade = _function(tree, "downgrade")
    if downgrade is None:
        return False
    statements = list(downgrade.body)
    if statements and isinstance(statements[0], ast.Expr):
        value = statements[0].value
        if isinstance(value, ast.Constant) and isinstance(value.value, str):
            statements = statements[1:]
    if not statements:
        return False
    for statement in statements:
        if isinstance(statement, (ast.Pass, ast.Raise)):
            return False
        if isinstance(statement, ast.Expr) and isinstance(
            statement.value, ast.Constant
        ):
            if statement.value.value is Ellipsis:
                return False
    return True


def _reachable_calls(tree: ast.Module, name: str) -> list[ast.Call] | None:
    """Return the calls made by ``name`` and the module helpers it calls."""
    entry = _function(tree, name)
    if entry is None:
        return None
    local_functions = {
        node.name: node
        for node in tree.body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
    }
    calls: list[ast.Call] = []
    pending: list[ast.FunctionDef | ast.AsyncFunctionDef] = [entry]
    visited: set[str] = set()
    while pending:
        function = pending.pop()
        if function.name in visited:
            continue
        visited.add(function.name)
        for node in ast.walk(function):
            if not isinstance(node, ast.Call):
                continue
            calls.append(node)
            call_name = _call_name(node.func)
            if call_name in local_functions:
                pending.append(local_functions[call_name])
    return calls


def _method_name(call: ast.Call) -> str | None:
    call_name = _call_name(call.func)
    return call_name.rsplit(".", 1)[-1] if call_name else None


def _upgrade_risks(tree: ast.Module) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """Return the upgrade's detected risks and its redundant-index drops."""
    calls = _reachable_calls(tree, "upgrade")
    if calls is None:
        return ("missing_upgrade",), ()
    risks: set[str] = set()
    dropped_indexes: set[str] = set()
    for node in calls:
        method_name = _method_name(node)
        if method_name in RISKY_MIGRATION_METHODS:
            risks.add(RISKY_MIGRATION_METHODS[method_name])
        elif method_name in {"execute", "exec_driver_sql"}:
            sql = _constant_sql(node.args[0]) if node.args else None
            redundant_drop = REDUNDANT_INDEX_DROP_SQL.fullmatch(sql) if sql else None
            if sql is None:
                risks.add("opaque_sql")
            elif redundant_drop is not None:
                dropped_indexes.add(redundant_drop.group(1).lower())
            elif DESTRUCTIVE_SQL.search(sql):
                risks.add("destructive_sql")
    return tuple(sorted(risks)), tuple(sorted(dropped_indexes))


def _downgrade_recreated_indexes(tree: ast.Module) -> tuple[str, ...]:
    recreated: set[str] = set()
    for node in _reachable_calls(tree, "downgrade") or []:
        if _method_name(node) not in {"execute", "exec_driver_sql"} or not node.args:
            continue
        sql = _constant_sql(node.args[0])
        recreate = INDEX_RECREATE_SQL.match(sql) if sql else None
        if recreate is not None:
            recreated.add(recreate.group(1).lower())
    return tuple(sorted(recreated))


def _parse_migration(path: Path) -> MigrationRecord:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    revision = _assignment_value(tree, "revision")
    if not isinstance(revision, str) or not revision:
        raise ValueError("revision must be a non-empty string literal")
    down_revision = _assignment_value(tree, "down_revision")
    if down_revision is None:
        down_revisions: tuple[str, ...] = ()
    elif isinstance(down_revision, str):
        down_revisions = (down_revision,)
    elif isinstance(down_revision, (tuple, list)) and all(
        isinstance(item, str) and item for item in down_revision
    ):
        down_revisions = tuple(down_revision)
    else:
        raise ValueError("down_revision must be null, a string, or a list of strings")
    declaration_value = _assignment_value(tree, "migration_safety")
    if declaration_value is not None and not isinstance(declaration_value, dict):
        raise ValueError("migration_safety must be a literal object")
    declaration = declaration_value if isinstance(declaration_value, dict) else None
    detected_risks, dropped_indexes = _upgrade_risks(tree)
    return MigrationRecord(
        path=path,
        revision=revision,
        down_revisions=down_revisions,
        declaration=declaration,
        detected_risks=detected_risks,
        dropped_indexes=dropped_indexes,
        recreated_indexes=_downgrade_recreated_indexes(tree),
        downgrade_reversible=_downgrade_is_reversible(tree),
        sha256=_sha256(path),
    )


def _load_records(root: Path) -> tuple[dict[str, MigrationRecord], list[PolicyIssue]]:
    records: dict[str, MigrationRecord] = {}
    issues: list[PolicyIssue] = []
    directory = root / MIGRATION_DIRECTORY
    for path in sorted(directory.glob("*.py")):
        relative_path = path.relative_to(root).as_posix()
        try:
            record = _parse_migration(path)
        except (OSError, SyntaxError, ValueError) as exc:
            issues.append(PolicyIssue("invalid_migration", relative_path, str(exc)))
            continue
        if len(record.revision) > MAX_REVISION_LENGTH:
            issues.append(
                PolicyIssue(
                    "revision_too_long",
                    relative_path,
                    f"revision must be at most {MAX_REVISION_LENGTH} characters",
                )
            )
            continue
        if record.revision in records:
            issues.append(
                PolicyIssue(
                    "duplicate_revision",
                    relative_path,
                    f"revision {record.revision!r} is already declared by "
                    f"{records[record.revision].path.name}",
                )
            )
            continue
        records[record.revision] = record
    return records, issues


def _validate_graph(
    records: dict[str, MigrationRecord], root: Path
) -> tuple[str | None, list[PolicyIssue]]:
    issues: list[PolicyIssue] = []
    revisions = set(records)
    parents = {
        parent for record in records.values() for parent in record.down_revisions
    }
    for record in records.values():
        for parent in record.down_revisions:
            if parent not in revisions:
                issues.append(
                    PolicyIssue(
                        "missing_parent",
                        record.path.relative_to(root).as_posix(),
                        f"down_revision {parent!r} does not exist",
                    )
                )
    roots = sorted(
        record.revision for record in records.values() if not record.down_revisions
    )
    heads = sorted(revisions - parents)
    if len(roots) != 1:
        issues.append(
            PolicyIssue(
                "invalid_roots",
                MIGRATION_DIRECTORY.as_posix(),
                f"expected exactly one migration root, found {roots}",
            )
        )
    if len(heads) != 1:
        issues.append(
            PolicyIssue(
                "invalid_heads",
                MIGRATION_DIRECTORY.as_posix(),
                f"expected exactly one migration head, found {heads}",
            )
        )

    visiting: set[str] = set()
    visited: set[str] = set()

    def visit(revision: str) -> None:
        if revision in visited:
            return
        if revision in visiting:
            issues.append(
                PolicyIssue(
                    "migration_cycle",
                    records[revision].path.relative_to(root).as_posix(),
                    f"cycle detected at revision {revision!r}",
                )
            )
            return
        visiting.add(revision)
        for parent in records[revision].down_revisions:
            if parent in records:
                visit(parent)
        visiting.remove(revision)
        visited.add(revision)

    for revision in sorted(records):
        visit(revision)
    return (heads[0] if len(heads) == 1 else None), issues


def _load_baseline(root: Path) -> tuple[dict[str, dict[str, str]], list[PolicyIssue]]:
    path = root / BASELINE_PATH
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return {}, [PolicyIssue("invalid_baseline", BASELINE_PATH.as_posix(), str(exc))]
    frozen = payload.get("frozenMigrations") if isinstance(payload, dict) else None
    if (
        not isinstance(payload, dict)
        or payload.get("schemaVersion") != 1
        or not isinstance(frozen, dict)
    ):
        return {}, [
            PolicyIssue(
                "invalid_baseline",
                BASELINE_PATH.as_posix(),
                "schemaVersion must be 1 and frozenMigrations must be an object",
            )
        ]
    entries: dict[str, dict[str, str]] = {}
    issues: list[PolicyIssue] = []
    for filename, value in frozen.items():
        if (
            not isinstance(filename, str)
            or not isinstance(value, dict)
            or not isinstance(value.get("revision"), str)
            or not isinstance(value.get("sha256"), str)
            or not re.fullmatch(r"[0-9a-f]{64}", value["sha256"])
        ):
            issues.append(
                PolicyIssue(
                    "invalid_baseline_entry",
                    BASELINE_PATH.as_posix(),
                    f"invalid frozen migration entry for {filename!r}",
                )
            )
            continue
        entries[filename] = {
            "revision": value["revision"],
            "sha256": value["sha256"],
        }
    return entries, issues


def _declaration_issues(record: MigrationRecord, root: Path) -> list[PolicyIssue]:
    relative_path = record.path.relative_to(root).as_posix()
    declaration = record.declaration
    if declaration is None:
        return [
            PolicyIssue(
                "missing_safety_declaration",
                relative_path,
                "new migrations must declare literal migration_safety metadata",
            )
        ]
    issues: list[PolicyIssue] = []
    fields = set(declaration)
    missing = sorted(REQUIRED_DECLARATION_FIELDS - fields)
    unknown = sorted(fields - REQUIRED_DECLARATION_FIELDS - OPTIONAL_DECLARATION_FIELDS)
    if missing or unknown:
        issues.append(
            PolicyIssue(
                "invalid_safety_fields",
                relative_path,
                f"missing fields={missing}; unknown fields={unknown}",
            )
        )
    revision = declaration.get("revision")
    classification = declaration.get("classification")
    previous_compatible = declaration.get("previous_release_compatible")
    destructive_operations = declaration.get("destructive_operations")
    downgrade_strategy = declaration.get("downgrade_strategy")
    requires_recovery = declaration.get("requires_recovery_point")
    recovery_strategy = declaration.get("recovery_strategy")

    if revision != record.revision:
        issues.append(
            PolicyIssue(
                "safety_revision_mismatch",
                relative_path,
                f"metadata revision {revision!r} does not match {record.revision!r}",
            )
        )
    if classification not in ALL_CLASSIFICATIONS:
        issues.append(
            PolicyIssue(
                "invalid_classification",
                relative_path,
                f"classification must be one of {sorted(ALL_CLASSIFICATIONS)}",
            )
        )
    if not isinstance(previous_compatible, bool):
        issues.append(
            PolicyIssue(
                "invalid_compatibility",
                relative_path,
                "previous_release_compatible must be a boolean",
            )
        )
    declared_operations: set[str] = set()
    valid_operations = False
    if isinstance(destructive_operations, list) and all(
        isinstance(item, str) and item for item in destructive_operations
    ):
        declared_operations = set(destructive_operations)
        valid_operations = len(destructive_operations) == len(declared_operations)
    if not valid_operations:
        issues.append(
            PolicyIssue(
                "invalid_destructive_operations",
                relative_path,
                "destructive_operations must be a unique list of non-empty strings",
            )
        )
    if downgrade_strategy not in {"reversible", "irreversible"}:
        issues.append(
            PolicyIssue(
                "invalid_downgrade_strategy",
                relative_path,
                "downgrade_strategy must be reversible or irreversible",
            )
        )
    if not isinstance(requires_recovery, bool):
        issues.append(
            PolicyIssue(
                "invalid_recovery_requirement",
                relative_path,
                "requires_recovery_point must be a boolean",
            )
        )
    if recovery_strategy not in {"automatic", "recovery_controlled_release"}:
        issues.append(
            PolicyIssue(
                "invalid_recovery_strategy",
                relative_path,
                "recovery_strategy must be automatic or recovery_controlled_release",
            )
        )

    redundant_index_drops = declaration.get("redundant_index_drops", [])
    declared_index_drops: set[str] = set()
    if (
        isinstance(redundant_index_drops, list)
        and all(
            isinstance(item, str) and INDEX_NAME_PATTERN.fullmatch(item)
            for item in redundant_index_drops
        )
        and len(redundant_index_drops) == len(set(redundant_index_drops))
    ):
        declared_index_drops = set(redundant_index_drops)
    else:
        issues.append(
            PolicyIssue(
                "invalid_redundant_index_drops",
                relative_path,
                "redundant_index_drops must be a unique list of lowercase index names",
            )
        )
    # An undeclared drop keeps the generic classification it always had.
    undeclared_index_drops = set(record.dropped_indexes) - declared_index_drops
    detected_risks = sorted(
        set(record.detected_risks)
        | ({"destructive_sql"} if undeclared_index_drops else set())
    )
    unperformed_index_drops = declared_index_drops - set(record.dropped_indexes)
    if unperformed_index_drops:
        issues.append(
            PolicyIssue(
                "redundant_index_drop_missing",
                relative_path,
                f"upgrade must drop {sorted(unperformed_index_drops)} with "
                "DROP INDEX CONCURRENTLY IF EXISTS",
            )
        )
    unrecreated_index_drops = declared_index_drops - set(record.recreated_indexes)
    if unrecreated_index_drops:
        issues.append(
            PolicyIssue(
                "redundant_index_drop_irreversible",
                relative_path,
                f"downgrade must recreate {sorted(unrecreated_index_drops)} with "
                "CREATE INDEX CONCURRENTLY IF NOT EXISTS",
            )
        )

    missing_detected = set(detected_risks) - declared_operations
    if missing_detected:
        issues.append(
            PolicyIssue(
                "undeclared_destructive_operation",
                relative_path,
                f"detected risks are not declared: {sorted(missing_detected)}",
            )
        )
    if detected_risks and classification in SAFE_CLASSIFICATIONS:
        issues.append(
            PolicyIssue(
                "destructive_marked_safe",
                relative_path,
                f"classification {classification!r} conflicts with detected risks "
                f"{detected_risks}",
            )
        )
    if not record.downgrade_reversible and downgrade_strategy != "irreversible":
        issues.append(
            PolicyIssue(
                "irreversible_downgrade_mislabeled",
                relative_path,
                "downgrade is missing/empty/raising but metadata says reversible",
            )
        )
    if downgrade_strategy == "irreversible" and classification != "high_risk":
        issues.append(
            PolicyIssue(
                "irreversible_marked_safe",
                relative_path,
                "irreversible migrations must be classified high_risk",
            )
        )

    if classification in SAFE_CLASSIFICATIONS:
        if previous_compatible is not True:
            issues.append(
                PolicyIssue(
                    "safe_migration_not_compatible",
                    relative_path,
                    "automatic classifications must be previous-release compatible",
                )
            )
        if declared_operations:
            issues.append(
                PolicyIssue(
                    "safe_migration_declares_destruction",
                    relative_path,
                    "automatic classifications cannot declare destructive operations",
                )
            )
        if downgrade_strategy != "reversible":
            issues.append(
                PolicyIssue(
                    "safe_migration_irreversible",
                    relative_path,
                    "automatic classifications require a reversible downgrade",
                )
            )
        if requires_recovery is not False or recovery_strategy != "automatic":
            issues.append(
                PolicyIssue(
                    "safe_migration_recovery_inconsistent",
                    relative_path,
                    "automatic classifications must use automatic recovery without a Recovery Point",
                )
            )
    elif classification == "high_risk":
        if previous_compatible is not False:
            issues.append(
                PolicyIssue(
                    "high_risk_claims_compatibility",
                    relative_path,
                    "high_risk migrations must not claim previous-release compatibility",
                )
            )
        if not declared_operations:
            issues.append(
                PolicyIssue(
                    "high_risk_reason_missing",
                    relative_path,
                    "high_risk migrations must name destructive or incompatible operations",
                )
            )
        if (
            requires_recovery is not True
            or recovery_strategy != "recovery_controlled_release"
        ):
            issues.append(
                PolicyIssue(
                    "high_risk_recovery_missing",
                    relative_path,
                    "high_risk migrations require the recovery_controlled_release path",
                )
            )
    return issues


def check_tree(root: Path) -> PolicyReport:
    root = root.resolve()
    records, issues = _load_records(root)
    head, graph_issues = _validate_graph(records, root)
    issues.extend(graph_issues)
    baseline, baseline_issues = _load_baseline(root)
    issues.extend(baseline_issues)
    records_by_name = {record.path.name: record for record in records.values()}
    for filename, expected in sorted(baseline.items()):
        record = records_by_name.get(filename)
        relative_path = (MIGRATION_DIRECTORY / filename).as_posix()
        if record is None:
            issues.append(
                PolicyIssue(
                    "historical_migration_missing",
                    relative_path,
                    "a frozen historical migration was removed or renamed",
                )
            )
            continue
        if (
            record.revision != expected["revision"]
            or record.sha256 != expected["sha256"]
        ):
            issues.append(
                PolicyIssue(
                    "historical_migration_modified",
                    relative_path,
                    "frozen historical migration content or revision does not match the baseline",
                )
            )
    declared: list[str] = []
    for filename, record in sorted(records_by_name.items()):
        if filename in baseline:
            continue
        declared.append(filename)
        issues.extend(_declaration_issues(record, root))
    return PolicyReport(
        mode="tree",
        head=head,
        migration_count=len(records),
        declared_migrations=tuple(declared),
        added_migrations=(),
        modified_migrations=(),
        removed_migrations=(),
        issues=tuple(issues),
    )


def check_automatic_release(root: Path, base_root: Path) -> PolicyReport:
    root = root.resolve()
    base_root = base_root.resolve()
    tree_report = check_tree(root)
    issues = list(tree_report.issues)
    current_records, _ = _load_records(root)
    base_records, base_parse_issues = _load_records(base_root)
    issues.extend(base_parse_issues)
    current_by_name = {record.path.name: record for record in current_records.values()}
    base_by_name = {record.path.name: record for record in base_records.values()}
    added = sorted(set(current_by_name) - set(base_by_name))
    removed = sorted(set(base_by_name) - set(current_by_name))
    modified = sorted(
        filename
        for filename in set(current_by_name) & set(base_by_name)
        if current_by_name[filename].sha256 != base_by_name[filename].sha256
    )
    for filename in removed:
        issues.append(
            PolicyIssue(
                "automatic_release_removed_migration",
                (MIGRATION_DIRECTORY / filename).as_posix(),
                "automatic releases cannot remove or rename an existing migration",
            )
        )
    for filename in modified:
        issues.append(
            PolicyIssue(
                "automatic_release_modified_migration",
                (MIGRATION_DIRECTORY / filename).as_posix(),
                "automatic releases cannot modify a migration present in the deployed source",
            )
        )
    for filename in added:
        record = current_by_name[filename]
        classification = (
            record.declaration.get("classification")
            if record.declaration is not None
            else None
        )
        if classification == "high_risk":
            issues.append(
                PolicyIssue(
                    "high_risk_automatic_release",
                    (MIGRATION_DIRECTORY / filename).as_posix(),
                    "high-risk migrations are blocked from automatic CD; use the documented "
                    "recovery-controlled release procedure",
                )
            )

    current_baseline = root / BASELINE_PATH
    base_baseline = base_root / BASELINE_PATH
    if base_baseline.exists():
        if (
            not current_baseline.exists()
            or current_baseline.read_bytes() != base_baseline.read_bytes()
        ):
            issues.append(
                PolicyIssue(
                    "automatic_release_modified_baseline",
                    BASELINE_PATH.as_posix(),
                    "automatic releases cannot modify the frozen historical baseline",
                )
            )
    elif added or removed or modified:
        issues.append(
            PolicyIssue(
                "unsafe_baseline_bootstrap",
                BASELINE_PATH.as_posix(),
                "the first baseline deployment requires an unchanged migration file set",
            )
        )

    return PolicyReport(
        mode="automatic-release",
        head=tree_report.head,
        migration_count=tree_report.migration_count,
        declared_migrations=tree_report.declared_migrations,
        added_migrations=tuple(added),
        modified_migrations=tuple(modified),
        removed_migrations=tuple(removed),
        issues=tuple(issues),
    )


def check_database_revision(
    root: Path, revision: str, previous_root: Path | None = None
) -> dict[str, object]:
    """Decide how a release may start against the live ``alembic_version``.

    Without ``previous_root`` this is the pre-activation check: the release in
    ``root`` must contain the revision, or its Alembic upgrade fails after
    activation. During rollback ``root`` is the failed release and
    ``previous_root`` the release being restored. ``upgrade`` means the
    restored Alembic knows the revision. ``retain`` means the schema is ahead
    only by previous-release-compatible migrations from ``root``, so the
    restored release must start without running its own upgrade.
    """
    issues: list[PolicyIssue] = []
    records, record_issues = _load_records(root.resolve())
    issues.extend(record_issues)
    previous_records: dict[str, MigrationRecord] = {}
    if previous_root is not None:
        previous_records, previous_issues = _load_records(previous_root.resolve())
        issues.extend(previous_issues)
    known_records = previous_records if previous_root is not None else records
    decision: str | None = None
    retained: list[str] = []
    location = "alembic_version"

    if not revision:
        # No schema yet: the release's own upgrade creates it.
        decision = "upgrade"
    elif not REVISION_PATTERN.fullmatch(revision):
        issues.append(
            PolicyIssue(
                "invalid_database_revision",
                location,
                "the database must report exactly one well-formed Alembic revision",
            )
        )
    elif revision in known_records:
        decision = "upgrade"
    elif previous_root is None:
        issues.append(
            PolicyIssue(
                "unknown_database_revision",
                location,
                f"the release does not contain database revision {revision!r}; ship that "
                "migration again or use the recovery-controlled procedure",
            )
        )
    else:
        cursor = revision
        while cursor not in previous_records:
            record = records.get(cursor)
            if record is None:
                issues.append(
                    PolicyIssue(
                        "unknown_database_revision",
                        location,
                        f"neither release contains database revision {cursor!r}",
                    )
                )
                break
            declaration = record.declaration or {}
            relative_path = record.path.relative_to(root.resolve()).as_posix()
            if (
                declaration.get("classification") not in SAFE_CLASSIFICATIONS
                or declaration.get("previous_release_compatible") is not True
            ):
                issues.append(
                    PolicyIssue(
                        "rollback_incompatible_migration",
                        relative_path,
                        "the previous release cannot run on a schema that includes this migration",
                    )
                )
                break
            if len(record.down_revisions) != 1 or record.path.name in retained:
                issues.append(
                    PolicyIssue(
                        "rollback_unrelated_revision",
                        relative_path,
                        "the database revision does not descend from the previous release",
                    )
                )
                break
            retained.append(record.path.name)
            cursor = record.down_revisions[0]
        if not issues:
            decision = "retain"

    passed = decision is not None and not issues
    return {
        "status": "passed" if passed else "blocked",
        "mode": "rollback-schema" if previous_root is not None else "database-revision",
        "databaseRevision": revision,
        "decision": decision if passed else None,
        "retainedMigrations": sorted(retained) if passed else [],
        "errors": [issue.as_dict() for issue in issues],
    }


def _arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--base-root", type=Path)
    parser.add_argument("--automatic-release", action="store_true")
    parser.add_argument("--database-revision")
    parser.add_argument("--previous-root", type=Path)
    arguments = parser.parse_args()
    if arguments.automatic_release and arguments.base_root is None:
        parser.error("--base-root is required with --automatic-release")
    if not arguments.automatic_release and arguments.base_root is not None:
        parser.error("--base-root is only valid with --automatic-release")
    if arguments.database_revision is not None and arguments.automatic_release:
        parser.error("--database-revision cannot be combined with --automatic-release")
    if arguments.previous_root is not None and arguments.database_revision is None:
        parser.error("--previous-root is only valid with --database-revision")
    return arguments


def main() -> int:
    arguments = _arguments()
    if arguments.database_revision is not None:
        result = check_database_revision(
            arguments.root, arguments.database_revision.strip(), arguments.previous_root
        )
        print(json.dumps(result, sort_keys=True))
        return 0 if result["status"] == "passed" else 1
    if arguments.automatic_release:
        base_root = arguments.base_root
        if not isinstance(base_root, Path):
            raise RuntimeError("base root was not parsed")
        report = check_automatic_release(arguments.root, base_root)
    else:
        report = check_tree(arguments.root)
    print(json.dumps(report.as_dict(), sort_keys=True))
    return 0 if report.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())

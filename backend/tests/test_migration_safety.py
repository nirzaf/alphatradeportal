from __future__ import annotations

import hashlib
import json
import textwrap
from pathlib import Path

from scripts import check_migration_safety as policy

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
MISSING = object()


def initialize_root(root: Path) -> None:
    (root / policy.MIGRATION_DIRECTORY).mkdir(parents=True)
    write_baseline(root, {})


def write_baseline(root: Path, entries: dict[str, dict[str, str]]) -> None:
    path = root / policy.BASELINE_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps({"schemaVersion": 1, "frozenMigrations": entries}, indent=2) + "\n",
        encoding="utf-8",
    )


def declaration(
    revision: str,
    *,
    classification: str = "expand",
    previous_release_compatible: bool = True,
    destructive_operations: list[str] | None = None,
    downgrade_strategy: str = "reversible",
    requires_recovery_point: bool = False,
    recovery_strategy: str = "automatic",
) -> dict[str, object]:
    return {
        "revision": revision,
        "classification": classification,
        "previous_release_compatible": previous_release_compatible,
        "destructive_operations": destructive_operations or [],
        "downgrade_strategy": downgrade_strategy,
        "requires_recovery_point": requires_recovery_point,
        "recovery_strategy": recovery_strategy,
    }


def write_migration(
    root: Path,
    filename: str,
    *,
    revision: str,
    down_revision: str | None,
    upgrade: str,
    downgrade: str,
    safety: object = MISSING,
) -> Path:
    metadata = "" if safety is MISSING else f"migration_safety = {safety!r}\n"
    source = (
        f"revision = {revision!r}\n"
        f"down_revision = {down_revision!r}\n"
        f"{metadata}\n"
        "def upgrade():\n"
        f"{textwrap.indent(upgrade, '    ')}\n\n"
        "def downgrade():\n"
        f"{textwrap.indent(downgrade, '    ')}\n"
    )
    path = root / policy.MIGRATION_DIRECTORY / filename
    path.write_text(source, encoding="utf-8")
    return path


def issue_codes(report: policy.PolicyReport) -> set[str]:
    return {issue.code for issue in report.issues}


def test_safe_additive_migration_passes_tree_and_automatic_release(tmp_path: Path):
    base = tmp_path / "base"
    current = tmp_path / "current"
    initialize_root(base)
    initialize_root(current)
    write_migration(
        current,
        "001_safe.py",
        revision="001_safe",
        down_revision=None,
        upgrade='op.add_column("items", sa.Column("note", sa.Text(), nullable=True))',
        downgrade='op.drop_column("items", "note")',
        safety=declaration("001_safe"),
    )

    assert policy.check_tree(current).ok
    release_report = policy.check_automatic_release(current, base)
    assert release_report.ok
    assert release_report.added_migrations == ("001_safe.py",)


def test_destructive_migration_without_recovery_evidence_fails(tmp_path: Path):
    initialize_root(tmp_path)
    write_migration(
        tmp_path,
        "001_destructive.py",
        revision="001_destructive",
        down_revision=None,
        upgrade='op.drop_column("items", "legacy")',
        downgrade='op.add_column("items", sa.Column("legacy", sa.Text()))',
        safety=declaration(
            "001_destructive",
            classification="high_risk",
            previous_release_compatible=False,
            destructive_operations=["drop_column"],
        ),
    )

    assert "high_risk_recovery_missing" in issue_codes(policy.check_tree(tmp_path))


def test_destructive_migration_incorrectly_labelled_safe_fails(tmp_path: Path):
    initialize_root(tmp_path)
    write_migration(
        tmp_path,
        "001_mislabelled.py",
        revision="001_mislabelled",
        down_revision=None,
        upgrade='op.drop_table("legacy_items")',
        downgrade='op.create_table("legacy_items", sa.Column("id", sa.Integer()))',
        safety=declaration("001_mislabelled"),
    )

    codes = issue_codes(policy.check_tree(tmp_path))
    assert "destructive_marked_safe" in codes
    assert "undeclared_destructive_operation" in codes


def test_destructive_helper_called_by_upgrade_is_detected(tmp_path: Path):
    initialize_root(tmp_path)
    migration = write_migration(
        tmp_path,
        "001_helper.py",
        revision="001_helper",
        down_revision=None,
        upgrade="remove_legacy()",
        downgrade='op.add_column("items", sa.Column("legacy", sa.Text()))',
        safety=declaration("001_helper"),
    )
    source = migration.read_text(encoding="utf-8")
    migration.write_text(
        'def remove_legacy():\n    batch_op.drop_column("legacy")\n\n' + source,
        encoding="utf-8",
    )

    assert "destructive_marked_safe" in issue_codes(policy.check_tree(tmp_path))


def test_high_risk_migration_has_valid_metadata_but_automatic_release_blocks(tmp_path: Path):
    base = tmp_path / "base"
    current = tmp_path / "current"
    initialize_root(base)
    initialize_root(current)
    write_migration(
        current,
        "001_high_risk.py",
        revision="001_high_risk",
        down_revision=None,
        upgrade='op.drop_column("items", "legacy")',
        downgrade='op.add_column("items", sa.Column("legacy", sa.Text()))',
        safety=declaration(
            "001_high_risk",
            classification="high_risk",
            previous_release_compatible=False,
            destructive_operations=["drop_column"],
            requires_recovery_point=True,
            recovery_strategy="recovery_controlled_release",
        ),
    )

    assert policy.check_tree(current).ok
    release_report = policy.check_automatic_release(current, base)
    assert not release_report.ok
    assert "high_risk_automatic_release" in issue_codes(release_report)


def test_new_migration_without_declaration_fails(tmp_path: Path):
    initialize_root(tmp_path)
    write_migration(
        tmp_path,
        "001_missing.py",
        revision="001_missing",
        down_revision=None,
        upgrade='op.create_table("items", sa.Column("id", sa.Integer()))',
        downgrade='op.drop_table("items")',
    )

    assert "missing_safety_declaration" in issue_codes(policy.check_tree(tmp_path))


def test_migration_revision_fits_alembic_version_column(tmp_path: Path):
    initialize_root(tmp_path)
    write_migration(
        tmp_path,
        "001_revision_too_long.py",
        revision="001_" + "x" * 32,
        down_revision=None,
        upgrade='op.add_column("items", sa.Column("note", sa.Text(), nullable=True))',
        downgrade='op.drop_column("items", "note")',
        safety=declaration("001_" + "x" * 32),
    )

    assert "revision_too_long" in issue_codes(policy.check_tree(tmp_path))


def test_modified_frozen_migration_fails(tmp_path: Path):
    initialize_root(tmp_path)
    migration = write_migration(
        tmp_path,
        "001_historical.py",
        revision="001_historical",
        down_revision=None,
        upgrade='op.create_table("items", sa.Column("id", sa.Integer()))',
        downgrade='op.drop_table("items")',
    )
    write_baseline(
        tmp_path,
        {
            migration.name: {
                "revision": "001_historical",
                "sha256": hashlib.sha256(migration.read_bytes()).hexdigest(),
            }
        },
    )
    assert policy.check_tree(tmp_path).ok

    migration.write_text(migration.read_text(encoding="utf-8") + "# changed\n", encoding="utf-8")
    assert "historical_migration_modified" in issue_codes(policy.check_tree(tmp_path))


def test_first_baseline_deployment_requires_identical_migrations(tmp_path: Path):
    base = tmp_path / "base"
    current = tmp_path / "current"
    initialize_root(base)
    initialize_root(current)
    base_migration = write_migration(
        base,
        "001_historical.py",
        revision="001_historical",
        down_revision=None,
        upgrade='op.create_table("items", sa.Column("id", sa.Integer()))',
        downgrade='op.drop_table("items")',
    )
    current_migration = current / policy.MIGRATION_DIRECTORY / base_migration.name
    current_migration.write_bytes(base_migration.read_bytes())
    (base / policy.BASELINE_PATH).unlink()
    write_baseline(
        current,
        {
            current_migration.name: {
                "revision": "001_historical",
                "sha256": hashlib.sha256(current_migration.read_bytes()).hexdigest(),
            }
        },
    )

    assert policy.check_automatic_release(current, base).ok

    current_migration.write_text(
        current_migration.read_text(encoding="utf-8") + "# changed\n", encoding="utf-8"
    )
    write_baseline(
        current,
        {
            current_migration.name: {
                "revision": "001_historical",
                "sha256": hashlib.sha256(current_migration.read_bytes()).hexdigest(),
            }
        },
    )
    report = policy.check_automatic_release(current, base)
    assert not report.ok
    assert "unsafe_baseline_bootstrap" in issue_codes(report)


def test_invalid_migration_graph_fails(tmp_path: Path):
    initialize_root(tmp_path)
    for revision in ("root_a", "root_b"):
        write_migration(
            tmp_path,
            f"{revision}.py",
            revision=revision,
            down_revision=None,
            upgrade='op.create_table("items", sa.Column("id", sa.Integer()))',
            downgrade='op.drop_table("items")',
            safety=declaration(revision),
        )

    codes = issue_codes(policy.check_tree(tmp_path))
    assert "invalid_roots" in codes
    assert "invalid_heads" in codes


def test_deployment_checks_migrations_before_build_or_live_mutation():
    deployment = (REPOSITORY_ROOT / "infra/github-runners/deploy-commit").read_text(
        encoding="utf-8"
    )
    gate = deployment.index('"$stage_dir/scripts/check_migration_safety.py"')
    build = deployment.index("# Build the exact release before mutating the live source tree.")
    activation = deployment.rindex("rsync -a --delete")

    assert "--automatic-release" in deployment[gate:build]
    assert '"$app_dir"' in deployment[gate:build]
    assert gate < build < activation

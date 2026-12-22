from __future__ import annotations

import hashlib
import importlib
import json
import os
import re
import shutil
import subprocess
import textwrap
from pathlib import Path
from types import SimpleNamespace

import pytest
from scripts import check_migration_safety as policy

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
MISSING = object()


@pytest.mark.parametrize(
    "revision",
    [
        "059_staff_access_policy",
        "060_sales_reporting_targets",
        "061_internal_capabilities",
        "069_staff_low_stock_alerts",
        "072_promotion_approvals",
        "074_promotion_attribution",
    ],
)
def test_recovery_controlled_downgrades_preserve_migration_evidence(
    monkeypatch: pytest.MonkeyPatch, revision: str
) -> None:
    migration = importlib.import_module(f"app.migrations.versions.{revision}")
    statements: list[object] = []
    monkeypatch.setattr(migration, "op", SimpleNamespace(execute=statements.append))

    migration.downgrade()

    assert len(statements) == 1
    assert str(statements[0]).strip().upper() == "SELECT 1"


def test_low_stock_alert_upgrade_dispatches_the_frozen_evaluator_and_guard(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    migration = importlib.import_module("app.migrations.versions.069_staff_low_stock_alerts")
    statements: list[object] = []
    monkeypatch.setattr(migration, "op", SimpleNamespace(execute=statements.append))

    migration.upgrade()

    assert len(statements) == 15
    assert "CREATE OR REPLACE FUNCTION access_effective_permissions" in str(statements[0])
    assert any("CREATE TABLE staff_low_stock_alert_config" in str(item) for item in statements)
    assert "CREATE TRIGGER low_stock_delivery_terminal" in str(statements[-1])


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


def test_promotion_attribution_blocks_automatic_release_and_older_rollback(tmp_path: Path):
    previous = tmp_path / "previous"
    migrations = previous / policy.MIGRATION_DIRECTORY
    migrations.parent.mkdir(parents=True)

    def omit_newer(_directory: str, names: list[str]) -> list[str]:
        omitted = ["__pycache__"]
        for name in names:
            match = re.match(r"^(\d+)_", name)
            if match and int(match.group(1)) >= 74:
                omitted.append(name)
        return omitted

    shutil.copytree(REPOSITORY_ROOT / policy.MIGRATION_DIRECTORY, migrations, ignore=omit_newer)
    baseline = previous / policy.BASELINE_PATH
    baseline.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(REPOSITORY_ROOT / policy.BASELINE_PATH, baseline)

    release = policy.check_automatic_release(REPOSITORY_ROOT, previous)
    assert any(
        issue.code == "high_risk_automatic_release"
        and issue.path.endswith("074_promotion_attribution.py")
        for issue in release.issues
    )
    rollback = policy.check_database_revision(
        REPOSITORY_ROOT, "074_promotion_attribution", previous
    )
    assert rollback["status"] == "blocked"
    assert "rollback_incompatible_migration" in {error["code"] for error in rollback["errors"]}


DROP_REDUNDANT = 'op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_items_note")'
RECREATE_REDUNDANT = (
    'op.execute("CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_items_note ON items (note)")'
)


def test_declared_redundant_index_drop_stays_automatic(tmp_path: Path):
    base = tmp_path / "base"
    current = tmp_path / "current"
    initialize_root(base)
    initialize_root(current)
    write_migration(
        current,
        "001_index_hygiene.py",
        revision="001_index_hygiene",
        down_revision=None,
        upgrade=DROP_REDUNDANT,
        downgrade=RECREATE_REDUNDANT,
        safety={**declaration("001_index_hygiene"), "redundant_index_drops": ["ix_items_note"]},
    )

    assert policy.check_tree(current).ok
    assert policy.check_automatic_release(current, base).ok


@pytest.mark.parametrize(
    ("upgrade", "redundant_index_drops", "expected"),
    [
        # Undeclared, the drop keeps its generic destructive classification.
        (DROP_REDUNDANT, MISSING, {"destructive_marked_safe", "undeclared_destructive_operation"}),
        # Only the non-blocking form qualifies, even when declared.
        (
            'op.drop_index("ix_items_note")',
            ["ix_items_note"],
            {"destructive_marked_safe", "redundant_index_drop_missing"},
        ),
        (
            'op.execute("DROP INDEX ix_items_note")',
            ["ix_items_note"],
            {"destructive_marked_safe", "redundant_index_drop_missing"},
        ),
        (
            'op.execute("DROP INDEX CONCURRENTLY IF EXISTS ix_items_note CASCADE")',
            ["ix_items_note"],
            {"destructive_marked_safe", "redundant_index_drop_missing"},
        ),
        (DROP_REDUNDANT, ["IX_Items_Note"], {"invalid_redundant_index_drops"}),
        (DROP_REDUNDANT, ["ix_items_note", "ix_items_note"], {"invalid_redundant_index_drops"}),
    ],
)
def test_index_drop_is_automatic_only_when_declared_and_non_blocking(
    tmp_path: Path, upgrade: str, redundant_index_drops: object, expected: set[str]
):
    initialize_root(tmp_path)
    safety = declaration("001_index_drop")
    if redundant_index_drops is not MISSING:
        safety["redundant_index_drops"] = redundant_index_drops
    write_migration(
        tmp_path,
        "001_index_drop.py",
        revision="001_index_drop",
        down_revision=None,
        upgrade=upgrade,
        downgrade=RECREATE_REDUNDANT,
        safety=safety,
    )

    assert expected <= issue_codes(policy.check_tree(tmp_path))


def test_redundant_index_drop_requires_a_recreating_downgrade(tmp_path: Path):
    initialize_root(tmp_path)
    write_migration(
        tmp_path,
        "001_index_drop.py",
        revision="001_index_drop",
        down_revision=None,
        upgrade=DROP_REDUNDANT,
        downgrade='op.execute("SELECT 1")',
        safety={**declaration("001_index_drop"), "redundant_index_drops": ["ix_items_note"]},
    )

    assert "redundant_index_drop_irreversible" in issue_codes(policy.check_tree(tmp_path))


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


def test_automatic_deploy_fails_closed_during_controlled_recovery():
    deployment = (REPOSITORY_ROOT / "infra/github-runners/deploy-commit").read_text(
        encoding="utf-8"
    )
    recovery_marker = deployment.index('recovery_marker="$recovery_dir/activation-pending.json"')
    marker_block = deployment.index(
        "Automatic deployment blocked: a recovery-controlled activation is pending root review."
    )
    migration_gate = deployment.index("--automatic-release")
    build = deployment.index("# Build the exact release before mutating the live source tree.")

    assert recovery_marker < marker_block < migration_gate < build
    assert '[ -L "$recovery_marker" ]' in deployment
    assert '[ "$(stat -c \'%u\' "$recovery_marker")" != 0 ]' in deployment
    assert '[ "$(stat -c \'%a\' "$recovery_marker")" != 600 ]' in deployment


def two_releases(tmp_path: Path, *, retained_classification: str = "expand") -> tuple[Path, Path]:
    """A previous release ending at 001 and a failed release that added 002."""
    previous = tmp_path / "previous"
    failed = tmp_path / "failed"
    for root in (previous, failed):
        initialize_root(root)
        write_migration(
            root,
            "001_items.py",
            revision="001_items",
            down_revision=None,
            upgrade='op.create_table("items", sa.Column("id", sa.Integer()))',
            downgrade='op.drop_table("items")',
            safety=declaration("001_items"),
        )
    compatible = retained_classification != "high_risk"
    write_migration(
        failed,
        "002_items_note.py",
        revision="002_items_note",
        down_revision="001_items",
        upgrade='op.add_column("items", sa.Column("note", sa.Text(), nullable=True))',
        downgrade='op.drop_column("items", "note")',
        safety=declaration(
            "002_items_note",
            classification=retained_classification,
            previous_release_compatible=compatible,
            requires_recovery_point=not compatible,
            recovery_strategy="automatic" if compatible else "recovery_controlled_release",
        ),
    )
    return previous, failed


def test_release_must_contain_the_live_schema_revision_before_activation(tmp_path: Path):
    _, failed = two_releases(tmp_path)

    known = policy.check_database_revision(failed, "002_items_note")
    assert known["status"] == "passed"
    assert known["decision"] == "upgrade"
    # An empty database has no revision yet; the release's upgrade creates it.
    assert policy.check_database_revision(failed, "")["decision"] == "upgrade"

    unknown = policy.check_database_revision(failed, "003_abandoned")
    assert unknown["status"] == "blocked"
    assert [error["code"] for error in unknown["errors"]] == ["unknown_database_revision"]
    malformed = policy.check_database_revision(failed, "001_items\n002_items_note")
    assert [error["code"] for error in malformed["errors"]] == ["invalid_database_revision"]


def test_rollback_keeps_a_compatible_forward_schema_instead_of_reupgrading(tmp_path: Path):
    previous, failed = two_releases(tmp_path)

    unchanged = policy.check_database_revision(failed, "001_items", previous)
    assert unchanged["decision"] == "upgrade"
    assert unchanged["retainedMigrations"] == []

    forward = policy.check_database_revision(failed, "002_items_note", previous)
    assert forward["status"] == "passed"
    assert forward["mode"] == "rollback-schema"
    assert forward["decision"] == "retain"
    assert forward["retainedMigrations"] == ["002_items_note.py"]


def test_rollback_refuses_incompatible_unknown_or_unrelated_schemas(tmp_path: Path):
    previous, failed = two_releases(tmp_path, retained_classification="high_risk")
    incompatible = policy.check_database_revision(failed, "002_items_note", previous)
    assert incompatible["status"] == "blocked"
    assert incompatible["decision"] is None
    assert [error["code"] for error in incompatible["errors"]] == [
        "rollback_incompatible_migration"
    ]

    unknown = policy.check_database_revision(failed, "003_elsewhere", previous)
    assert [error["code"] for error in unknown["errors"]] == ["unknown_database_revision"]

    unrelated_root = tmp_path / "unrelated"
    initialize_root(unrelated_root)
    write_migration(
        unrelated_root,
        "001_other.py",
        revision="001_other",
        down_revision=None,
        upgrade='op.create_table("other", sa.Column("id", sa.Integer()))',
        downgrade='op.drop_table("other")',
        safety=declaration("001_other"),
    )
    unrelated = policy.check_database_revision(unrelated_root, "001_other", previous)
    assert [error["code"] for error in unrelated["errors"]] == ["rollback_unrelated_revision"]


def _deploy_function(deployment: str, name: str) -> str:
    match = re.search(rf"^{name}\(\) \{{\n.*?^\}}", deployment, re.MULTILINE | re.DOTALL)
    assert match is not None, name
    return match.group(0)


@pytest.mark.parametrize(
    ("database_revision", "health_exit", "expected_exit", "expects_override", "expects_up"),
    [
        ("001_items", 0, 0, False, True),
        ("002_items_note", 0, 0, True, True),
        ("003_elsewhere", 0, 1, False, False),
        ("002_items_note", 1, 1, True, True),
    ],
)
def test_restore_previous_release_starts_on_the_retained_schema_or_fails_loudly(
    tmp_path: Path,
    database_revision: str,
    health_exit: int,
    expected_exit: int,
    expects_override: bool,
    expects_up: bool,
):
    deployment = (REPOSITORY_ROOT / "infra/github-runners/deploy-commit").read_text(
        encoding="utf-8"
    )
    previous, failed = two_releases(tmp_path)
    app_dir, stage_dir = tmp_path / "app", tmp_path / "stage"
    shutil.copytree(previous, app_dir)
    shutil.copytree(failed, stage_dir)
    (stage_dir / "scripts").mkdir()
    shutil.copy(REPOSITORY_ROOT / "scripts/check_migration_safety.py", stage_dir / "scripts")
    (app_dir / ".release.env").write_text("RELEASE_SHA=previous\n", encoding="utf-8")
    compose_log = tmp_path / "compose.log"
    functions = "\n".join(
        _deploy_function(deployment, name)
        for name in (
            "current_schema_revision",
            "write_retained_schema_override",
            "restore_previous_release",
        )
    )
    harness = (
        'app_dir="$TEST_APP_DIR"\nstage_dir="$TEST_STAGE_DIR"\nrollback_dir="$TEST_APP_DIR"\n'
        "rsync() { :; }\n"
        "export RELEASE_SHA=candidate DEPLOYMENT_GENERATION=attempt DEPLOYED_AT=now\n"
        'compose() { test -z "$RELEASE_SHA$DEPLOYMENT_GENERATION$DEPLOYED_AT" || exit 97; '
        'printf "%s\\n" "$*" >> "$COMPOSE_LOG"; case "$*" in '
        '*"IS NOT NULL"*) echo t;; *"FROM alembic_version"*) '
        'printf "%s\\n" "$DATABASE_REVISION";; esac; }\n'
        'wait_for_release_health() { return "$HEALTH_EXIT"; }\n'
        + functions
        + "\nrestore_previous_release\n"
    )
    result = subprocess.run(
        ["bash", "-c", harness],
        env={
            **os.environ,
            "TEST_APP_DIR": str(app_dir),
            "TEST_STAGE_DIR": str(stage_dir),
            "COMPOSE_LOG": str(compose_log),
            "DATABASE_REVISION": database_revision,
            "HEALTH_EXIT": str(health_exit),
        },
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )

    calls = compose_log.read_text(encoding="utf-8").splitlines()
    up_calls = [call for call in calls if " up -d " in f" {call} "]
    override = stage_dir / "rollback-retained-schema.compose.yml"
    assert result.returncode == expected_exit, result.stderr
    assert bool(up_calls) == expects_up
    assert override.exists() == expects_override
    if expects_override:
        assert up_calls == [
            f"-f {override} --profile observability up -d --no-build --force-recreate"
        ]
        content = override.read_text(encoding="utf-8")
        assert content.startswith("services:\n  migrate:\n    command:\n")
        assert database_revision in content
    elif expects_up:
        assert up_calls == ["--profile observability up -d --no-build --force-recreate"]
    restored = "Previous release restored" in result.stderr
    assert restored == (expected_exit == 0)
    if not expects_up:
        assert "Rollback refused" in result.stderr


def test_deployment_requires_the_release_to_contain_the_live_schema_before_build():
    deployment = (REPOSITORY_ROOT / "infra/github-runners/deploy-commit").read_text(
        encoding="utf-8"
    )
    automatic = deployment.index("--automatic-release")
    preflight = deployment.index('--database-revision "$live_schema_revision"')
    build = deployment.index("# Build the exact release before mutating the live source tree.")

    assert automatic < preflight < build

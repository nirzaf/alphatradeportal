"""Offline mirror DDL contracts. No database, SSH, Docker or credentials."""

from __future__ import annotations

import ast
import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest
import sqlalchemy as sa

SCRIPT = Path(__file__).parents[2] / "scripts/neon_mirror_schema_forward.py"
SPEC = importlib.util.spec_from_file_location("neon_mirror_schema_forward", SCRIPT)
assert SPEC and SPEC.loader
forward = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(forward)


@pytest.fixture
def plan():
    return forward.generate()


def test_offline_ddl_keeps_canonical_schema_without_seed_or_version_writes(plan):
    ddl = plan["ddl"]
    outside_functions = re.sub(r"\$\$.*?\$\$", "$$body$$", ddl, flags=re.S)
    assert not re.search(
        r"\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|setval)\b",
        outside_functions.replace("ON DELETE RESTRICT", "").replace(
            "BEFORE INSERT OR UPDATE OF", ""
        ),
        re.I,
    )
    assert "alembic_version" not in ddl
    assert sorted(re.findall(r"CREATE TABLE (\w+)", ddl)) == forward.NEW_TABLES
    assert "CONSTRAINT pk_access_roles PRIMARY KEY (id)" in ddl
    assert "CONSTRAINT ck_portal_users_user_access_version CHECK (access_version > 0)" in ddl
    assert "access_version INTEGER DEFAULT '1' NOT NULL" in ddl
    assert "CREATE UNIQUE INDEX ux_auth_audit_session_operation" in ddl
    assert "sales_attribution_source VARCHAR(20) NOT NULL DEFAULT 'legacy_unknown'" in ddl
    assert plan["omittedSeedCalls"] == 33
    assert plan["omittedDmlByRevision"] == {
        "058_explicit_fulfillment": 1,
        "059_staff_access_policy": 32,
        "060_sales_reporting_targets": 0,
    }
    assert plan["ddlSha256"] == forward.sha256(ddl.encode())
    assert not plan["writesDatabase"] and not plan["writesApproval"]


def test_all_raw_statements_and_function_bodies_are_emitted_unchanged(plan):
    for revision in forward.REVISIONS:
        tree = ast.parse(
            (forward.ROOT / "backend/app/migrations/versions" / (revision + ".py")).read_text()
        )
        upgrade = next(
            n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "upgrade"
        )
        for node in ast.walk(upgrade):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and isinstance(node.func.value, ast.Name)
                and node.func.value.id == "op"
                and node.func.attr == "execute"
            ):
                sql = ast.literal_eval(node.args[0].args[0])
                if revision == "058_explicit_fulfillment":
                    assert sql not in plan["ddl"]
                else:
                    assert sql.strip().rstrip(";") in plan["ddl"]
    assert plan["ddl"].index("CREATE FUNCTION access_effective_permissions") < plan["ddl"].index(
        "CREATE OR REPLACE FUNCTION access_effective_permissions"
    )
    assert '"sales.adjustments.manage"' in plan["ddl"]


@pytest.mark.parametrize(
    "statement",
    [
        "SELECT 1",
        "UPDATE orders SET id=1",
        "CREATE TABLE evil(id int)",
        "CREATE TABLE sales_targets(id int); DROP TABLE orders",
    ],
)
def test_unknown_raw_sql_rejected_even_if_it_looks_like_ddl(statement):
    proxy = forward.DdlProxy(None)
    with pytest.raises(forward.ContractError, match="unreviewed_raw_ddl"):
        proxy.execute(sa.text(statement))


@pytest.mark.parametrize("operation", ["drop_table", "bulk_insert", "alter_column", "rename_table"])
def test_unknown_alembic_operations_rejected(operation):
    with pytest.raises(forward.ContractError, match="unreviewed_alembic_operation"):
        getattr(forward.DdlProxy(None), operation)


def test_seed_noop_rejects_new_or_changed_dml():
    seed = forward.SeedNoop()
    with pytest.raises(forward.ContractError, match="unreviewed_seed_statement"):
        seed.execute(sa.text("UPDATE portal_users SET access_role_id=1"))
    assert seed.count == 0


def test_058_column_is_canonical_first_and_backfill_is_omitted(plan):
    expected = "ALTER TABLE order_items ADD COLUMN fulfilled_quantity_explicit BOOLEAN DEFAULT false NOT NULL;"
    assert expected in plan["ddl"]
    assert plan["ddl"].index(expected) < plan["ddl"].index("CREATE TABLE access_roles")
    assert plan["fromSchema"] == "057_index_hygiene"
    already_058 = forward.generate(from_schema="058")
    assert "fulfilled_quantity_explicit" not in already_058["ddl"]
    assert already_058["omittedSeedCalls"] == 32


def test_058_offline_inspector_is_bounded():
    bind = forward.SeedNoop()
    adapter = forward.Offline058SqlAlchemy(bind)
    assert adapter.inspect(bind).get_columns("order_items") == []
    with pytest.raises(forward.ContractError, match="unexpected_inspection_bind"):
        adapter.inspect(object())
    with pytest.raises(forward.ContractError, match="unexpected_inspection_table"):
        adapter.inspect(bind).get_columns("portal_users")


def test_unknown_start_schema_is_rejected():
    with pytest.raises(forward.ContractError, match="unsupported_start_schema"):
        forward.generate(from_schema="056")


def test_changed_migration_rejected_before_execution(tmp_path):
    folder = tmp_path / "backend/app/migrations/versions"
    folder.mkdir(parents=True)
    revision = next(iter(forward.REVISIONS))
    (folder / (revision + ".py")).write_text("raise RuntimeError('must never execute')")
    with pytest.raises(forward.ContractError, match="migration_source_changed"):
        forward.generate(tmp_path)


def evidence():
    return {
        **dict.fromkeys(forward.EVIDENCE_HASHES, "a" * 64),
        "sourceSystemId": "12345",
        "sourceDatabase": "source_db",
        "targetHost": "target.example.test",
        "targetDatabase": "mirror_db",
        "targetUser": "mirror_owner",
    }


@pytest.mark.parametrize("key", sorted(forward.EVIDENCE_HASHES | forward.EVIDENCE_IDENTITIES))
def test_contract_changes_with_every_observation_or_identity(plan, key):
    before = evidence()
    after = dict(before)
    after[key] = "b" * 64 if key in forward.EVIDENCE_HASHES else "different"
    assert (
        forward.bind_evidence(plan, before)["reviewContractSha256"]
        != forward.bind_evidence(plan, after)["reviewContractSha256"]
    )
    bound = forward.bind_evidence(plan, before)
    assert bound["reviewEvidence"]["sourceDumpSha256"] == before["sourceDumpSha256"]
    assert not bound["writesApproval"]


def test_config_or_dsn_cannot_be_echoed_as_evidence(plan):
    value = evidence()
    value["password"] = "sensitive"
    with pytest.raises(forward.ContractError, match="invalid_evidence_fields"):
        forward.bind_evidence(plan, value)
    value = evidence()
    value["targetHost"] = "postgres://user:sensitive@target/db"
    with pytest.raises(forward.ContractError, match="invalid_evidence_value"):
        forward.bind_evidence(plan, value)


def test_cli_rejects_duplicate_fields_without_echoing_content(tmp_path):
    path = tmp_path / "evidence.json"
    path.write_text('{"password":"sensitive","password":"other"}')
    result = subprocess.run(
        [sys.executable, str(SCRIPT), "--evidence", str(path)], text=True, capture_output=True
    )
    assert result.returncode == 1
    assert result.stdout == ""
    assert result.stderr.strip() == "duplicate_evidence_field"


def test_cli_default_is_an_offline_plan():
    result = subprocess.run(
        [sys.executable, str(SCRIPT)], text=True, capture_output=True, check=True
    )
    assert json.loads(result.stdout)["requiresParentInitialCopy"] is True

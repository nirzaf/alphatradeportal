#!/usr/bin/env python3
"""Offline, review-only mirror DDL for 057 -> 058 -> 059 -> 060. Never connects/applies.

Contract: default target shape is 057, lacking the 058 explicit-quantity column.
Use --from-schema 058 only after verifying that prerequisite's complete shape.
The replicated alembic_version row may lag. Never stamp it merely to bypass
drift. Rehearse this DDL against an isolated target catalog before any apply.
The five new tables MUST remain empty until initial subscription table copy.

The parent owns fencing, source migrations, SELECT grants for new published
tables, explicit publication expansion, REFRESH PUBLICATION (copy_data=true),
bounded initial-copy activation and schema approval. Existing subscribed tables
are not recopied. REFRESH requires ENABLE first and cannot run in a transaction.
Keep writers fenced and cleanup armed throughout ENABLE/REFRESH/copy. Runtime preflight
rejects unready tables, so its normal cycle cannot perform initial table copy.
After all tables are ready, disable workers, validate the original slot/WAL,
compare full catalogs AND standalone function definitions, and explicitly review
new digests. Retain the old dump digest as import provenance and retain this
forward plan separately; never relabel the old dump as the new schema artifact.
Sequences are not replicated. The target remains a query-only mirror.

--evidence accepts ONLY nonsecret digests/identities, never runtime config/DSNs.
It binds a review plan to observed and rehearsed catalogs; it is NOT approval
and does not produce or rewrite the runtime's schema-baseline.json.
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import io
import json
import re
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy.sql.elements import TextClause

ROOT = Path(__file__).resolve().parents[1]
REVISIONS = {
    "058_explicit_fulfillment": "5fa6eb94ab6b5dda11f8da0a4dc013d411e0158e2704db12c5e99f136b84d082",
    "059_staff_access_policy": "ef64a120ed8b18325b0ba0b48b0cb8f7db67831ec969e670fb7f7d6d41dc1ce4",
    "060_sales_reporting_targets": "4faab4c5ae3ccc0fe933134f0283a41c8845a8effe0f3c584cb46e492045d517",
}
# Exact reviewed raw DDL, including complete function bodies. No SQL-prefix
# allowlist: new SQL or migration edits require a fresh source review.
RAW_DDL_HASHES = {
    "d5c991e085980733c02d3e87f3294a610124e3cab31ec9dbd51593b269b698e7",
    "0f54a80f4ccae4f5952a9f9672b0d8c2bf251ee64abdee3b743611790929f3ef",
    "8a115057d8d70a6c0576032680501f5e038850abbc6f5650331953ccdbbe1839",
    "efbdd1a620be6642caba2a946cc8da72fedc406cb72600ec418221aeefbf0e6d",
    "4235e952708a7b8097f737831401d50f64a074c9bc1c7f3f4e4d22e2281ac799",
    "d025d655e44379683495a775b611eb7f291c14b0496effb0c4defb60bc95e026",
    "2d55535bde4ecbb8d3217e7ae7ba7ddf2d74ba3384846e057546d2537d9ad742",
    "f21034b04a460e7647f7e26b88bb925946bff0b16d9e7db68a399bc72488a578",
    "3a9201d2f6a9b5363e1c34f97a5a7c289614860789d373918ac021e37ee3b67c",
}
SEED_SQL = {
    "UPDATE order_items SET fulfilled_quantity_explicit = TRUE WHERE fulfilled_quantity > 0",
    "INSERT INTO access_roles (key,name,normalized_name,description,base_role,is_system) VALUES (:key,:name,:normalized,:description,:base,true) RETURNING id",
    "INSERT INTO access_role_permissions (access_role_id,permission_code) VALUES (:role,:code)",
    "UPDATE portal_users SET access_role_id=:role WHERE role=:persona",
}
NEW_TABLES = sorted(
    [
        "access_roles",
        "access_role_permissions",
        "user_permission_overrides",
        "sales_targets",
        "sales_performance_adjustments",
    ]
)
ACTIVATION_PLAN = [
    "Parent pauses scheduling, waits for an active cycle without killing it, then verifies disabled subscription, zero workers and inactive original slot.",
    "Parent fences all application writers and reaches verified source 060 before any Neon mutation; retain the fence through initial sync.",
    "Rehearse target 057->058->059->060 DDL and review complete catalogs, standalone functions and existing index differences; do not seed/backfill/stamp target.",
    "Apply only reviewed target schema DDL and separately reviewed additive audit indexes; verify all five new target tables are empty and previously unsubscribed.",
    "Grant publisher SELECT only on the five new source tables to the existing replication role; do not grant all-public-table access or alter default privileges.",
    "Add only those five source tables to the existing explicit publication; verify its complete 53-table set and the original 48 ready subscription relations.",
    "Acquire the runtime exclusion lock and arm bounded failure/timeout cleanup; recheck slot identity, inactive/reserved status, retained/max WAL and safe/minimum WAL bytes.",
    "Manually ENABLE the existing subscription, then REFRESH PUBLICATION WITH (copy_data=true) outside a transaction; the original 48 subscribed tables must not be recopied.",
    "While writers remain fenced, monitor bounded copy of only the five new tables, 53 ready relations, original-slot replay through a recorded source WAL cutoff, and source/target data verification including 058/059 backfills.",
    "DISABLE and wait for zero workers/inactive original slot; compare complete post-sync catalogs and standalone functions, preserving reviewed endpoint-specific index/rendering differences.",
    "Only after verified schema shape and data copy consider any target version stamp under existing rules; prefer replicated alembic_version=060 and never stamp to bypass drift.",
    "Explicitly approve new source/target catalog digests and keep original dump provenance plus forward artifact hashes; then verify a normal runtime cycle/health before parent resumes writers and scheduling.",
]


def sha256(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def digest(value: object) -> str:
    return sha256(
        json.dumps(
            value, sort_keys=True, separators=(",", ":"), allow_nan=False
        ).encode()
    )


class ContractError(Exception):
    """Only static error codes are exposed by the CLI."""


class SeedNoop:
    def __init__(self):
        self.count = 0

    def execute(self, statement, parameters=None):
        if not isinstance(statement, TextClause) or statement.text not in SEED_SQL:
            raise ContractError("unreviewed_seed_statement")
        self.count += 1
        # Synthetic ID is used only as a bind parameter to other no-op seeds.
        return SimpleNamespace(scalar_one=lambda: 1)


class DdlProxy:
    def __init__(self, operations, output=None):
        self.operations = operations
        self.output = output
        self.seed = SeedNoop()
        self.raw_seen = set()

    def get_bind(self):
        return self.seed

    def execute(self, statement):
        if not isinstance(statement, TextClause):
            raise ContractError("unreviewed_raw_ddl")
        if statement.text in SEED_SQL:
            self.seed.execute(statement)
            return
        fingerprint = sha256(statement.text.encode())
        if fingerprint not in RAW_DDL_HASHES:
            raise ContractError("unreviewed_raw_ddl")
        self.raw_seen.add(fingerprint)
        # These are frozen raw SQL literals, not templates. Preserve function
        # bodies and SQL exactly, avoiding compiler bind/whitespace rewriting.
        if self.output is None:
            raise ContractError("offline_output_required")
        self.output.write(statement.text.strip().rstrip(";") + ";\n\n")

    def __getattr__(self, name):
        if name not in {
            "create_table",
            "add_column",
            "create_foreign_key",
            "create_check_constraint",
            "create_index",
        }:
            raise ContractError("unreviewed_alembic_operation")
        return getattr(self.operations, name)


class Offline058SqlAlchemy:
    """Exercise pinned 058's missing-column branch without inspecting a database."""

    def __init__(self, bind):
        self.bind = bind

    def inspect(self, bind):
        if bind is not self.bind:
            raise ContractError("unexpected_inspection_bind")

        def get_columns(table):
            if table != "order_items":
                raise ContractError("unexpected_inspection_table")
            return []

        return SimpleNamespace(get_columns=get_columns)

    def __getattr__(self, name):
        return getattr(sa, name)


def naming_convention(root: Path):
    # Read only the literal convention; importing database.py constructs an engine
    # and loads application settings. Use the same convention as Alembic env.py.
    tree = ast.parse((root / "backend/app/platform/database/database.py").read_text())
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "convention"
            for target in node.targets
        ):
            return ast.literal_eval(node.value)
    raise ContractError("missing_naming_convention")


def generate(root: Path = ROOT, from_schema: str = "057") -> dict:
    if from_schema not in {"057", "058"}:
        raise ContractError("unsupported_start_schema")
    sources = {}
    for revision, expected in REVISIONS.items():
        contents = (
            root / "backend/app/migrations/versions" / (revision + ".py")
        ).read_bytes()
        if sha256(contents) != expected:
            raise ContractError("migration_source_changed")
        sources[revision] = contents
    output = io.StringIO()
    convention = naming_convention(root)
    context = MigrationContext.configure(
        dialect_name="postgresql",
        opts={
            "as_sql": True,
            "output_buffer": output,
            "target_metadata": sa.MetaData(naming_convention=convention),
        },
    )
    proxy = DdlProxy(Operations(context), output)
    previous = (
        "057_index_hygiene" if from_schema == "057" else "058_explicit_fulfillment"
    )
    omitted = {}
    for revision, contents in sources.items():
        if from_schema == "058" and revision == "058_explicit_fulfillment":
            continue
        namespace: dict[str, Any] = {"__name__": "mirror_offline_migration"}
        exec(compile(contents, revision, "exec"), namespace)
        if namespace["revision"] != revision or namespace["down_revision"] != previous:
            raise ContractError("migration_chain_changed")
        namespace["op"] = proxy
        if revision == "058_explicit_fulfillment":
            namespace["sa"] = Offline058SqlAlchemy(proxy.seed)
        before_count = proxy.seed.count
        namespace["upgrade"]()
        omitted[revision] = proxy.seed.count - before_count
        previous = revision
    if proxy.raw_seen != RAW_DDL_HASHES or proxy.seed.count != (
        33 if from_schema == "057" else 32
    ):
        raise ContractError("migration_operation_count_changed")
    ddl = "SET search_path=public,pg_catalog;\n" + output.getvalue()
    return {
        "version": 1,
        "mode": "review_only",
        "fromSchema": "057_index_hygiene"
        if from_schema == "057"
        else "058_explicit_fulfillment",
        "toSchema": previous,
        "migrationSha256": dict(REVISIONS),
        "namingConventionSha256": digest(convention),
        "ddlSha256": sha256(ddl.encode()),
        "ddl": ddl,
        "omittedSeedCalls": proxy.seed.count,
        "omittedDmlByRevision": omitted,
        "newEmptyTables": NEW_TABLES,
        "writesDatabase": False,
        "writesApproval": False,
        "requiresIsolatedCatalogRehearsal": True,
        "requiresStandaloneFunctionComparison": True,
        "requiresParentInitialCopy": True,
        "sequencesReplicated": False,
        "activationPlan": list(ACTIVATION_PLAN),
    }


EVIDENCE_HASHES = {
    "priorApprovalSha256",
    "sourceDumpSha256",
    "observedSourceCatalogSha256",
    "observedTargetCatalogSha256",
    "rehearsedSourceCatalogSha256",
    "rehearsedTargetCatalogSha256",
    "observedSourceFunctionDefinitionsSha256",
    "observedTargetFunctionDefinitionsSha256",
    "rehearsedSourceFunctionDefinitionsSha256",
    "rehearsedTargetFunctionDefinitionsSha256",
}
EVIDENCE_IDENTITIES = {
    "sourceSystemId",
    "sourceDatabase",
    "targetHost",
    "targetDatabase",
    "targetUser",
}


def bind_evidence(plan: dict, evidence: dict) -> dict:
    # Reject extra fields rather than accidentally echoing a protected config.
    if evidence.keys() != EVIDENCE_HASHES | EVIDENCE_IDENTITIES:
        raise ContractError("invalid_evidence_fields")
    for key, value in evidence.items():
        pattern = (
            r"[a-f0-9]{64}" if key in EVIDENCE_HASHES else r"[a-zA-Z0-9_.-]{1,253}"
        )
        if not isinstance(value, str) or not re.fullmatch(pattern, value):
            raise ContractError("invalid_evidence_value")
    bound = {**plan, "reviewEvidence": dict(evidence)}
    return {**bound, "reviewContractSha256": digest(bound)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--from-schema", choices=("057", "058"), default="057")
    parser.add_argument(
        "--emit-ddl", action="store_true", help="Print offline SQL only"
    )
    parser.add_argument(
        "--evidence", type=Path, help="Bind nonsecret rehearsal evidence JSON"
    )
    args = parser.parse_args()
    if args.emit_ddl and args.evidence:
        parser.error("choose SQL output or an evidence-bound review plan")
    try:
        plan = generate(from_schema=args.from_schema)
        if args.evidence:

            def unique(pairs):
                result = {}
                for key, value in pairs:
                    if key in result:
                        raise ContractError("duplicate_evidence_field")
                    result[key] = value
                return result

            evidence = json.loads(args.evidence.read_text(), object_pairs_hook=unique)
            if not isinstance(evidence, dict):
                raise ContractError("invalid_evidence_fields")
            plan = bind_evidence(plan, evidence)
        print(plan["ddl"] if args.emit_ddl else json.dumps(plan, sort_keys=True))
        return 0
    except Exception as error:
        print(
            str(error) if isinstance(error, ContractError) else "offline_plan_failed",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())

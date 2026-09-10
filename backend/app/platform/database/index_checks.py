"""Read-only verification for queue indexes installed by catalog migrations."""

from __future__ import annotations

import asyncio
import json
import os
import re
import sys
from dataclasses import dataclass
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine


@dataclass(frozen=True)
class ExpectedIndex:
    name: str
    table: str
    key_parts: tuple[str, ...]
    predicate: str | None
    unique: bool


# These are the finite queue-index definitions created by migrations 039 and
# 045. Keep this checker read-only: a missing or invalid index is a release
# signal, never an invitation to repair a live database automatically.
EXPECTED_QUEUE_INDEXES: tuple[ExpectedIndex, ...] = (
    ExpectedIndex(
        "ix_email_outbox_due",
        "email_outbox",
        ("next_attempt_at", "created_at", "id"),
        "status = 'pending' AND retry_count < 5",
        False,
    ),
    ExpectedIndex(
        "ix_sms_outbox_due",
        "sms_outbox",
        ("next_attempt_at", "created_at", "id"),
        "status = 'pending' AND retry_count < 5",
        False,
    ),
    ExpectedIndex(
        "ux_product_image_jobs_active_enhancement",
        "product_image_jobs",
        ("enhancement_id",),
        "status IN ('queued', 'processing', 'provider_pending')",
        True,
    ),
    ExpectedIndex(
        "ux_media_asset_jobs_active_asset",
        "media_asset_jobs",
        ("media_asset_id",),
        "status IN ('queued', 'processing', 'provider_pending')",
        True,
    ),
    ExpectedIndex(
        "ux_media_asset_jobs_idempotency",
        "media_asset_jobs",
        ("idempotency_key",),
        "idempotency_key IS NOT NULL",
        True,
    ),
    ExpectedIndex(
        "ix_product_image_jobs_claimable",
        "product_image_jobs",
        ("available_at", "id"),
        "status IN ('queued', 'processing', 'provider_pending')",
        False,
    ),
    ExpectedIndex(
        "ix_media_asset_jobs_claimable",
        "media_asset_jobs",
        ("available_at", "id"),
        "status IN ('queued', 'processing', 'provider_pending')",
        False,
    ),
)

INDEX_QUERY = """
SELECT
    index_namespace.nspname AS index_schema,
    index_class.relname AS index_name,
    table_namespace.nspname AS table_schema,
    table_class.relname AS table_name,
    index_data.indisunique AS is_unique,
    index_data.indisvalid AS is_valid,
    index_data.indisready AS is_ready,
    index_data.indpred IS NOT NULL AS is_partial,
    index_data.indpred AS _predicate_marker,
    pg_get_expr(index_data.indpred, index_data.indrelid, true) AS predicate,
    key_parts.parts AS key_parts
FROM pg_class AS index_class
JOIN pg_namespace AS index_namespace ON index_namespace.oid = index_class.relnamespace
JOIN pg_index AS index_data ON index_data.indexrelid = index_class.oid
JOIN pg_class AS table_class ON table_class.oid = index_data.indrelid
JOIN pg_namespace AS table_namespace ON table_namespace.oid = table_class.relnamespace
LEFT JOIN LATERAL (
    SELECT array_agg(
        pg_get_indexdef(index_data.indexrelid, positions.position, true)
        ORDER BY positions.position
    ) AS parts
    FROM generate_series(1, index_data.indnkeyatts) AS positions(position)
) AS key_parts ON TRUE
WHERE index_namespace.nspname = 'public'
  AND index_class.relkind = 'i'
"""


def _normalize_expression(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.strip().lower()
    normalized = re.sub(r'"([a-z_][a-z0-9_]*)"', r"\1", normalized)
    normalized = re.sub(
        r"::(?:character varying|timestamp with(?:out)? time zone|double precision)(?:\[\])?",
        "",
        normalized,
    )
    normalized = re.sub(r"::[a-z_][a-z0-9_]*(?:\[\])?", "", normalized)
    normalized = re.sub(r"\s+", "", normalized)
    normalized = normalized.replace("(", "").replace(")", "")
    return normalized


def _predicate_matches(actual: str | None, expected: str | None) -> bool:
    actual_normalized = _normalize_expression(actual)
    expected_normalized = _normalize_expression(expected)
    if actual_normalized == expected_normalized:
        return True
    if expected_normalized == "statusin'queued','processing','provider_pending'":
        return actual_normalized in {
            expected_normalized,
            "status=any(array['queued','processing','provider_pending'])",
            "status=anyarray['queued','processing','provider_pending']",
        }
    return False


def verify_index_rows(rows: list[dict[str, Any]]) -> list[str]:
    actual = {
        (row.get("index_schema"), row.get("index_name")): row
        for row in rows
        if row.get("index_schema") == "public"
    }
    errors: list[str] = []
    for expected in EXPECTED_QUEUE_INDEXES:
        row = actual.get(("public", expected.name))
        if row is None:
            errors.append(f"missing public.{expected.name}")
            continue
        if row.get("table_schema") != "public" or row.get("table_name") != expected.table:
            errors.append(
                f"{expected.name}: expected public.{expected.table}, got "
                f"{row.get('table_schema')}.{row.get('table_name')}"
            )
        actual_keys = tuple(_normalize_expression(part) for part in (row.get("key_parts") or []))
        expected_keys = tuple(_normalize_expression(part) for part in expected.key_parts)
        if actual_keys != expected_keys:
            errors.append(f"{expected.name}: key definition mismatch")
        if not _predicate_matches(row.get("predicate"), expected.predicate):
            errors.append(f"{expected.name}: predicate mismatch")
        if bool(row.get("is_unique")) != expected.unique:
            errors.append(f"{expected.name}: uniqueness mismatch")
        if not bool(row.get("is_valid")):
            errors.append(f"{expected.name}: index is not valid")
        if not bool(row.get("is_ready")):
            errors.append(f"{expected.name}: index is not ready")
    return errors


async def check_database(database_url: str) -> list[str]:
    engine = create_async_engine(database_url, pool_pre_ping=True)
    try:
        async with engine.connect() as connection:
            result = await connection.execute(text(INDEX_QUERY))
            rows = [dict(row) for row in result.mappings().all()]
        return verify_index_rows(rows)
    finally:
        await engine.dispose()


def main() -> int:
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        print("INDEX_CHECK_FAILED: DATABASE_URL is required", file=sys.stderr)
        return 1
    errors = asyncio.run(check_database(database_url))
    if errors:
        print(json.dumps({"status": "failed", "errors": errors}, sort_keys=True))
        return 1
    print(
        json.dumps(
            {
                "status": "passed",
                "checked": [f"public.{item.name}" for item in EXPECTED_QUEUE_INDEXES],
            },
            sort_keys=True,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

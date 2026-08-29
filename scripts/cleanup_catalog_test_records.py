#!/usr/bin/env python3
"""Safely archive known catalog test records.

The default mode is a read-only dry run. Only the explicit ``--apply`` mode
archives exact-name matches, and production additionally requires
``--allow-production``. Records are archived by setting ``active = false``;
no rows or objects are deleted.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from typing import Any

import asyncpg


TARGET_NAMES = (
    "Testing",
    "Bottle",
    "Headphone",
    "Biscuit",
    "Table Clock",
    "Pure Coconut Oil",
)


def database_url() -> str:
    value = os.environ.get("DATABASE_URL", "").strip()
    if not value:
        raise SystemExit("ERROR: DATABASE_URL is required")
    return value.replace("postgresql+asyncpg://", "postgresql://", 1)


async def find_targets(conn: asyncpg.Connection) -> list[dict[str, Any]]:
    rows = await conn.fetch(
        """
        SELECT p.id, p.sku, p.name, p.category, p.active,
               COUNT(DISTINCT oi.order_id)::int AS order_reference_count
        FROM products p
        LEFT JOIN order_items oi ON oi.product_id = p.id
        WHERE lower(p.name) = ANY($1::text[])
        GROUP BY p.id, p.sku, p.name, p.category, p.active
        ORDER BY p.id
        """,
        [name.lower() for name in TARGET_NAMES],
    )
    return [dict(row) for row in rows]


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--apply", action="store_true", help="Archive exact-name matches"
    )
    parser.add_argument(
        "--allow-production",
        action="store_true",
        help="Required with --apply in production",
    )
    args = parser.parse_args()
    environment = os.environ.get("ENVIRONMENT", "development").strip().lower()
    if args.apply and environment == "production" and not args.allow_production:
        print("Refusing production apply without --allow-production", file=sys.stderr)
        return 2

    conn = await asyncpg.connect(database_url())
    try:
        targets = await find_targets(conn)
        report: dict[str, Any] = {
            "mode": "apply" if args.apply else "dry_run",
            "environment": environment,
            "targetNames": list(TARGET_NAMES),
            "matches": targets,
            "archived": 0,
        }
        if args.apply and targets:
            ids = [int(target["id"]) for target in targets if target["active"]]
            if ids:
                result = await conn.execute(
                    "UPDATE products SET active = false, updated_at = NOW() WHERE id = ANY($1::bigint[]) AND active = true",
                    ids,
                )
                report["archived"] = int(result.split()[-1])
        print(json.dumps(report, indent=2, default=str))
        return 0
    finally:
        await conn.close()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))

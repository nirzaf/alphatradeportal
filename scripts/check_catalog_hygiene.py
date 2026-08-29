#!/usr/bin/env python3
"""Report catalog data-quality issues without exposing credentials or URLs."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
from collections.abc import Iterable
from typing import Any

import asyncpg


SUSPICIOUS_NAME = re.compile(
    r"(?:^|\s)(?:test|testing|fixture|demo|staging)(?:$|\s)|pure coconut oil", re.I
)


def database_url() -> str:
    value = os.environ.get("DATABASE_URL", "").strip()
    if not value:
        raise SystemExit("ERROR: DATABASE_URL is required")
    return value.replace("postgresql+asyncpg://", "postgresql://", 1)


async def rows(conn: asyncpg.Connection, query: str) -> list[dict[str, Any]]:
    return [dict(row) for row in await conn.fetch(query)]


def compact(items: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {key: value for key, value in item.items() if value is not None}
        for item in items
    ]


async def collect(conn: asyncpg.Connection) -> dict[str, Any]:
    return {
        "emptyActiveCategories": await rows(
            conn,
            """
            SELECT c.id, c.name
            FROM product_categories c
            LEFT JOIN products p ON p.category = c.name AND p.active = true
            WHERE c.active = true
            GROUP BY c.id, c.name
            HAVING COUNT(p.id) = 0
            ORDER BY c.sort_order, c.name
            """,
        ),
        "suspiciousNames": [
            item
            for item in await rows(
                conn, "SELECT id, sku, name, category, active FROM products ORDER BY id"
            )
            if SUSPICIOUS_NAME.search(str(item.get("name", "")))
        ],
        "missingImages": await rows(
            conn,
            """
            SELECT p.id, p.sku, p.name, p.category
            FROM products p
            WHERE p.active = true
              AND (p.image_url IS NULL AND NOT EXISTS (
                SELECT 1 FROM product_images pi WHERE pi.product_id = p.id
              ))
            ORDER BY p.id
            """,
        ),
        "invalidPack": await rows(
            conn,
            """
            SELECT id, sku, name, category
            FROM products
            WHERE active = true AND NULLIF(BTRIM(pack), '') IS NULL
            ORDER BY id
            """,
        ),
        "invalidPricing": await rows(
            conn,
            """
            SELECT id, sku, name, category, price, old_price
            FROM products
            WHERE active = true AND (price <= 0 OR (old_price IS NOT NULL AND old_price < price))
            ORDER BY id
            """,
        ),
        "invalidOrdering": await rows(
            conn,
            """
            SELECT id, sku, name, category, minimum_order, order_increment, max_quantity
            FROM products
            WHERE active = true
              AND (minimum_order <= 0 OR order_increment <= 0 OR (max_quantity IS NOT NULL AND max_quantity < minimum_order))
            ORDER BY id
            """,
        ),
        "invalidCategories": await rows(
            conn,
            """
            SELECT p.id, p.sku, p.name, p.category
            FROM products p
            LEFT JOIN product_categories c ON c.name = p.category AND c.active = true
            WHERE p.active = true AND c.id IS NULL
            ORDER BY p.id
            """,
        ),
    }


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--json", action="store_true", help="Emit machine-readable JSON"
    )
    parser.add_argument(
        "--strict", action="store_true", help="Return nonzero when any issue is found"
    )
    args = parser.parse_args()
    conn = await asyncpg.connect(database_url())
    try:
        checks = await collect(conn)
    finally:
        await conn.close()

    checks = {name: compact(values) for name, values in checks.items()}
    issue_count = sum(len(values) for values in checks.values())
    report = {
        "status": "issues_found" if issue_count else "clean",
        "issueCount": issue_count,
        "checks": checks,
    }
    print(
        json.dumps(report, indent=2, default=str)
        if args.json
        else json.dumps(report, indent=2, default=str)
    )
    return 1 if args.strict and issue_count else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))

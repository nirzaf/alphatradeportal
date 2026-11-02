"""Synthetic catalog preservation probe; run only in the disposable rehearsal container."""

from __future__ import annotations

import asyncio
import hashlib
import importlib.util
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import TypedDict

import asyncpg

PRE = "058_explicit_fulfillment"
TARGET = "074_promotion_attribution"
CHAIN = (
    PRE,
    "059_staff_access_policy",
    "060_sales_reporting_targets",
    "061_internal_capabilities",
    "062_order_activity",
    "063_inventory_ledger",
    "064_inventory_workflows",
    "065_physical_returns",
    "066_customer_pricing",
    "067_catalog_change_plans",
    "068_internal_tasks",
    "069_staff_low_stock_alerts",
    "070_task_comments_and_reminders",
    "071_order_update_prefs",
    "072_promotion_approvals",
    "073_order_webhook_outbox",
    TARGET,
)
TABLES = (
    "products",
    "product_categories",
    "product_images",
    "product_additional_categories",
    "media_assets",
    "portal_users",
    "orders",
    "order_items",
    "buyer_saved_products",
    "stock_alerts",
)
PROMOTION_TABLES = (
    "promotion_consent_withdrawal_fences",
    "promotion_attribution_consents",
    "promotion_attribution_observations",
    "promotion_attribution_discards",
    "promotion_attribution_conversions",
)
EXPECTED_COUNTS = {
    "products": 3,
    "product_images": 3,
    "product_additional_categories": 2,
    "media_assets": 2,
    "portal_users": 1,
    "orders": 1,
    "order_items": 2,
    "buyer_saved_products": 2,
    "stock_alerts": 1,
}
EXPECTED_REFERENCES = {
    "category_parent": 1,
    "product_images": 3,
    "images_to_media": 2,
    "additional_categories": 2,
    "order_items": 2,
    "saved_products": 2,
    "stock_alerts": 1,
}


class ConnectionParameters(TypedDict):
    host: str
    port: int
    user: str
    database: str
    password: str


def connection_parameters(environ: dict[str, str]) -> ConnectionParameters:
    """Accept only a generated database identity at the private Docker alias."""
    name = environ.get("REHEARSAL_NAME", "")
    password = environ.get("REHEARSAL_PASSWORD", "")
    marker = environ.get("REHEARSAL_MARKER", "")
    if not re.fullmatch(r"recovery_074_[0-9a-f]{16}", name):
        raise ValueError("invalid disposable rehearsal database name")
    if not re.fullmatch(r"[0-9a-f]{32}", password) or not re.fullmatch(
        r"[0-9a-f]{32}", marker
    ):
        raise ValueError("invalid disposable rehearsal credentials")
    return {
        "host": "rehearsal-db",
        "port": 5432,
        "user": name,
        "database": name,
        "password": password,
    }


def validate_preservation(
    before: dict, after: dict, references_before: dict, references_after: dict
) -> None:
    if set(before) != set(TABLES) or set(after) != set(TABLES):
        raise ValueError("catalog table coverage changed")
    for table in TABLES:
        if table in EXPECTED_COUNTS and len(before[table]) != EXPECTED_COUNTS[table]:
            raise ValueError(f"synthetic {table} fixture is incomplete")
        if before[table] != after[table]:
            raise ValueError(f"existing {table} rows changed")
    if len(before["product_categories"]) < 2:
        raise ValueError("synthetic category fixture is incomplete")
    if (
        references_before != EXPECTED_REFERENCES
        or references_after != references_before
    ):
        raise ValueError("synthetic catalog references changed or are incomplete")


def sha(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def migrate(root: Path, revision: str, name: str, password: str) -> list[str]:
    env = {
        **os.environ,
        "PYTHONPATH": str(root / "backend"),
        "PYTHONDONTWRITEBYTECODE": "1",
        "ENVIRONMENT": "test",
        "DATABASE_URL": f"postgresql+asyncpg://{name}:{password}@rehearsal-db:5432/{name}",
    }
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "-c", "alembic.ini", "upgrade", revision],
        cwd=root / "backend",
        env=env,
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )
    if result.returncode:
        raise RuntimeError(
            f"synthetic migration to {revision} failed: {result.stderr[-3000:]}"
        )
    return re.findall(r"Running upgrade .*? -> ([A-Za-z0-9_]+),", result.stderr)


async def seed(db: asyncpg.Connection) -> None:
    parent = await db.fetchval(
        "INSERT INTO product_categories(name,sort_order,active) VALUES('REHEARSAL 074 PARENT',11,true) RETURNING id"
    )
    child = await db.fetchval(
        "INSERT INTO product_categories(name,sort_order,active,parent_id) VALUES('REHEARSAL 074 CHILD',12,true,$1) RETURNING id",
        parent,
    )
    products = []
    for sku, category, price, stock, reserved, active in (
        ("SYNTH-074-A", "REHEARSAL 074 CHILD", 100, 12, 2, True),
        ("SYNTH-074-B", "REHEARSAL 074 PARENT", 250, 0, 0, False),
        ("SYNTH-074-C", "REHEARSAL 074 CHILD", 50, 4, 0, True),
    ):
        products.append(
            await db.fetchval(
                "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,active) "
                "VALUES($1,$1,$2,'Synthetic disposable catalog product','case',$3,$4,$5,1,1,$6) RETURNING id",
                sku,
                category,
                price,
                stock,
                reserved,
                active,
            )
        )
    await db.execute(
        "UPDATE products SET offer_price=40,offer_starts_at='2026-01-01Z',offer_ends_at='2027-01-01Z' WHERE id=$1",
        products[2],
    )
    for index, product_id in enumerate(products[:2], start=1):
        url = f"/synthetic/recovery-074-{index}.webp"
        await db.execute(
            "INSERT INTO media_assets(object_key,filename,public_url,mime_type,size_bytes,status,enhancement_status) "
            "VALUES($1,$2,$3,'image/webp',16,'active','not_started')",
            f"synthetic/recovery-074-{index}",
            f"recovery-{index}.webp",
            url,
        )
        await db.execute(
            "INSERT INTO product_images(product_id,url,position) VALUES($1,$2,0)",
            product_id,
            url,
        )
    await db.execute(
        "INSERT INTO product_images(product_id,url,position) VALUES($1,'/synthetic/second.webp',1)",
        products[0],
    )
    await db.execute(
        "INSERT INTO product_additional_categories(product_id,category_id) VALUES($1,$2),($3,$4)",
        products[0],
        parent,
        products[1],
        child,
    )
    buyer = await db.fetchval(
        "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status) "
        "VALUES('Synthetic recovery buyer','Synthetic','recovery-074@example.test','recovery-074-buyer','buyer','active') RETURNING id"
    )
    await db.execute(
        "INSERT INTO buyer_saved_products(buyer_id,product_id) VALUES($1,$2),($1,$3)",
        buyer,
        products[0],
        products[1],
    )
    await db.execute(
        "INSERT INTO stock_alerts(buyer_id,product_id,channels_json) VALUES($1,$2,'{\"email\":true}'::json)",
        buyer,
        products[1],
    )
    order = await db.fetchval(
        "INSERT INTO orders(order_number,buyer_id,total_amount,status,item_count,currency) "
        "VALUES('SYNTHETIC-074',$1,150,'approved',2,'LKR') RETURNING id",
        buyer,
    )
    await db.execute(
        "INSERT INTO order_items(order_id,product_id,quantity,unit_price,line_total,sku,product_name,pack) "
        "VALUES($1,$2,1,100,100,'SYNTH-074-A','Synthetic A','case'),"
        "($1,$3,1,50,50,'SYNTH-074-C','Synthetic C','case')",
        order,
        products[0],
        products[2],
    )


async def snapshot(db: asyncpg.Connection, columns: dict[str, list[str]] | None = None):
    if columns is None:
        columns = {}
        for table in TABLES:
            rows = await db.fetch(
                "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",
                table,
            )
            columns[table] = [row["column_name"] for row in rows]
            if not columns[table]:
                raise ValueError(f"missing expected catalog table {table}")
    data = {}
    for table, names in columns.items():
        quoted = ",".join('"' + name.replace('"', '""') + '"' for name in names)
        rows = await db.fetch(
            f'SELECT row_to_json(t)::text FROM (SELECT {quoted} FROM public."{table}") t'
        )
        data[table] = sorted(
            (json.loads(row[0]) for row in rows),
            key=lambda row: json.dumps(row, sort_keys=True),
        )
    return columns, data


async def references(db: asyncpg.Connection) -> dict[str, int]:
    queries = {
        "category_parent": "SELECT count(*) FROM product_categories c JOIN product_categories p ON p.id=c.parent_id WHERE c.name='REHEARSAL 074 CHILD' AND p.name='REHEARSAL 074 PARENT'",
        "product_images": "SELECT count(*) FROM product_images i JOIN products p ON p.id=i.product_id WHERE p.sku LIKE 'SYNTH-074-%'",
        "images_to_media": "SELECT count(*) FROM product_images i JOIN media_assets a ON a.public_url=i.url JOIN products p ON p.id=i.product_id WHERE p.sku LIKE 'SYNTH-074-%'",
        "additional_categories": "SELECT count(*) FROM product_additional_categories a JOIN products p ON p.id=a.product_id JOIN product_categories c ON c.id=a.category_id WHERE p.sku LIKE 'SYNTH-074-%' AND c.name LIKE 'REHEARSAL 074 %'",
        "order_items": "SELECT count(*) FROM order_items i JOIN products p ON p.id=i.product_id JOIN orders o ON o.id=i.order_id WHERE p.sku LIKE 'SYNTH-074-%' AND o.order_number='SYNTHETIC-074'",
        "saved_products": "SELECT count(*) FROM buyer_saved_products s JOIN products p ON p.id=s.product_id JOIN portal_users b ON b.id=s.buyer_id WHERE p.sku LIKE 'SYNTH-074-%' AND b.auth_user_id='recovery-074-buyer'",
        "stock_alerts": "SELECT count(*) FROM stock_alerts s JOIN products p ON p.id=s.product_id JOIN portal_users b ON b.id=s.buyer_id WHERE p.sku LIKE 'SYNTH-074-%' AND b.auth_user_id='recovery-074-buyer'",
    }
    counts = {}
    for name, query in queries.items():
        value = await db.fetchval(query)
        if not isinstance(value, int):
            raise ValueError(f"reference count unavailable: {name}")
        counts[name] = value
    return counts


async def main() -> None:
    if not Path("/.dockerenv").exists():
        raise RuntimeError("rehearsal probe must run in its disposable container")
    params = connection_parameters(dict(os.environ))
    name, password = str(params["database"]), str(params["password"])
    db = await asyncpg.connect(**params)
    try:
        marker = await db.fetchval("SELECT marker FROM public.rehearsal_074_guard")
        if marker != os.environ["REHEARSAL_MARKER"]:
            raise RuntimeError("disposable database marker mismatch")
        tables = await db.fetch(
            "SELECT tablename FROM pg_tables WHERE schemaname='public'"
        )
        if [row["tablename"] for row in tables] != ["rehearsal_074_guard"]:
            raise RuntimeError("rehearsal database was not freshly created")

        spec = importlib.util.spec_from_file_location(
            "catalog_rehearsal_safety", "/candidate/scripts/check_migration_safety.py"
        )
        if spec is None or spec.loader is None:
            raise RuntimeError("candidate migration safety checker is unavailable")
        safety = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = safety
        spec.loader.exec_module(safety)

        old, candidate = Path("/older"), Path("/candidate")
        old_report, candidate_report = (
            safety.check_tree(old),
            safety.check_tree(candidate),
        )
        if (
            not old_report.ok
            or old_report.head != PRE
            or not candidate_report.ok
            or candidate_report.head != TARGET
        ):
            raise RuntimeError("unexpected old or candidate migration graph")
        records, issues = safety._load_records(candidate)
        cursor, chain = TARGET, []
        while True:
            chain.append(cursor)
            if cursor == PRE:
                break
            parents = records[cursor].down_revisions
            if len(parents) != 1:
                raise RuntimeError("migration chain is not linear")
            cursor = parents[0]
        if issues or tuple(reversed(chain)) != CHAIN:
            raise RuntimeError("unexpected 058 to 074 migration chain")

        migrate(old, PRE, name, password)
        if await db.fetchval("SELECT version_num FROM alembic_version") != PRE:
            raise RuntimeError("old source did not initialize revision 058")
        await seed(db)
        columns, before = await snapshot(db)
        before_refs = await references(db)
        applied = migrate(candidate, TARGET, name, password)
        if (
            tuple(applied) != CHAIN[1:]
            or await db.fetchval("SELECT version_num FROM alembic_version") != TARGET
        ):
            raise RuntimeError("candidate did not apply the exact 059 to 074 chain")
        _, after = await snapshot(db, columns)
        after_refs = await references(db)
        validate_preservation(before, after, before_refs, after_refs)
        for table in PROMOTION_TABLES:
            if await db.fetchval(f'SELECT count(*) FROM public."{table}"') != 0:
                raise RuntimeError("migration 074 unexpectedly backfilled attribution")
        if await db.fetchval("SELECT count(*) FROM order_webhook_outbox") != 0:
            raise RuntimeError("migration 073 unexpectedly backfilled webhook events")
        rollback = safety.check_database_revision(candidate, TARGET, old)
        errors = rollback.get("errors", [])
        if rollback.get("status") != "blocked" or not any(
            item.get("code") == "rollback_incompatible_migration"
            and item.get("path", "").endswith("074_promotion_attribution.py")
            for item in errors
        ):
            raise RuntimeError("058 source was not rejected as a rollback from 074")
        automatic = safety.check_automatic_release(candidate, old)
        if automatic.ok or not any(
            issue.code == "high_risk_automatic_release"
            and issue.path.endswith("074_promotion_attribution.py")
            for issue in automatic.issues
        ):
            raise RuntimeError(
                "automatic release did not reject the high-risk 074 migration"
            )
        print(
            "REHEARSAL_RESULT="
            + json.dumps(
                {
                    "status": "passed",
                    "scope": "synthetic_catalog_only_not_release_qualification",
                    "starting_revision": PRE,
                    "final_revision": TARGET,
                    "applied": applied,
                    "tables": {
                        table: {
                            "before": len(before[table]),
                            "after": len(after[table]),
                            "rows_sha256_before": sha(before[table]),
                            "rows_sha256_after": sha(after[table]),
                            "unchanged": before[table] == after[table],
                        }
                        for table in TABLES
                    },
                    "references_before": before_refs,
                    "references_after": after_refs,
                    "promotion_tables_empty": True,
                    "webhook_outbox_empty": True,
                    "rollback_058": rollback,
                    "automatic_release_074": "blocked",
                },
                sort_keys=True,
            )
        )
    finally:
        await db.close()


if __name__ == "__main__":
    asyncio.run(main())

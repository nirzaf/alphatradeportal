"""Seed a migrated ALPHA TRADE CENTRE PostgreSQL database.

Production mode creates the catalog and one administrator from environment
variables. Demo buyer/order fixtures are opt-in for staging only.
"""

import asyncio
import os
import sys
from datetime import date
from decimal import Decimal

import asyncpg

CATEGORY_NAMES = (
    "GLASSWARES",
    "MELAMINEWARES",
    "PLASTICWARES",
    "TOYS",
    "KITCHEN UTENSILS",
    "CLEANING ITEMS",
    "GENERAL HOUSEHOLDS",
)

PRODUCTS = [
    (
        "ATC-TEA-100",
        "Ceylon Premium Tea Bags",
        "GENERAL HOUSEHOLDS",
        "Premium Ceylon black tea bags packed in high-quality boxes.",
        "100 bags x 12 boxes",
        12850,
        14200,
        124,
        "https://images.unsplash.com/photo-1576092768241-dec231879fc3?auto=format&fit=crop&w=700&q=85",
        "Best seller",
        2,
        1,
    ),
    (
        "ATC-CAS-250",
        "Roasted Cashew Nuts",
        "GENERAL HOUSEHOLDS",
        "Oven roasted whole cashew nuts lightly salted for snacking.",
        "250g x 24 packs",
        22400,
        24800,
        42,
        "https://images.unsplash.com/photo-1509912762294-a3ec5c8bf944?auto=format&fit=crop&w=700&q=85",
        "10% off",
        1,
        3,
    ),
    (
        "ATC-RICE-5K",
        "Basmati Rice - Extra Long",
        "GENERAL HOUSEHOLDS",
        "Aromatic extra long grain premium aged basmati rice.",
        "5kg x 4 bags",
        15900,
        None,
        210,
        "https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=700&q=85",
        None,
        3,
        4,
    ),
    (
        "ATC-PAS-500",
        "Italian Style Pasta",
        "GENERAL HOUSEHOLDS",
        "Traditional Italian style durum wheat semolina pasta.",
        "500g x 20 packs",
        11800,
        None,
        86,
        "https://images.unsplash.com/photo-1551462147-ff29053bfc14?auto=format&fit=crop&w=700&q=85",
        "Popular",
        2,
        5,
    ),
    (
        "ATC-MILK-1K",
        "Dairy Milk Powder",
        "GENERAL HOUSEHOLDS",
        "Full cream instant dairy milk powder enriched with vitamins.",
        "1kg x 12 packs",
        27600,
        None,
        31,
        "https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=700&q=85",
        None,
        1,
        6,
    ),
    (
        "ATC-HON-500",
        "Natural Bee Honey",
        "GENERAL HOUSEHOLDS",
        "Pure raw organic bee honey harvested from wild forests.",
        "500ml x 12 jars",
        19800,
        None,
        55,
        "https://images.unsplash.com/photo-1471943311424-646960669fbc?auto=format&fit=crop&w=700&q=85",
        "New",
        1,
        7,
    ),
    (
        "ATC-BIS-400",
        "Assorted Cream Biscuits",
        "GENERAL HOUSEHOLDS",
        "Assorted delicious crispy cream biscuits in family packs.",
        "400g x 24 packs",
        13600,
        None,
        102,
        "https://images.unsplash.com/photo-1558961363-fa8fdf82db35?auto=format&fit=crop&w=700&q=85",
        None,
        2,
        8,
    ),
]


def required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        print(f"ERROR: {name} is required", file=sys.stderr)
        raise SystemExit(1)
    return value


async def seed_catalog(conn: asyncpg.Connection) -> None:
    for sort_order, category_name in enumerate(CATEGORY_NAMES, start=1):
        await conn.execute(
            """
            INSERT INTO product_categories (name, active, sort_order, created_at)
            VALUES ($1, true, $2, NOW())
            ON CONFLICT (name) DO UPDATE SET active=true, sort_order=EXCLUDED.sort_order
            """,
            category_name,
            sort_order,
        )
    for product in PRODUCTS:
        await conn.execute(
            """
            INSERT INTO products (sku, name, category, description, pack, price, old_price, stock, image_url, badge, minimum_order, featured_rank)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
            ON CONFLICT (sku) DO UPDATE SET
                name=EXCLUDED.name, category=EXCLUDED.category, description=EXCLUDED.description, pack=EXCLUDED.pack,
                price=EXCLUDED.price, old_price=EXCLUDED.old_price, stock=EXCLUDED.stock,
                image_url=EXCLUDED.image_url, badge=EXCLUDED.badge,
                minimum_order=EXCLUDED.minimum_order, featured_rank=EXCLUDED.featured_rank,
                active=true
            """,
            *product,
        )


async def seed_admin(conn: asyncpg.Connection) -> None:
    email = required("SEED_ADMIN_EMAIL").lower().strip()
    auth_user_id = await conn.fetchval(
        "SELECT id FROM auth_users WHERE email = $1", email
    )
    if not auth_user_id:
        raise RuntimeError(
            "Better Auth admin identity is missing; run the auth seed first"
        )
    await conn.execute(
        """
        INSERT INTO portal_users (auth_user_id, business_name, contact_name, email, phone, role, status, district, business_type, last_active_at)
        VALUES ($1,$2,$3,$4,NULL,'admin','active',NULL,'Administration',NOW())
        ON CONFLICT (lower(email)) WHERE email IS NOT NULL DO UPDATE SET
            business_name=EXCLUDED.business_name,
            contact_name=EXCLUDED.contact_name,
            auth_user_id=EXCLUDED.auth_user_id,
            role='admin', status='active',
            last_active_at=NOW()
        """,
        auth_user_id,
        os.environ.get("SEED_ADMIN_BUSINESS", "ALPHA TRADE CENTRE"),
        os.environ.get("SEED_ADMIN_NAME", "System Administrator"),
        email,
    )


async def seed_super_admin(conn: asyncpg.Connection) -> None:
    email = os.environ.get("SEED_SUPER_ADMIN_EMAIL", "").lower().strip()
    if not email:
        return
    auth_user_id = await conn.fetchval(
        "SELECT id FROM auth_users WHERE email = $1", email
    )
    if not auth_user_id:
        raise RuntimeError(
            "Better Auth Super Admin identity is missing; run the auth seed first"
        )
    await conn.execute(
        """
        INSERT INTO portal_users (auth_user_id, business_name, contact_name, email, phone, role, status, district, business_type, last_active_at)
        VALUES ($1,$2,$3,$4,NULL,'super_admin','active',NULL,'Administration',NOW())
        ON CONFLICT (lower(email)) WHERE email IS NOT NULL DO UPDATE SET
            business_name=EXCLUDED.business_name, contact_name=EXCLUDED.contact_name,
            auth_user_id=EXCLUDED.auth_user_id, role='super_admin', status='active', last_active_at=NOW()
        """,
        auth_user_id,
        os.environ.get("SEED_SUPER_ADMIN_BUSINESS", "ALPHA TRADE CENTRE"),
        os.environ.get("SEED_SUPER_ADMIN_NAME", "Super Administrator"),
        email,
    )


async def seed_demo_fixtures(conn: asyncpg.Connection) -> None:
    """Create non-production fixtures only when explicitly enabled."""
    email = required("SEED_BUYER_EMAIL").lower().strip()
    auth_user_id = await conn.fetchval(
        "SELECT id FROM auth_users WHERE email = $1", email
    )
    if not auth_user_id:
        raise RuntimeError(
            "Better Auth buyer identity is missing; create and verify the buyer first"
        )
    buyer_id = await conn.fetchval(
        """
        INSERT INTO portal_users (auth_user_id, business_name, contact_name, email, phone, role, status, district, business_type, last_active_at)
        VALUES ($1,$2,$3,$4,$5,'buyer','active',$6,'Retailer',NOW())
        ON CONFLICT (lower(email)) WHERE email IS NOT NULL DO UPDATE SET auth_user_id=EXCLUDED.auth_user_id, status='active', last_active_at=NOW()
        RETURNING id
        """,
        auth_user_id,
        os.environ.get("SEED_BUYER_BUSINESS", "Staging Buyer"),
        os.environ.get("SEED_BUYER_NAME", "Staging Buyer"),
        email,
        os.environ.get("SEED_BUYER_PHONE", "+94 77 000 0000"),
        os.environ.get("SEED_BUYER_DISTRICT", "Colombo"),
    )
    product_row = await conn.fetchrow(
        "SELECT id, price FROM products WHERE sku='ATC-TEA-100'"
    )
    if product_row is None:
        raise RuntimeError("Seed product ATC-TEA-100 is missing")
    product_id, price = product_row
    order_number = "AT-STAGING-0001"
    order_id = await conn.fetchval(
        """
        INSERT INTO orders (order_number, buyer_id, total_amount, status, created_at)
        VALUES ($1,$2,$3,'processing',NOW())
        ON CONFLICT (order_number) DO UPDATE SET buyer_id=EXCLUDED.buyer_id
        RETURNING id
        """,
        order_number,
        buyer_id,
        Decimal(price) * 2,
    )
    await conn.execute(
        """
        INSERT INTO order_items (order_id, product_id, quantity, unit_price)
        VALUES ($1,$2,2,$3)
        ON CONFLICT DO NOTHING
        """,
        order_id,
        product_id,
        price,
    )
    for snapshot_date, rates in [
        ("2026-06-30", (82.5, 68.2, 54.6)),
        ("2026-07-29", (86.4, 72.8, 58.2)),
    ]:
        for period_days, rate in zip((7, 30, 90), rates):
            await conn.execute(
                """
                INSERT INTO retention_snapshots (snapshot_date, period_days, rate)
                VALUES ($1,$2,$3)
                ON CONFLICT ON CONSTRAINT retention_period DO UPDATE SET rate=EXCLUDED.rate
                """,
                date.fromisoformat(snapshot_date),
                period_days,
                rate,
            )


async def main() -> None:
    database_url = required("DATABASE_URL").replace(
        "postgresql+asyncpg://", "postgresql://", 1
    )
    conn = await asyncpg.connect(database_url)
    try:
        async with conn.transaction():
            await seed_catalog(conn)
            if os.environ.get("SEED_ONLY_SUPER_ADMIN", "false").lower() != "true":
                await seed_admin(conn)
            await seed_super_admin(conn)
            if os.environ.get("SEED_INCLUDE_DEMO_DATA", "false").lower() == "true":
                await seed_demo_fixtures(conn)
    finally:
        await conn.close()
    print("PostgreSQL seed completed.")


if __name__ == "__main__":
    asyncio.run(main())

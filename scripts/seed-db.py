"""Seed the PostgreSQL database with initial data."""
import asyncio
import os
import sys

import asyncpg


async def main():
    database_url = os.environ.get("DATABASE_URL", "")
    # Convert SQLAlchemy URL to raw asyncpg URL
    if database_url.startswith("postgresql+asyncpg://"):
        database_url = database_url.replace("postgresql+asyncpg://", "postgresql://")

    if not database_url:
        print("ERROR: DATABASE_URL is required")
        sys.exit(1)

    conn = await asyncpg.connect(database_url)

    # Products
    products = [
        ("ATC-TEA-100", "Ceylon Premium Tea Bags", "Beverages", "100 bags x 12 boxes", 12850, 14200, 124,
         "https://images.unsplash.com/photo-1594631252845-29fc4cc8cde9?auto=format&fit=crop&w=700&q=85", "Best seller", 2, 1),
        ("ATC-OIL-1L", "Pure Coconut Oil", "Cooking Essentials", "1L x 12 bottles", 18600, None, 68,
         "https://images.unsplash.com/photo-1621939514649-280e2ee25f60?auto=format&fit=crop&w=700&q=85", "New", 1, 2),
        ("ATC-CAS-250", "Roasted Cashew Nuts", "Snacks", "250g x 24 packs", 22400, 24800, 42,
         "https://images.unsplash.com/photo-1563292769-4e05b684851a?auto=format&fit=crop&w=700&q=85", "10% off", 1, 3),
        ("ATC-RICE-5K", "Basmati Rice - Extra Long", "Rice & Grains", "5kg x 4 bags", 15900, None, 210,
         "https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=700&q=85", None, 3, 4),
        ("ATC-PAS-500", "Italian Style Pasta", "Pantry", "500g x 20 packs", 11800, None, 86,
         "https://images.unsplash.com/photo-1551462147-ff29053bfc14?auto=format&fit=crop&w=700&q=85", "Popular", 2, 5),
        ("ATC-MILK-1K", "Dairy Milk Powder", "Dairy", "1kg x 12 packs", 27600, None, 31,
         "https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=700&q=85", None, 1, 6),
        ("ATC-HON-500", "Natural Bee Honey", "Cooking Essentials", "500ml x 12 jars", 19800, None, 55,
         "https://images.unsplash.com/photo-1587049352846-4a222e784d38?auto=format&fit=crop&w=700&q=85", "New", 1, 7),
        ("ATC-BIS-400", "Assorted Cream Biscuits", "Snacks", "400g x 24 packs", 13600, None, 102,
         "https://images.unsplash.com/photo-1558961363-fa8fdf82db35?auto=format&fit=crop&w=700&q=85", None, 2, 8),
    ]

    for p in products:
        await conn.execute("""
            INSERT INTO products (sku, name, category, pack, price, old_price, stock, image_url, badge, minimum_order, featured_rank)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
            ON CONFLICT (sku) DO UPDATE SET
                name=EXCLUDED.name, category=EXCLUDED.category, pack=EXCLUDED.pack,
                price=EXCLUDED.price, old_price=EXCLUDED.old_price, stock=EXCLUDED.stock,
                image_url=EXCLUDED.image_url, badge=EXCLUDED.badge,
                minimum_order=EXCLUDED.minimum_order, featured_rank=EXCLUDED.featured_rank
        """, *p)

    # Users (password hashes for: Admin123! and Buyer123!)
    # bcrypt hashes generated with passlib
    from passlib.context import CryptContext
    pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")
    admin_hash = pwd.hash("Admin123!")
    buyer_hash = pwd.hash("Buyer123!")

    users = [
        ("Fazrin Trading", "M. Fazrin", "buyer@alphatrade.lk", "+94 77 100 2000", "buyer", "active", "Colombo", "Retailer", buyer_hash),
        ("Ruwan Stores", "Ruwan K.", "ruwan@example.test", "+94 77 200 3000", "buyer", "pending", "Colombo", "Retailer", buyer_hash),
        ("New Star Mart", "N. Silva", "newstar@example.test", "+94 77 300 4000", "buyer", "pending", "Kandy", "Supermarket", buyer_hash),
        ("Jaffna Foods", "J. Fernando", "jaffna@example.test", "+94 77 400 5000", "buyer", "pending", "Jaffna", "Distributor", buyer_hash),
        ("Alpha Admin", "System Admin", "admin@alphatrade.lk", None, "admin", "active", "Colombo", "Administration", admin_hash),
    ]

    for u in users:
        await conn.execute("""
            INSERT INTO users (business_name, contact_name, email, phone, role, status, district, business_type, password_hash, last_active_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
            ON CONFLICT (email) DO UPDATE SET
                status=EXCLUDED.status, last_active_at=NOW(), password_hash=EXCLUDED.password_hash
        """, *u)

    # Orders for the buyer
    buyer_row = await conn.fetchrow("SELECT id FROM users WHERE email='buyer@alphatrade.lk'")
    tea_row = await conn.fetchrow("SELECT id FROM products WHERE sku='ATC-TEA-100'")
    if buyer_row and tea_row:
        buyer_id = buyer_row["id"]
        tea_id = tea_row["id"]
        orders_data = [
            ("AT-10482", 86450, "processing", "2026-07-29 09:42:00", 6),
            ("AT-10431", 54900, "delivered", "2026-07-24 11:20:00", 4),
            ("AT-10388", 112300, "delivered", "2026-07-18 15:05:00", 8),
            ("AT-10297", 38750, "delivered", "2026-07-08 08:30:00", 3),
        ]
        for number, total, status, date, qty in orders_data:
            await conn.execute("""
                INSERT INTO orders (order_number, buyer_id, total_amount, status, created_at)
                VALUES ($1,$2,$3,$4,$5)
                ON CONFLICT (order_number) DO UPDATE SET total_amount=EXCLUDED.total_amount, status=EXCLUDED.status
            """, number, buyer_id, total, status, date)
            order_row = await conn.fetchrow("SELECT id FROM orders WHERE order_number=$1", number)
            await conn.execute("""
                INSERT INTO order_items (order_id, product_id, quantity, unit_price)
                VALUES ($1,$2,$3,$4)
                ON CONFLICT DO NOTHING
            """, order_row["id"], tea_id, qty, 12850)

    # Retention snapshots
    retention_data = [
        ("2026-02-28", 68.1, 51.4, 39.2),
        ("2026-03-31", 72.3, 56.2, 42.8),
        ("2026-04-30", 75.8, 61.9, 47.5),
        ("2026-05-31", 79.2, 65.7, 51.1),
        ("2026-06-30", 82.5, 68.2, 54.6),
        ("2026-07-29", 86.4, 72.8, 58.2),
    ]
    for date_str, d7, d30, d90 in retention_data:
        for days, rate in [(7, d7), (30, d30), (90, d90)]:
            await conn.execute("""
                INSERT INTO retention_snapshots (snapshot_date, period_days, rate)
                VALUES ($1,$2,$3)
                ON CONFLICT ON CONSTRAINT retention_period DO UPDATE SET rate=EXCLUDED.rate
            """, date_str, days, rate)

    await conn.close()
    print("Database seeded successfully.")


if __name__ == "__main__":
    asyncio.run(main())

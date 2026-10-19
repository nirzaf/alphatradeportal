"""The additive price-unit migration preserves existing product and order values."""

import importlib
import uuid
from decimal import Decimal

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.platform.database.database import engine
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

pytestmark = pytest.mark.integration


async def test_price_unit_migration_defaults_products_and_keeps_order_history_unknown():
    migration = importlib.import_module("app.migrations.versions.053_product_price_unit")
    schema = f"price_unit_migration_{uuid.uuid4().hex}"
    async with engine.connect() as connection:
        transaction = await connection.begin()
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        await connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        await connection.execute(
            text("""
                CREATE TABLE products (
                    id integer PRIMARY KEY,
                    price numeric(14,2) NOT NULL,
                    old_price numeric(14,2),
                    pack varchar(120),
                    stock integer NOT NULL,
                    reserved_stock integer NOT NULL,
                    minimum_order integer NOT NULL,
                    order_increment integer NOT NULL
                )""")
        )
        await connection.execute(
            text("""
                CREATE TABLE order_items (
                    id integer PRIMARY KEY,
                    quantity integer NOT NULL,
                    unit_price numeric(14,2) NOT NULL,
                    original_price numeric(14,2),
                    line_total numeric(14,2),
                    pack varchar(120)
                )""")
        )
        await connection.execute(
            text("INSERT INTO products VALUES (1, 120.50, 140.00, 'carton of 12', 30, 4, 2, 2)")
        )
        await connection.execute(
            text("INSERT INTO order_items VALUES (1, 3, 120.50, 140.00, 361.50, 'carton of 12')")
        )

        def run_upgrade(sync_connection):
            with Operations.context(MigrationContext.configure(sync_connection)):
                migration.upgrade()

        await connection.run_sync(run_upgrade)
        product = (
            await connection.execute(
                text(
                    "SELECT price,old_price,pack,stock,reserved_stock,minimum_order,order_increment,price_unit FROM products WHERE id=1"
                )
            )
        ).one()
        order_item = (
            await connection.execute(
                text(
                    "SELECT quantity,unit_price,original_price,line_total,pack,price_unit FROM order_items WHERE id=1"
                )
            )
        ).one()
        assert tuple(product) == (
            Decimal("120.50"),
            Decimal("140.00"),
            "carton of 12",
            30,
            4,
            2,
            2,
            "each",
        )
        assert tuple(order_item) == (
            3,
            Decimal("120.50"),
            Decimal("140.00"),
            Decimal("361.50"),
            "carton of 12",
            None,
        )
        await connection.execute(
            text(
                "INSERT INTO products (id,price,stock,reserved_stock,minimum_order,order_increment) VALUES (2,50,1,0,1,1)"
            )
        )
        assert (
            await connection.execute(text("SELECT price_unit FROM products WHERE id=2"))
        ).scalar_one() == "each"

        with pytest.raises(IntegrityError):
            async with connection.begin_nested():
                await connection.execute(text("UPDATE products SET price_unit='case' WHERE id=1"))

        await connection.execute(text("UPDATE products SET price_unit='24pc' WHERE id=1"))

        def run_downgrade(sync_connection):
            with Operations.context(MigrationContext.configure(sync_connection)):
                migration.downgrade()

        await connection.run_sync(run_downgrade)
        await connection.run_sync(run_upgrade)
        assert (
            await connection.execute(text("SELECT price_unit FROM products WHERE id=1"))
        ).scalar_one() == "24pc"
        assert (
            await connection.execute(text("SELECT price_unit FROM order_items WHERE id=1"))
        ).scalar_one() is None
        await transaction.rollback()


async def test_price_unit_expansion_preserves_values_and_blocks_unsafe_downgrade():
    migration_053 = importlib.import_module("app.migrations.versions.053_product_price_unit")
    migration_054 = importlib.import_module("app.migrations.versions.054_expand_price_units")
    schema = f"price_unit_expansion_{uuid.uuid4().hex}"
    async with engine.connect() as connection:
        transaction = await connection.begin()
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        await connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        await connection.execute(
            text("""
                CREATE TABLE products (
                    id integer PRIMARY KEY,
                    price numeric(14,2) NOT NULL,
                    old_price numeric(14,2),
                    pack varchar(120),
                    stock integer NOT NULL,
                    reserved_stock integer NOT NULL,
                    minimum_order integer NOT NULL,
                    order_increment integer NOT NULL
                )""")
        )
        await connection.execute(
            text("""
                CREATE TABLE order_items (
                    id integer PRIMARY KEY,
                    quantity integer NOT NULL,
                    unit_price numeric(14,2) NOT NULL,
                    original_price numeric(14,2),
                    line_total numeric(14,2),
                    pack varchar(120)
                )""")
        )
        await connection.execute(
            text("""
                INSERT INTO products
                    (id, price, old_price, pack, stock, reserved_stock, minimum_order, order_increment)
                VALUES
                    (1, 120.50, 140.00, 'case of 24', 30, 4, 2, 2),
                    (2, 55.00, NULL, 'carton', 9, 0, 1, 1)
            """)
        )

        def run_migration(sync_connection, migration, operation):
            with Operations.context(MigrationContext.configure(sync_connection)):
                getattr(migration, operation)()

        await connection.run_sync(run_migration, migration_053, "upgrade")
        await connection.execute(text("UPDATE products SET price_unit='24pc' WHERE id=1"))
        # Match the names Alembic creates under Base.metadata's check-constraint
        # naming convention in the production migration environment.
        await connection.execute(
            text(
                "ALTER TABLE products RENAME CONSTRAINT product_price_unit_allowed "
                "TO ck_products_product_price_unit_allowed"
            )
        )
        await connection.execute(
            text(
                "ALTER TABLE order_items RENAME CONSTRAINT order_item_price_unit_allowed "
                "TO ck_order_items_order_item_price_unit_allowed"
            )
        )

        await connection.execute(
            text("ALTER TABLE products DROP CONSTRAINT ck_products_product_price_unit_allowed")
        )
        await connection.execute(
            text("""
                ALTER TABLE products
                ADD CONSTRAINT ck_products_product_price_unit_allowed
                CHECK (price_unit IN ('each', '10pc', '12pc', '24pc', '30pc'))
            """)
        )
        with pytest.raises(
            RuntimeError,
            match="Unexpected definition.*ck_products_product_price_unit_allowed",
        ):
            await connection.run_sync(run_migration, migration_054, "upgrade")
        altered_constraint = (
            await connection.execute(
                text("""
                    SELECT pg_get_constraintdef(oid)
                    FROM pg_constraint
                    WHERE conrelid = 'products'::regclass
                      AND conname = 'ck_products_product_price_unit_allowed'
                """)
            )
        ).scalar_one()
        assert "30pc" in altered_constraint

        await connection.execute(
            text("ALTER TABLE products DROP CONSTRAINT ck_products_product_price_unit_allowed")
        )
        await connection.execute(
            text("""
                ALTER TABLE products
                ADD CONSTRAINT ck_products_product_price_unit_allowed
                CHECK (price_unit IN ('each', '10pc', '12pc', '24pc'))
            """)
        )
        await connection.run_sync(run_migration, migration_054, "upgrade")

        await connection.execute(text("UPDATE products SET price_unit='40pc' WHERE id=1"))
        await connection.execute(text("UPDATE products SET price_unit='60pc' WHERE id=2"))
        await connection.execute(
            text("""
                INSERT INTO order_items (id, quantity, unit_price, original_price, line_total, pack, price_unit)
                VALUES
                    (1, 2, 120.50, 140.00, 241.00, 'case of 24', '40pc'),
                    (2, 3, 55.00, NULL, 165.00, 'carton', '60pc'),
                    (3, 1, 25.00, NULL, 25.00, 'legacy', NULL)
            """)
        )

        product_values = (
            await connection.execute(
                text(
                    "SELECT price, old_price, pack, stock, reserved_stock, price_unit FROM products ORDER BY id"
                )
            )
        ).all()
        assert [tuple(row) for row in product_values] == [
            (Decimal("120.50"), Decimal("140.00"), "case of 24", 30, 4, "40pc"),
            (Decimal("55.00"), None, "carton", 9, 0, "60pc"),
        ]
        await connection.execute(
            text("""
                INSERT INTO products (id, price, stock, reserved_stock, minimum_order, order_increment)
                VALUES (3, 15.00, 5, 0, 1, 1)
            """)
        )
        assert (
            await connection.execute(text("SELECT price_unit FROM products WHERE id=3"))
        ).scalar_one() == "each"
        assert (
            await connection.execute(
                text(
                    "SELECT sum(line_total), count(*) FILTER (WHERE price_unit IS NULL) FROM order_items"
                )
            )
        ).one() == (Decimal("431.00"), 1)

        with pytest.raises(IntegrityError):
            async with connection.begin_nested():
                await connection.execute(text("UPDATE products SET price_unit='30pc' WHERE id=1"))
        with pytest.raises(IntegrityError):
            async with connection.begin_nested():
                await connection.execute(
                    text("UPDATE order_items SET price_unit='30pc' WHERE id=1")
                )

        def run_downgrade(sync_connection):
            run_migration(sync_connection, migration_054, "downgrade")

        with pytest.raises(RuntimeError, match="Cannot downgrade 054_expand_price_units"):
            await connection.run_sync(run_downgrade)
        assert (
            await connection.execute(
                text("SELECT count(*) FROM products WHERE price_unit IN ('40pc', '60pc')")
            )
        ).scalar_one() == 2
        assert (
            await connection.execute(
                text("SELECT count(*) FROM order_items WHERE price_unit IN ('40pc', '60pc')")
            )
        ).scalar_one() == 2

        await connection.execute(text("UPDATE products SET price_unit='24pc'"))
        await connection.execute(
            text("UPDATE order_items SET price_unit='24pc' WHERE price_unit IS NOT NULL")
        )
        await connection.run_sync(run_downgrade)
        with pytest.raises(IntegrityError):
            async with connection.begin_nested():
                await connection.execute(text("UPDATE products SET price_unit='40pc' WHERE id=1"))
        assert (
            await connection.execute(text("SELECT price_unit FROM order_items WHERE id=3"))
        ).scalar_one() is None
        await transaction.rollback()


async def test_configurable_selling_unit_migration_snapshots_and_safe_downgrade():
    migration_053 = importlib.import_module("app.migrations.versions.053_product_price_unit")
    migration_054 = importlib.import_module("app.migrations.versions.054_expand_price_units")
    migration_055 = importlib.import_module(
        "app.migrations.versions.055_configurable_selling_units"
    )
    schema = f"selling_unit_migration_{uuid.uuid4().hex}"
    async with engine.connect() as connection:
        transaction = await connection.begin()
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        await connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        await connection.execute(
            text("""
                CREATE TABLE products (
                    id integer PRIMARY KEY,
                    price numeric(14,2) NOT NULL,
                    old_price numeric(14,2),
                    offer_price numeric(14,2),
                    offer_starts_at timestamptz,
                    offer_ends_at timestamptz,
                    pack varchar(120),
                    stock integer NOT NULL,
                    reserved_stock integer NOT NULL,
                    minimum_order integer NOT NULL,
                    order_increment integer NOT NULL
                )""")
        )
        await connection.execute(
            text("""
                CREATE TABLE order_items (
                    id integer PRIMARY KEY,
                    quantity integer NOT NULL,
                    unit_price numeric(14,2) NOT NULL,
                    original_price numeric(14,2),
                    line_total numeric(14,2),
                    pack varchar(120)
                )""")
        )
        await connection.execute(
            text("""
                INSERT INTO products
                    (id, price, old_price, offer_price, pack, stock, reserved_stock,
                     minimum_order, order_increment)
                VALUES
                    (1, 120.50, 140.00, 110.00, 'case of 10', 30, 4, 2, 2),
                    (2, 55.00, NULL, NULL, 'each', 9, 0, 1, 1),
                    (3, 70.00, NULL, NULL, 'carton', 15, 0, 1, 1),
                    (4, 25.00, NULL, NULL, 'bottle', 8, 0, 1, 1),
                    (5, 18.00, NULL, NULL, 'tray', 5, 0, 1, 1),
                    (6, 42.00, NULL, NULL, 'pack', 4, 0, 1, 1)
            """)
        )
        await connection.execute(
            text("""
                INSERT INTO order_items
                    (id, quantity, unit_price, original_price, line_total, pack)
                VALUES
                    (1, 2, 120.50, 140.00, 241.00, 'case of 10'),
                    (2, 3, 55.00, NULL, 165.00, 'historical unknown unit')
            """)
        )

        def run_migration(sync_connection, migration, operation):
            with Operations.context(MigrationContext.configure(sync_connection)):
                getattr(migration, operation)()

        await connection.run_sync(run_migration, migration_053, "upgrade")
        await connection.execute(
            text("""
                UPDATE products SET price_unit = CASE id
                    WHEN 1 THEN '10pc' WHEN 2 THEN 'each' WHEN 3 THEN '24pc'
                    WHEN 4 THEN 'each' WHEN 5 THEN '12pc' WHEN 6 THEN '24pc' END
            """)
        )
        await connection.run_sync(run_migration, migration_054, "upgrade")
        await connection.execute(text("UPDATE products SET price_unit='40pc' WHERE id=3"))
        await connection.execute(text("UPDATE products SET price_unit='60pc' WHERE id=4"))
        await connection.execute(text("UPDATE order_items SET price_unit='40pc' WHERE id=1"))
        await connection.run_sync(run_migration, migration_055, "upgrade")

        def validate_055_contract(sync_connection):
            with Operations.context(MigrationContext.configure(sync_connection)):
                migration_055._require_055_contract()

        await connection.run_sync(validate_055_contract)
        await connection.execute(
            text("ALTER TABLE products DROP CONSTRAINT product_selling_unit_coherent")
        )
        await connection.execute(
            text("""
                ALTER TABLE products
                ADD CONSTRAINT product_selling_unit_coherent CHECK (pieces_per_unit > 0)
            """)
        )
        with pytest.raises(RuntimeError, match="Unexpected selling-unit coherence constraint"):
            await connection.run_sync(validate_055_contract)
        await connection.execute(
            text("ALTER TABLE products DROP CONSTRAINT product_selling_unit_coherent")
        )
        await connection.execute(
            text(
                "ALTER TABLE products ADD CONSTRAINT product_selling_unit_coherent "
                f"CHECK ({migration_055.PRODUCT_COHERENCE_CHECK})"
            )
        )

        products_after = (
            await connection.execute(
                text("""
                    SELECT id, price, old_price, offer_price, pack, stock, reserved_stock,
                           price_unit, pieces_per_unit, custom_unit_label
                    FROM products ORDER BY id
                """)
            )
        ).all()
        assert [
            (row.price_unit, row.pieces_per_unit, row.custom_unit_label) for row in products_after
        ] == [
            ("10pc", 10, None),
            ("each", 1, None),
            ("40pc", 40, None),
            ("60pc", 60, None),
            ("12pc", 12, None),
            ("24pc", 24, None),
        ]
        assert tuple(products_after[0][1:7]) == (
            Decimal("120.50"),
            Decimal("140.00"),
            Decimal("110.00"),
            "case of 10",
            30,
            4,
        )
        historical_items = (
            await connection.execute(
                text(
                    "SELECT price_unit, pieces_per_unit, custom_unit_label FROM order_items ORDER BY id"
                )
            )
        ).all()
        assert tuple(historical_items[0]) == ("40pc", None, None)
        assert tuple(historical_items[1]) == (None, None, None)

        accepted_products = [
            (7, "pcs", 48, None),
            (8, "box", 36, None),
            (9, "card", 6, None),
            (10, "case", 72, None),
            (11, "bottle", 1, None),
            (12, "custom", 30, "Tray"),
        ]
        for product_id, unit, count, label in accepted_products:
            await connection.execute(
                text("""
                    INSERT INTO products
                        (id, price, pack, stock, reserved_stock, minimum_order,
                         order_increment, price_unit, pieces_per_unit, custom_unit_label)
                    VALUES (:id, 10, '', 5, 0, 1, 1, :unit, :count, :label)
                """),
                {"id": product_id, "unit": unit, "count": count, "label": label},
            )

        invalid_updates = [
            "UPDATE products SET pieces_per_unit=0 WHERE id=7",
            "UPDATE products SET price_unit='10pc' WHERE id=7",
            "UPDATE products SET custom_unit_label=' ' WHERE id=12",
            "UPDATE products SET custom_unit_label='Tray ' WHERE id=12",
            "UPDATE products SET price_unit='unknown' WHERE id=7",
            "UPDATE products SET custom_unit_label='Label' WHERE id=8",
        ]
        for statement in invalid_updates:
            with pytest.raises(IntegrityError):
                async with connection.begin_nested():
                    await connection.execute(text(statement))

        with pytest.raises(RuntimeError, match="Cannot downgrade configurable selling units"):
            await connection.run_sync(run_migration, migration_055, "downgrade")

        await connection.execute(
            text(
                "UPDATE products SET price_unit='each', pieces_per_unit=1, custom_unit_label=NULL WHERE id >= 7"
            )
        )
        await connection.execute(
            text("UPDATE order_items SET price_unit='each', pieces_per_unit=1 WHERE id=1")
        )
        await connection.run_sync(run_migration, migration_055, "downgrade")
        assert (
            await connection.execute(text("SELECT pieces_per_unit FROM products WHERE id=1"))
        ).scalar_one() == 10
        assert (
            await connection.execute(text("SELECT pieces_per_unit FROM order_items WHERE id=1"))
        ).scalar_one() == 1

        await connection.run_sync(run_migration, migration_055, "upgrade")
        assert (
            await connection.execute(
                text("SELECT price_unit, pieces_per_unit FROM products WHERE id=6")
            )
        ).one() == ("24pc", 24)
        assert (
            await connection.execute(
                text("SELECT price_unit, pieces_per_unit FROM order_items WHERE id=2")
            )
        ).one() == (None, None)
        await transaction.rollback()

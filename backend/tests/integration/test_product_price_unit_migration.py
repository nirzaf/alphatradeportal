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

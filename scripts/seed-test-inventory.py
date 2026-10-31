"""Initialize only the disposable Compose E2E database after its test seed."""

import asyncio
import importlib
import os

from sqlalchemy.engine import make_url

from app.modules.inventory.bootstrap import (
    initialize_product_inventory,
    read_opening_products,
)
from app.platform.database.database import async_session, engine


async def main():
    database = os.environ.get("DATABASE_URL", "")
    test_database = os.environ.get("TEST_DATABASE_URL", "")
    parsed = make_url(database)
    if (
        os.environ.get("ENVIRONMENT") != "test"
        or database != test_database
        or parsed.host != "test-db"
        or parsed.database != "alphatrade_test"
    ):
        raise RuntimeError(
            "Inventory seed requires the disposable Compose test database"
        )
    importlib.import_module("app.model_registry")
    after_id = 0
    initialized = 0
    while True:
        async with async_session() as db:
            products = await read_opening_products(db, after_id=after_id)
        if not products:
            break
        for product in products:
            if product.initialized:
                continue
            if product.exceptions:
                raise RuntimeError("Test inventory baseline is inconsistent")
            async with async_session() as db, db.begin():
                await initialize_product_inventory(db, product)
            initialized += 1
        after_id = products[-1].product_id
    await engine.dispose()
    print(f"Initialized {initialized} disposable test products")


if __name__ == "__main__":
    asyncio.run(main())

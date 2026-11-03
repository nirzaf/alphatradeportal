"""Catalog download includes all pages and enforces staff access."""

import csv
import io

import pytest
from app.platform.database.database import engine
from sqlalchemy import text

pytestmark = pytest.mark.integration
PATH = "/api/v1/admin/products/export"


@pytest.mark.parametrize("role", ["admin", "catalog_staff"])
async def test_catalog_export_all_products_and_spreadsheet_safety(api_client, role):
    async with engine.begin() as db:
        if role == "catalog_staff":
            await db.execute(
                text(
                    "UPDATE portal_users SET role='catalog_staff', access_role_id=(SELECT id FROM access_roles WHERE key='system_catalog_staff') WHERE auth_user_id='integration-admin'"
                )
            )
        await db.execute(
            text(
                "UPDATE products SET name='=HYPERLINK(\"bad\")', price=12.34, active=false WHERE sku='INT-TEA'"
            )
        )
        await db.execute(
            text(
                "INSERT INTO products (sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active) SELECT 'EXPORT-' || n, 'Product ' || n, 'GENERAL HOUSEHOLDS', '', '', 1.25, 0, 0, 1, 1, 100, true FROM generate_series(1,112) AS n"
            )
        )
    response = await api_client.get(PATH, headers={"Authorization": "Bearer admin-token"})
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["cache-control"] == "no-store"
    rows = list(csv.DictReader(io.StringIO(response.content.decode("utf-8-sig"))))
    assert len(rows) == 113
    original = next(row for row in rows if row["sku"] == "INT-TEA")
    assert original["name"] == '\'=HYPERLINK("bad")'
    assert original["price"] == "12.34"
    assert original["active"] == "False"


async def test_catalog_export_rejects_anonymous_and_buyer(api_client):
    assert (await api_client.get(PATH)).status_code == 401
    response = await api_client.get(PATH, headers={"Authorization": "Bearer buyer-token"})
    assert response.status_code == 403

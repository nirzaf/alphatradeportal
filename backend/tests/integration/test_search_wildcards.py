"""User search text matches literally; LIKE wildcards in it never widen results."""

import pytest
from app.platform.database.database import engine
from sqlalchemy import text

pytestmark = pytest.mark.integration

ADMIN = {"Authorization": "Bearer admin-token"}
BUYER = {"Authorization": "Bearer buyer-token"}
SUPER = {"Authorization": "Bearer super-token"}


async def _seed_literal_wildcard_names() -> None:
    async with engine.begin() as connection:
        await connection.execute(
            text("""
            INSERT INTO portal_users (business_name,contact_name,email,auth_user_id,role,status,language_preference)
            VALUES ('Fifty%_Off Traders','Wildcard','wildcard@example.com','integration-wildcard','buyer','active','en')
        """)
        )
        await connection.execute(
            text("""
            INSERT INTO products (sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active)
            VALUES ('INT-PCT','Promo 50%_Pack','GENERAL HOUSEHOLDS',
                    'An integration product whose name contains literal LIKE wildcards.',
                    'case',100.00,10,0,1,1,2,true)
        """)
        )


async def test_admin_and_super_admin_people_searches_treat_wildcards_literally(api_client):
    await _seed_literal_wildcard_names()

    everyone = await api_client.get("/api/v1/admin/buyers", headers=ADMIN)
    assert everyone.status_code == 200
    assert everyone.json()["totalCount"] > 1

    for term, expected in (("%", 1), ("_", 1), ("%_Off", 1), ("50%", 0), ("Fifty%_", 1)):
        response = await api_client.get(
            "/api/v1/admin/buyers", params={"search": term}, headers=ADMIN
        )
        assert response.status_code == 200, term
        assert response.json()["totalCount"] == expected, term

    response = await api_client.get(
        "/api/v1/super-admin/users", params={"search": "%"}, headers=SUPER
    )
    assert response.status_code == 200
    assert response.json()["totalCount"] == 0

    too_long = await api_client.get(
        "/api/v1/admin/buyers", params={"search": "x" * 191}, headers=ADMIN
    )
    assert too_long.status_code == 422


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_catalog_searches_treat_wildcards_literally(api_client):
    await _seed_literal_wildcard_names()

    for path, headers, items_key in (
        ("/api/v1/catalog/v2", BUYER, "items"),
        ("/api/v1/admin/products", ADMIN, "items"),
    ):
        everything = await api_client.get(path, params={"search": "%"}, headers=headers)
        assert everything.status_code == 200, path
        assert [item["sku"] for item in everything.json()[items_key]] == ["INT-PCT"], path

        # Wildcard-only terms have no full-text tokens, so only the escaped
        # LIKE branch can decide them: "%_" occurs literally, "_%" does not.
        exact = await api_client.get(path, params={"search": "%_"}, headers=headers)
        assert [item["sku"] for item in exact.json()[items_key]] == ["INT-PCT"], path

        miss = await api_client.get(path, params={"search": "_%"}, headers=headers)
        assert miss.json()[items_key] == [], path

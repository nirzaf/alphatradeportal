"""T038 signed, live-session PostgreSQL catalog price/context isolation."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from app.platform.database.database import engine
from sqlalchemy import text

from . import test_internal_context_pricing as context_fixtures
from .test_access_control import install_real_verifier

actors = context_fixtures.actors
context_book = context_fixtures.context_book
rule = context_fixtures.rule

pytestmark = pytest.mark.integration
ROOT = "/api/v1/catalog"


@pytest.fixture
async def catalog_book(context_book, monkeypatch):
    token = install_real_verifier(monkeypatch)
    async with engine.begin() as db:
        for subject in ("integration-buyer", "context-other-buyer"):
            await db.execute(
                text(
                    "INSERT INTO auth_users(id,name,email,email_verified) VALUES(:id,:id,:email,true)"
                ),
                {"id": subject, "email": subject + "@example.test"},
            )
            await db.execute(
                text(
                    "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES(:id,:subject,:token,NOW()+INTERVAL '1 day',NOW())"
                ),
                {"id": subject + "-live", "subject": subject, "token": uuid4().hex},
            )
            phone = "+94770000001" if subject == "integration-buyer" else "+94770000002"
            await db.execute(
                text(
                    "UPDATE auth_users SET phone_number=:phone,phone_number_verified=true WHERE id=:id"
                ),
                {"id": subject, "phone": phone},
            )
            await db.execute(
                text(
                    "UPDATE portal_users SET phone=:phone,street_address='Test Road',city='Fort',district='Colombo',province='Western' WHERE auth_user_id=:id"
                ),
                {"id": subject, "phone": phone},
            )
        # An active offer at the actual route clock; the resolver boundary matrix
        # is separately tested at fixed instants in T037.
        await db.execute(
            text(
                "UPDATE products SET offer_starts_at=NOW()-INTERVAL '1 day',offer_ends_at=NOW()+INTERVAL '1 day' WHERE id=:id"
            ),
            {"id": context_book["product"]},
        )
    now = int(datetime.now(timezone.utc).timestamp())
    return {
        **context_book,
        "auth": {
            subject: {"Authorization": "Bearer " + token(subject, subject + "-live", role="buyer")}
            for subject in ("integration-buyer", "context-other-buyer")
        },
        "staff_auth": {
            "admin": {
                "Authorization": "Bearer "
                + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
            },
            "catalog_staff": {
                "Authorization": "Bearer "
                + token(
                    "integration-admin", "integration-admin-session", role="catalog_staff", mfa=True
                )
            },
            "super_admin": {
                "Authorization": "Bearer "
                + token(
                    "integration-super",
                    "integration-super-session",
                    role="super_admin",
                    mfa=True,
                    super_admin_elevated=True,
                    super_admin_elevated_at=now,
                    super_admin_elevated_until=now + 3600,
                )
            },
        },
    }


@pytest.mark.parametrize("surface", ["cursor", "compat", "detail", "bootstrap"])
async def test_two_buyers_have_isolated_prices_on_all_catalog_surfaces(
    api_client, catalog_book, surface
):
    url = {
        "cursor": ROOT + "/v2",
        "compat": ROOT,
        "detail": ROOT + f"/{catalog_book['product']}",
        "bootstrap": "/api/v1/portal",
    }[surface]
    for subject, expected in (
        ("integration-buyer", Decimal("85.00")),
        ("context-other-buyer", Decimal("1.00")),
    ):
        response = await api_client.get(url, headers=catalog_book["auth"][subject])
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "private, no-store"
        row = response.json() if surface == "detail" else response.json()["products"][0]
        assert Decimal(str(row["price"])) == expected and row["pricedForQuantity"] == 1
        assert row["quantityPricingAvailable"] and row["stock"] is None
        assert row["priceUnit"] == "each" and len(row["images"]) == 2
        assert not (
            {"buyer_id", "category_id", "priceRuleId", "price_rule_id", "unit_price"} & row.keys()
        )


async def extra_products(book, actors):
    async with engine.begin() as db:
        ids = []
        for index, value in enumerate(("85.00", "15.00", "40.00", "85.00")):
            identity = await db.scalar(
                text("""INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,active)
                VALUES(:sku,:sku,'GENERAL HOUSEHOLDS','','case',100,10,0,1,1,true) RETURNING id"""),
                {"sku": f"PRICE-SORT-{index}"},
            )
            await rule(
                db,
                actors["integration-admin"],
                product_id=identity,
                buyer_id=book["buyer"],
                price=Decimal(value),
            )
            ids.append(identity)
        return ids


@pytest.mark.parametrize("sort", ["price", "-price"])
async def test_contextual_price_sort_and_cursor_have_no_duplicates(
    api_client, catalog_book, actors, sort
):
    ids = await extra_products(catalog_book, actors)
    rows = []
    cursor = None
    for _ in range(8):
        response = await api_client.get(
            ROOT + "/v2",
            params={"limit": 2, "sort": sort, **({"cursor": cursor} if cursor else {})},
            headers=catalog_book["auth"]["integration-buyer"],
        )
        assert response.status_code == 200, response.text
        data = response.json()
        rows.extend(data["products"])
        cursor = data["nextCursor"]
        if cursor is None:
            break
    assert cursor is None and len(rows) == len(ids) + 1
    assert len({row["id"] for row in rows}) == len(rows)
    pairs = [(Decimal(row["price"]), row["id"]) for row in rows]
    assert pairs == sorted(pairs, reverse=sort.startswith("-"))
    compat = await api_client.get(
        ROOT, params={"limit": 10, "sort": sort}, headers=catalog_book["auth"]["integration-buyer"]
    )
    assert compat.status_code == 200, compat.text
    assert [(Decimal(str(row["price"])), row["id"]) for row in compat.json()["products"]] == pairs


@pytest.mark.parametrize(
    "change",
    ["principal", "assignment", "rule_revision", "offer_boundary", "sort", "filter", "legacy"],
)
async def test_assignment_or_rule_revision_invalidates_price_cursor(
    api_client, catalog_book, actors, change
):
    import json
    from base64 import urlsafe_b64decode, urlsafe_b64encode

    await extra_products(catalog_book, actors)
    auth = catalog_book["auth"]["integration-buyer"]
    response = await api_client.get(
        ROOT + "/v2", params={"limit": 1, "sort": "price"}, headers=auth
    )
    assert response.status_code == 200, response.text
    cursor = response.json()["nextCursor"]
    params = {"limit": 1, "sort": "price", "cursor": cursor}
    async with engine.begin() as db:
        if change == "assignment":
            await db.execute(
                text("UPDATE buyer_price_categories SET version=version+1 WHERE buyer_id=:id"),
                {"id": catalog_book["buyer"]},
            )
        elif change == "rule_revision":
            await db.execute(text("UPDATE pricing_revision SET version=version+1 WHERE id=1"))
    if change in {"offer_boundary", "legacy"}:
        raw = json.loads(urlsafe_b64decode(cursor))
        if change == "offer_boundary":
            raw["expiresAt"] = (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()
        else:
            raw.pop("context")
        params["cursor"] = urlsafe_b64encode(json.dumps(raw).encode()).decode()
    elif change == "principal":
        auth = catalog_book["auth"]["context-other-buyer"]
    elif change == "sort":
        params["sort"] = "-price"
    elif change == "filter":
        params["category"] = "GENERAL HOUSEHOLDS"
    response = await api_client.get(ROOT + "/v2", params=params, headers=auth)
    assert response.status_code == 409 and response.json()["detail"] == (
        "CATALOG_CURSOR_EXPIRED" if change == "offer_boundary" else "CATALOG_PRICE_CONTEXT_CHANGED"
    ), response.text


@pytest.mark.parametrize("surface", ["cursor", "compat", "detail", "bootstrap"])
async def test_minimum_quantity_card_price_uses_eligible_aggregate_band(
    api_client, catalog_book, surface
):
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE products SET minimum_order=10,order_increment=5 WHERE id=:id"),
            {"id": catalog_book["product"]},
        )
    url = {
        "cursor": ROOT + "/v2",
        "compat": ROOT,
        "detail": ROOT + f"/{catalog_book['product']}",
        "bootstrap": "/api/v1/portal",
    }[surface]
    response = await api_client.get(url, headers=catalog_book["auth"]["integration-buyer"])
    assert response.status_code == 200, response.text
    row = response.json() if surface == "detail" else response.json()["products"][0]
    assert Decimal(str(row["price"])) == Decimal("80.00") and row["pricedForQuantity"] == 10
    assert row["quantityPricingAvailable"]
    # HTTP quote parity belongs to T039 once the quote endpoint exists.


async def test_tier_alone_does_not_satisfy_public_offer_filter(api_client, catalog_book):
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE products SET offer_price=NULL,offer_starts_at=NULL,offer_ends_at=NULL WHERE id=:id"
            ),
            {"id": catalog_book["product"]},
        )
    auth = catalog_book["auth"]["integration-buyer"]
    response = await api_client.get(ROOT + "/v2", headers=auth, params={"on_offer": "true"})
    assert response.status_code == 200 and response.json()["products"] == [], response.text
    response = await api_client.get(ROOT + "/v2", headers=auth)
    assert response.status_code == 200 and len(response.json()["products"]) == 1, response.text
    assert response.json()["products"][0]["oldPrice"] is None


@pytest.mark.parametrize("surface", ["/v2", "", "/detail"])
@pytest.mark.parametrize("role", ["admin", "catalog_staff", "super_admin"])
async def test_staff_catalog_base_view_does_not_leak_buyer_contract_prices(
    api_client, catalog_book, surface, role
):
    if role == "catalog_staff":
        async with engine.begin() as db:
            await db.execute(
                text(
                    "UPDATE portal_users SET role='catalog_staff',access_role_id=(SELECT id FROM access_roles WHERE key='system_catalog_staff') WHERE auth_user_id='integration-admin'"
                )
            )
    url = ROOT + (f"/{catalog_book['product']}" if surface == "/detail" else surface)
    response = await api_client.get(url, headers=catalog_book["staff_auth"][role])
    assert response.status_code == 200, response.text
    row = response.json() if surface == "/detail" else response.json()["products"][0]
    assert Decimal(str(row["price"])) == Decimal("90.00")
    assert not row["quantityPricingAvailable"]


@pytest.mark.parametrize(
    "value,identity",
    [("NaN", 1), ("Infinity", 1), ("-1", 1), ("invalid", 1), ("1", -1), ("1", True)],
)
async def test_malformed_price_cursor_returns_validation_not_server_error(
    api_client, catalog_book, actors, value, identity
):
    import json
    from base64 import urlsafe_b64decode, urlsafe_b64encode

    await extra_products(catalog_book, actors)
    auth = catalog_book["auth"]["integration-buyer"]
    first = await api_client.get(ROOT + "/v2", params={"limit": 1, "sort": "price"}, headers=auth)
    assert first.status_code == 200, first.text
    raw = json.loads(urlsafe_b64decode(first.json()["nextCursor"]))
    raw.update(v=value, id=identity)
    cursor = urlsafe_b64encode(json.dumps(raw).encode()).decode()
    failed = await api_client.get(
        ROOT + "/v2", params={"limit": 1, "sort": "price", "cursor": cursor}, headers=auth
    )
    assert failed.status_code == 400, failed.text


async def test_revoked_session_cannot_reuse_previous_private_price_response(
    api_client, catalog_book
):
    auth = catalog_book["auth"]["integration-buyer"]
    response = await api_client.get(ROOT + "/v2", headers=auth)
    assert response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-buyer-live'"))
    response = await api_client.get(ROOT + "/v2", headers=auth)
    assert response.status_code == 401 and "products" not in response.json()


async def test_no_assignment_means_public_prices_not_an_inferred_category(api_client, catalog_book):
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE customer_price_rules SET active=false,version=version+1 WHERE id=:id"),
            {"id": catalog_book["other_rule"]},
        )
    response = await api_client.get(
        ROOT + "/v2", headers=catalog_book["auth"]["context-other-buyer"]
    )
    assert response.status_code == 200, response.text
    row = response.json()["products"][0]
    assert Decimal(row["price"]) == Decimal("90.00") and not row["quantityPricingAvailable"]


async def test_price_facets_use_the_same_private_minimum_quantity_price(api_client, catalog_book):
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE products SET price=15000,offer_price=NULL,offer_starts_at=NULL,offer_ends_at=NULL WHERE id=:id"
            ),
            {"id": catalog_book["product"]},
        )
    for auth, expected in [
        (catalog_book["auth"]["integration-buyer"], 0),
        (catalog_book["staff_auth"]["admin"], 15000),
    ]:
        response = await api_client.get(ROOT + "/v2", headers=auth)
        assert response.status_code == 200, response.text
        assert response.json()["facets"]["priceBuckets"] == [
            {"min": expected, "max": expected + 4999.99, "count": 1}
        ]
        assert response.json()["facets"]["offerCount"] == 0

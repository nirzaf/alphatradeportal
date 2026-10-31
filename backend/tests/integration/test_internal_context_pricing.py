"""T035 real PostgreSQL commercial band identities, exact money and preserved history."""

import asyncio
from decimal import Decimal
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.catalog.customer_pricing import (
    PRICING_CONTEXT_LOCK,
    assert_pricing_operation_unused,
    lock_pricing_context,
)
from app.modules.catalog.customer_pricing_schemas import PriceRuleCreate, PriceRulePatch
from app.platform.auth.policy import POLICY_LOCK
from app.platform.database.database import engine
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError

from .test_internal_customer_categories import (
    category,
    commercial_facts,
    migration,
)

pytestmark = pytest.mark.integration


@pytest.fixture
async def actors():
    async with engine.connect() as db:
        return dict(
            (
                await db.execute(
                    text(
                        "SELECT auth_user_id,id FROM portal_users WHERE auth_user_id IN ('integration-admin','integration-buyer')"
                    )
                )
            ).all()
        )


async def rule(db, actor, *, buyer_id=None, category_id=None, product_id=None, **changes):
    if product_id is None:
        product_id = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
    basis = (
        (
            await db.execute(
                text(
                    "SELECT price_unit,pieces_per_unit,custom_unit_label,inventory_unit_version FROM products WHERE id=:id"
                ),
                {"id": product_id},
            )
        )
        .mappings()
        .one()
    )
    params = {
        "product": product_id,
        "buyer": buyer_id,
        "category": category_id,
        "qty": 1,
        "price": Decimal("100.00"),
        "currency": "LKR",
        "actor": actor,
        "unit": basis["price_unit"],
        "pieces": basis["pieces_per_unit"],
        "label": basis["custom_unit_label"],
        "unit_version": basis["inventory_unit_version"],
        "operation": uuid4(),
        "hash": "a" * 64,
        "version": 1,
        "active": True,
        **changes,
    }
    return await db.scalar(
        text("""INSERT INTO customer_price_rules(product_id,buyer_id,customer_category_id,min_quantity,unit_price,currency,price_unit,pieces_per_unit,custom_unit_label,inventory_unit_version,active,version,created_by,updated_by,creation_operation_id,creation_request_hash)
        VALUES(:product,:buyer,:category,:qty,:price,:currency,:unit,:pieces,:label,:unit_version,:active,:version,:actor,:actor,:operation,:hash) RETURNING id"""),
        params,
    )


def body(**changes):
    return {
        "operation_id": str(uuid4()),
        "product_id": "1",
        "buyer_id": "2",
        "min_quantity": 1,
        "unit_price": "100.00",
        "currency": "LKR",
        "reason": "Documented private pricing reason",
        **changes,
    }


@pytest.mark.parametrize("both", [False, True])
async def test_rule_requires_exactly_one_target(actors, both):
    async with engine.begin() as db:
        cat = await category(db, actors["integration-admin"])
        with pytest.raises(IntegrityError) as error:
            async with db.begin_nested():
                await rule(
                    db,
                    actors["integration-admin"],
                    buyer_id=actors["integration-buyer"] if both else None,
                    category_id=cat if both else None,
                )
        assert error.value.orig.sqlstate == "23514"
    with pytest.raises(ValidationError):
        PriceRuleCreate.model_validate(
            body(buyer_id="2" if both else None, customer_category_id="3" if both else None)
        )


@pytest.mark.parametrize(
    "changes,code",
    [
        ({"price": Decimal("0")}, "23514"),
        ({"price": Decimal("-1")}, "23514"),
        ({"price": Decimal("NaN")}, "23514"),
        ({"price": Decimal("Infinity")}, "22003"),
        ({"price": Decimal("-Infinity")}, "22003"),
        ({"price": Decimal("1000000000000.00")}, "22003"),
        ({"qty": 0}, "23514"),
        ({"qty": -1}, "23514"),
        ({"qty": 2147483648}, "22000"),
        ({"currency": "USD"}, "23514"),
        ({"unit": "invalid"}, "23514"),
        ({"unit": "12pc", "pieces": 1}, "23514"),
        ({"pieces": 0}, "23514"),
        ({"unit": "custom", "label": None}, "23514"),
        ({"unit_version": 0}, "23514"),
        ({"version": 2}, "23514"),
        ({"hash": "invalid"}, "23514"),
    ],
)
async def test_rule_rejects_nonfinite_money_and_invalid_quantity(actors, changes, code):
    async with engine.begin() as db:
        with pytest.raises(DBAPIError) as error:
            async with db.begin_nested():
                await rule(
                    db, actors["integration-admin"], buyer_id=actors["integration-buyer"], **changes
                )
        assert error.value.orig.sqlstate == code


@pytest.mark.parametrize(
    "field,value",
    [
        ("unit_price", 0),
        ("unit_price", 100.01),
        ("unit_price", True),
        ("unit_price", "0"),
        ("unit_price", "1.001"),
        ("unit_price", "NaN"),
        ("unit_price", "Infinity"),
        ("unit_price", "1e2"),
        ("unit_price", "1000000000000.00"),
        ("unit_price", "01.00"),
        ("min_quantity", True),
        ("min_quantity", 1.5),
        ("min_quantity", 0),
        ("min_quantity", 2147483648),
        ("product_id", 1),
        ("product_id", None),
        ("product_id", "01"),
        ("product_id", "9223372036854775808"),
        ("currency", "USD"),
        ("reason", "short"),
        ("reason", "bad\0reason"),
        ("buyer_id", False),
        ("operation_id", "11111111-1111-4111-8111-11111111111A"),
    ],
)
async def test_price_rule_wire_rejects_nonexact_values(field, value):
    with pytest.raises(ValidationError):
        PriceRuleCreate.model_validate(body(**{field: value}))


async def test_price_rule_wire_money_has_two_decimals_and_immutable_selectors_are_not_patchable():
    parsed = PriceRuleCreate.model_validate(body(unit_price="999999999999.9"))
    assert parsed.unit_price == Decimal("999999999999.90")
    assert parsed.model_dump(mode="json")["unit_price"] == "999999999999.90"
    for changes in [
        {},
        {"unit_price": None},
        {"active": None},
        {"product_id": "9"},
        {"min_quantity": 4},
        {"buyer_id": "9"},
        {"currency": "USD"},
        {"unit_price": "2.222"},
    ]:
        with pytest.raises(ValidationError):
            PriceRulePatch.model_validate(
                {"expected_version": 1, "reason": "Documented reason", **changes}
            )
    assert (
        PriceRulePatch.model_validate(
            {"expected_version": 1, "reason": "Documented reason", "unit_price": "0.01"}
        ).model_dump(mode="json")["unit_price"]
        == "0.01"
    )


@pytest.mark.parametrize("target", ["buyer", "category"])
async def test_duplicate_target_threshold_race_one_winner(actors, target):
    async with engine.begin() as db:
        cat = await category(db, actors["integration-admin"])
    args = {"buyer_id": actors["integration-buyer"]} if target == "buyer" else {"category_id": cat}
    async with engine.connect() as first:
        tx = await first.begin()
        identity = await rule(first, actors["integration-admin"], **args)

        async def second():
            async with engine.begin() as db:
                return await rule(db, actors["integration-admin"], **args)

        loser = asyncio.create_task(second())
        try:
            waiting = 0
            for _ in range(100):
                async with engine.connect() as observer:
                    waiting = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'INSERT INTO customer_price_rules%'"
                        )
                    )
                if waiting:
                    break
                await asyncio.sleep(0.01)
            assert waiting == 1
            await tx.commit()
            with pytest.raises(IntegrityError) as error:
                await loser
            assert error.value.orig.sqlstate == "23505"
        finally:
            if tx.is_active:
                await tx.rollback()
            await asyncio.gather(loser, return_exceptions=True)
    async with engine.begin() as db:
        assert await db.scalar(text("SELECT count(*) FROM customer_price_rules")) == 1
        await db.execute(
            text("UPDATE customer_price_rules SET active=false,version=version+1 WHERE id=:id"),
            {"id": identity},
        )
        with pytest.raises(IntegrityError):
            async with db.begin_nested():
                await rule(db, actors["integration-admin"], **args)
        await db.execute(
            text("UPDATE customer_price_rules SET active=true,version=version+1 WHERE id=:id"),
            {"id": identity},
        )
        assert (
            await db.execute(
                text("SELECT active,version FROM customer_price_rules WHERE id=:id"),
                {"id": identity},
            )
        ).one() == (True, 3)


@pytest.mark.parametrize(
    "assignment",
    [
        "product_id=9223372036854775807",
        "buyer_id=9223372036854775807",
        "min_quantity=min_quantity+1",
        "price_unit='box'",
        "pieces_per_unit=12",
        "custom_unit_label='different'",
        "inventory_unit_version=inventory_unit_version+1",
        "currency='USD'",
        "created_by=9223372036854775807",
        "creation_operation_id=gen_random_uuid()",
        "creation_request_hash=repeat('b',64)",
        "created_at=created_at+interval '1 second'",
    ],
)
async def test_rule_basis_is_immutable(actors, assignment):
    async with engine.begin() as db:
        identity = await rule(db, actors["integration-admin"], buyer_id=actors["integration-buyer"])
        before = await db.scalar(
            text("SELECT to_jsonb(r) FROM customer_price_rules r WHERE id=:id"), {"id": identity}
        )
        with pytest.raises(IntegrityError) as error:
            async with db.begin_nested():
                await db.execute(
                    text(
                        f"UPDATE customer_price_rules SET version=version+1,{assignment} WHERE id=:id"
                    ),
                    {"id": identity},
                )
        assert error.value.orig.sqlstate == "23514"
        assert (
            await db.scalar(
                text("SELECT to_jsonb(r) FROM customer_price_rules r WHERE id=:id"),
                {"id": identity},
            )
            == before
        )


async def test_rule_money_activity_only_amendments_require_exact_next_version_and_no_delete(actors):
    async with engine.begin() as db:
        identity = await rule(db, actors["integration-admin"], buyer_id=actors["integration-buyer"])
        for statement in [
            "UPDATE customer_price_rules SET unit_price=80",
            "UPDATE customer_price_rules SET version=version+2,unit_price=80",
            "DELETE FROM customer_price_rules",
        ]:
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    await db.execute(text(statement))
        await db.execute(
            text(
                "UPDATE customer_price_rules SET unit_price=80.25,active=false,version=version+1 WHERE id=:id"
            ),
            {"id": identity},
        )
        assert (
            await db.execute(
                text("SELECT unit_price,active,version FROM customer_price_rules WHERE id=:id"),
                {"id": identity},
            )
        ).one() == (Decimal("80.25"), False, 2)


async def test_no_historical_price_or_unit_snapshot_backfill(actors):
    async with engine.connect() as db:
        tx = await db.begin()
        try:
            # Seed real order/line history in the same disposable transaction before
            # replaying frozen upgrade; every old commercial/unit field stays exact.
            await db.execute(
                text(
                    "INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency,business_type_snapshot) VALUES('RULE-SNAPSHOT',:buyer,100,1,'delivered','LKR','Historic type')"
                ),
                {"buyer": actors["integration-buyer"]},
            )
            order = await db.scalar(
                text("SELECT id FROM orders WHERE order_number='RULE-SNAPSHOT'")
            )
            product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
            await db.execute(
                text(
                    "INSERT INTO order_items(order_id,product_id,sku,product_name,pack,quantity,unit_price,fulfilled_quantity,price_unit,pieces_per_unit) VALUES(:order,:product,'INT-TEA','Historic tea','old pack',1,100,1,'each',1)"
                ),
                {"order": order, "product": product},
            )
            before = await commercial_facts(db)
            await rule(
                db,
                actors["integration-admin"],
                buyer_id=actors["integration-buyer"],
                price=Decimal("50.00"),
            )
            facts = await db.scalar(
                text("SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM customer_price_rules r")
            )

            def replay(connection):
                with Operations.context(MigrationContext.configure(connection)):
                    migration().downgrade()
                    migration().upgrade()
                    migration().upgrade()

            await db.run_sync(replay)
            assert await commercial_facts(db) == before
            assert (
                await db.scalar(
                    text("SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM customer_price_rules r")
                )
                == facts
            )
        finally:
            await tx.rollback()


async def test_rule_uuid_is_reserved_against_other_pricing_commands(actors):
    operation = uuid4()
    async with engine.begin() as db:
        await rule(
            db,
            actors["integration-admin"],
            buyer_id=actors["integration-buyer"],
            operation=operation,
        )
        with pytest.raises(HTTPException) as error:
            await assert_pricing_operation_unused(db, operation)
        assert error.value.status_code == 409 and error.value.detail == {
            "code": "OPERATION_CONFLICT"
        }


async def test_price_context_fence_is_distinct_from_policy_and_shared_readers_block_writer():
    assert PRICING_CONTEXT_LOCK != POLICY_LOCK
    async with engine.connect() as first, engine.connect() as second:
        tx1 = await first.begin()
        tx2 = await second.begin()
        await lock_pricing_context(first, shared=True)
        await lock_pricing_context(second, shared=True)
        entered = asyncio.Event()

        async def writer():
            async with engine.begin() as db:
                await lock_pricing_context(db)
                entered.set()

        task = asyncio.create_task(writer())
        try:
            waiting = 0
            for _ in range(100):
                async with engine.connect() as observer:
                    waiting = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT pg_advisory_xact_lock(%'"
                        )
                    )
                if waiting:
                    break
                await asyncio.sleep(0.01)
            assert waiting == 1 and not entered.is_set()
            await tx1.commit()
            assert not entered.is_set()
            await tx2.commit()
            await asyncio.wait_for(task, 5)
            assert entered.is_set()
        finally:
            if tx1.is_active:
                await tx1.rollback()
            if tx2.is_active:
                await tx2.rollback()
            await asyncio.gather(task, return_exceptions=True)


@pytest.mark.parametrize(
    "changes",
    [
        {"product": 9223372036854775807},
        {"buyer": 9223372036854775807},
        {"actor": 9223372036854775807},
    ],
)
async def test_price_rule_references_are_restrictive_real_foreign_keys(actors, changes):
    actor = changes.get("actor", actors["integration-admin"])
    rest = {key: value for key, value in changes.items() if key != "actor"}
    async with engine.begin() as db:
        with pytest.raises(IntegrityError) as error:
            async with db.begin_nested():
                await rule(db, actor, buyer_id=actors["integration-buyer"], **rest)
        assert error.value.orig.sqlstate == "23503"


async def test_rule_storage_alone_does_not_apply_contextual_prices(actors):
    from datetime import datetime, timezone
    from types import SimpleNamespace

    from app.modules.catalog.pricing import resolve_product_price

    async with engine.begin() as db:
        await rule(
            db,
            actors["integration-admin"],
            buyer_id=actors["integration-buyer"],
            price=Decimal("0.01"),
        )
        product = (
            (
                await db.execute(
                    text(
                        "SELECT price,old_price,offer_price,offer_starts_at,offer_ends_at,active FROM products WHERE sku='INT-TEA'"
                    )
                )
            )
            .mappings()
            .one()
        )
        result = resolve_product_price(SimpleNamespace(**product), datetime.now(timezone.utc))
        assert result.effective_price == product["price"]
        assert await db.scalar(text("SELECT version FROM pricing_revision WHERE id=1")) == 1


PRICING_PERMISSIONS = [
    "pricing.rules.manage",
    "catalog.prices.write",
    "catalog.read",
    "inventory.read",
    "buyers.read",
]
RULE_URL = "/api/v1/admin/pricing-rules"
AUTH = {"Authorization": "Bearer admin-token"}


async def rule_body(actors, **changes):
    async with engine.connect() as db:
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
    return body(
        **{"product_id": str(product), "buyer_id": str(actors["integration-buyer"]), **changes}
    )


async def rule_facts():
    async with engine.connect() as db:
        return {
            "rules": (
                await db.execute(text("SELECT to_jsonb(r) FROM customer_price_rules r ORDER BY id"))
            )
            .scalars()
            .all(),
            "revision": await db.scalar(text("SELECT version FROM pricing_revision WHERE id=1")),
            "audits": (
                await db.execute(
                    text(
                        "SELECT to_jsonb(a) FROM audit_events a WHERE target_type='customer_price_rule' ORDER BY id"
                    )
                )
            )
            .scalars()
            .all(),
        }


async def create_rule_http(api_client, actors, *, headers=None, **changes):
    response = await api_client.post(
        RULE_URL, headers=headers or AUTH, json=await rule_body(actors, **changes)
    )
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize(
    "grants",
    [
        [],
        ["buyers.read"],
        ["catalog.prices.write"],
        ["pricing.rules.manage"],
        ["pricing.rules.manage", "buyers.read"],
        ["pricing.rules.manage", "catalog.prices.write"],
    ],
)
async def test_price_rule_management_requires_all_prerequisites(api_client, actors, grants):
    from .test_access_control import assign_role

    await assign_role(grants)
    before = await rule_facts()
    assert (await api_client.get(RULE_URL, headers=AUTH)).status_code == 403
    response = await api_client.post(RULE_URL, headers=AUTH, json=await rule_body(actors))
    assert response.status_code == 403, response.text
    assert await rule_facts() == before


async def test_nonmonotonic_bands_rejected_without_revision_change(api_client, actors):
    from .test_access_control import assign_role

    await assign_role(PRICING_PERMISSIONS)
    low = await create_rule_http(api_client, actors, min_quantity=1, unit_price="100.00")
    high = await create_rule_http(api_client, actors, min_quantity=10, unit_price="80.00")
    before = await rule_facts()
    invalid = await api_client.post(
        RULE_URL, headers=AUTH, json=await rule_body(actors, min_quantity=5, unit_price="120.00")
    )
    assert invalid.status_code == 422 and invalid.json()["code"] == "PRICE_BAND_NON_MONOTONIC", (
        invalid.text
    )
    patch = await api_client.patch(
        f"{RULE_URL}/{low['id']}",
        headers=AUTH,
        json={
            "expected_version": 1,
            "unit_price": "70.00",
            "reason": "Documented lower quantity change",
        },
    )
    assert patch.status_code == 422 and patch.json()["code"] == "PRICE_BAND_NON_MONOTONIC", (
        patch.text
    )
    assert await rule_facts() == before
    noop = await api_client.patch(
        f"{RULE_URL}/{high['id']}",
        headers=AUTH,
        json={
            "expected_version": 1,
            "unit_price": "80",
            "active": True,
            "reason": "Documented same value review",
        },
    )
    assert noop.status_code == 200 and noop.json()["status"] == "noop", noop.text
    assert await rule_facts() == before
    stale = await api_client.patch(
        f"{RULE_URL}/{high['id']}",
        headers=AUTH,
        json={
            "expected_version": 2,
            "unit_price": "80.00",
            "reason": "Documented stale same value review",
        },
    )
    assert stale.status_code == 409 and stale.json()["code"] == "VERSION_CONFLICT", stale.text
    assert await rule_facts() == before


async def test_price_rule_update_is_atomic_and_listed_as_exact_money(api_client, actors):
    from .test_access_control import assign_role

    await assign_role(PRICING_PERMISSIONS)
    created = await create_rule_http(api_client, actors, unit_price="100.5")
    patched = await api_client.patch(
        f"{RULE_URL}/{created['id']}",
        headers=AUTH,
        json={
            "expected_version": 1,
            "unit_price": "90.25",
            "reason": "Documented negotiated rule revision",
        },
    )
    assert patched.status_code == 200 and patched.json() == {
        "id": created["id"],
        "version": 2,
        "status": "updated",
    }, patched.text
    response = await api_client.get(
        RULE_URL, headers=AUTH, params={"buyer_id": str(actors["integration-buyer"])}
    )
    assert (
        response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    ), response.text
    data = response.json()
    assert data["page"] == 1 and data["limit"] == 25 and data["total_count"] == 1
    assert data["rows"][0]["unit_price"] == "90.25" and data["rows"][0]["currency"] == "LKR"
    assert "reason" not in data["rows"][0] and "created_by" not in data["rows"][0]
    facts = await rule_facts()
    assert facts["revision"] == 3 and len(facts["audits"]) == 2
    assert facts["audits"][-1]["previous_values"]["unit_price"] == "100.50"
    assert facts["audits"][-1]["new_values"]["pricing_revision"] == 3


@pytest.mark.parametrize(
    "kind",
    ["inactive_buyer", "nonbuyer", "inactive_category", "inactive_product", "basis_mismatch"],
)
async def test_inactive_target_and_unit_mismatch_rejected(api_client, actors, kind):
    from .test_access_control import assign_role

    await assign_role(PRICING_PERMISSIONS)
    created = await create_rule_http(api_client, actors)
    async with engine.begin() as db:
        if kind == "inactive_buyer":
            await db.execute(
                text("UPDATE portal_users SET status='disabled' WHERE id=:id"),
                {"id": actors["integration-buyer"]},
            )
        if kind == "inactive_product":
            await db.execute(text("UPDATE products SET active=false WHERE sku='INT-TEA'"))
        if kind == "basis_mismatch":
            await db.execute(
                text(
                    "UPDATE products SET inventory_unit_version=inventory_unit_version+1 WHERE sku='INT-TEA'"
                )
            )
    before = await rule_facts()
    target = {}
    if kind == "nonbuyer":
        target = {"buyer_id": str(actors["integration-admin"])}
    if kind == "inactive_category":
        async with engine.begin() as db:
            cat = await category(db, actors["integration-admin"])
            await db.execute(
                text("UPDATE customer_categories SET active=false,version=version+1 WHERE id=:id"),
                {"id": cat},
            )
        target = {"buyer_id": None, "customer_category_id": str(cat)}
    response = await api_client.post(
        RULE_URL, headers=AUTH, json=await rule_body(actors, min_quantity=10, **target)
    )
    code = "PRICE_UNIT_MISMATCH" if kind == "basis_mismatch" else "PRICE_RULE_TARGET_INVALID"
    assert response.status_code == 422 and response.json()["code"] == code, response.text
    assert await rule_facts() == before
    if kind == "basis_mismatch":
        patch = await api_client.patch(
            f"{RULE_URL}/{created['id']}",
            headers=AUTH,
            json={
                "expected_version": 1,
                "active": False,
                "reason": "Documented unit mismatch review",
            },
        )
        assert patch.status_code == 422 and patch.json()["code"] == code, patch.text


async def test_rule_creation_replay_is_actor_body_bound_and_original_after_patch(
    api_client, actors
):
    from .test_access_control import assign_role

    await assign_role(PRICING_PERMISSIONS)
    original = await rule_body(actors)
    first = await api_client.post(RULE_URL, headers=AUTH, json=original)
    assert first.status_code == 200, first.text
    created = first.json()
    patch = await api_client.patch(
        f"{RULE_URL}/{created['id']}",
        headers=AUTH,
        json={"expected_version": 1, "active": False, "reason": "Documented rule archive"},
    )
    assert patch.status_code == 200, patch.text
    before = await rule_facts()
    replay = await api_client.post(RULE_URL, headers=AUTH, json=original)
    assert replay.status_code == 200 and replay.json() == {**created, "replayed": True}, replay.text
    wrong = await api_client.post(RULE_URL, headers=AUTH, json={**original, "unit_price": "1.00"})
    assert wrong.status_code == 409 and wrong.json()["code"] == "OPERATION_CONFLICT", wrong.text
    duplicate = await api_client.post(
        RULE_URL, headers=AUTH, json={**original, "operation_id": str(uuid4())}
    )
    assert duplicate.status_code == 409 and duplicate.json()["code"] == "PRICE_RULE_BAND_EXISTS", (
        duplicate.text
    )
    assert await rule_facts() == before
    reactivate = await api_client.patch(
        f"{RULE_URL}/{created['id']}",
        headers=AUTH,
        json={
            "expected_version": 2,
            "active": True,
            "reason": "Documented existing rule reactivation",
        },
    )
    assert reactivate.status_code == 200 and reactivate.json()["version"] == 3, reactivate.text


@pytest.mark.parametrize("failure", ["audit", "commit"])
@pytest.mark.parametrize("action", ["create", "patch"])
async def test_price_rule_finalization_failure_rolls_back_every_effect(
    api_client, actors, monkeypatch, failure, action
):
    from app.modules.administration import pricing_service
    from sqlalchemy.ext.asyncio import AsyncSession

    from .test_access_control import assign_role

    await assign_role(PRICING_PERMISSIONS)
    created = await create_rule_http(api_client, actors) if action == "patch" else None
    before = await rule_facts()

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic rule finalization failure")

    monkeypatch.setattr(
        pricing_service if failure == "audit" else AsyncSession,
        "record_event" if failure == "audit" else "commit",
        fail,
    )
    response = (
        await api_client.post(RULE_URL, headers=AUTH, json=await rule_body(actors))
        if created is None
        else await api_client.patch(
            f"{RULE_URL}/{created['id']}",
            headers=AUTH,
            json={
                "expected_version": 1,
                "unit_price": "90.00",
                "reason": "Documented rollback proof",
            },
        )
    )
    assert response.status_code == 500, response.text
    assert await rule_facts() == before


@pytest.mark.parametrize(
    "query",
    [
        "buyer_id=01",
        "product_id=0",
        "customer_category_id=9223372036854775808",
        "buyer_id=1&customer_category_id=2",
        "limit=101",
        "page=0",
        "active=invalid",
    ],
)
async def test_rule_list_rejects_invalid_scope_instead_of_broadening(api_client, query):
    from .test_access_control import assign_role

    await assign_role(PRICING_PERMISSIONS)
    response = await api_client.get(f"{RULE_URL}?{query}", headers=AUTH)
    assert response.status_code == 422 and "rows" not in response.json(), response.text


async def test_rule_creation_uuid_race_has_one_effect_and_stale_patch_one_winner(
    api_client, actors
):
    from .test_access_control import assign_role

    await assign_role(PRICING_PERMISSIONS)
    original = await rule_body(actors)
    results = await asyncio.gather(
        *(api_client.post(RULE_URL, headers=AUTH, json=original) for _ in range(2))
    )
    assert all(response.status_code == 200 for response in results), [
        (r.status_code, r.text) for r in results
    ]
    assert sorted(r.json()["replayed"] for r in results) == [False, True]
    identity = results[0].json()["id"]
    assert (await rule_facts())["revision"] == 2
    patches = await asyncio.gather(
        *(
            api_client.patch(
                f"{RULE_URL}/{identity}",
                headers=AUTH,
                json={
                    "expected_version": 1,
                    "unit_price": price,
                    "reason": "Concurrent documented private amendment",
                },
            )
            for price in ["80.00", "90.00"]
        )
    )
    assert sorted(r.status_code for r in patches) == [200, 409], [
        (r.status_code, r.text) for r in patches
    ]
    facts = await rule_facts()
    assert facts["revision"] == 3 and len(facts["rules"]) == 1 and len(facts["audits"]) == 2


async def test_archived_rule_reactivation_checks_other_active_bands(api_client, actors):
    from .test_access_control import assign_role

    await assign_role(PRICING_PERMISSIONS)
    low = await create_rule_http(api_client, actors, min_quantity=1, unit_price="100.00")
    high = await create_rule_http(api_client, actors, min_quantity=10, unit_price="80.00")
    archived = await api_client.patch(
        f"{RULE_URL}/{low['id']}",
        headers=AUTH,
        json={"expected_version": 1, "active": False, "reason": "Documented band archive"},
    )
    assert archived.status_code == 200, archived.text
    amended = await api_client.patch(
        f"{RULE_URL}/{high['id']}",
        headers=AUTH,
        json={
            "expected_version": 1,
            "unit_price": "120.00",
            "reason": "Documented single active band",
        },
    )
    assert amended.status_code == 200, amended.text
    before = await rule_facts()
    reactivated = await api_client.patch(
        f"{RULE_URL}/{low['id']}",
        headers=AUTH,
        json={
            "expected_version": 2,
            "active": True,
            "reason": "Documented full band reactivation review",
        },
    )
    assert (
        reactivated.status_code == 422 and reactivated.json()["code"] == "PRICE_BAND_NON_MONOTONIC"
    ), reactivated.text
    assert await rule_facts() == before


async def test_rule_session_revocation_denies_replay_without_effect(api_client, actors):
    from .test_access_control import assign_role

    await assign_role(PRICING_PERMISSIONS)
    original = await rule_body(actors)
    created = await api_client.post(RULE_URL, headers=AUTH, json=original)
    assert created.status_code == 200, created.text
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    before = await rule_facts()
    replay = await api_client.post(RULE_URL, headers=AUTH, json=original)
    assert replay.status_code == 401, replay.text
    assert await rule_facts() == before


async def test_rules_reader_does_not_exist_for_buyers(api_client, monkeypatch):
    from .test_access_control import install_real_verifier

    token = install_real_verifier(monkeypatch)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('integration-buyer','Buyer','buyer@example.com',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('integration-buyer-session','integration-buyer','synthetic-buyers-rule-read',NOW()+INTERVAL '1 day',NOW())"
            )
        )
    headers = {"Authorization": "Bearer " + token("integration-buyer", "integration-buyer-session")}
    response = await api_client.get(RULE_URL, headers=headers)
    assert response.status_code == 403 and "rows" not in response.json(), response.text
    assert (await api_client.get("/api/v1/buyer/pricing-rules", headers=headers)).status_code == 404


async def test_rule_support_write_denied_with_real_signed_target(api_client, actors, monkeypatch):
    import json

    from .test_access_control import assign_role, install_real_verifier

    await assign_role(PRICING_PERMISSIONS)
    payload = await rule_body(actors)
    token = install_real_verifier(monkeypatch)
    grant = str(uuid4())
    async with engine.begin() as db:
        operator = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        await db.execute(
            text(
                "INSERT INTO auth_verifications(id,identifier,value,expires_at,created_at,updated_at) VALUES(:id,:identifier,:value,NOW()+INTERVAL '10 minutes',NOW(),NOW())"
            ),
            {
                "id": grant,
                "identifier": "support-session:" + grant,
                "value": json.dumps(
                    {
                        "actor_session_id": "integration-super-session",
                        "target_auth_id": "integration-admin",
                        "role": "admin",
                    }
                ),
            },
        )
    headers = {
        "Authorization": "Bearer "
        + token(
            "integration-admin",
            "integration-super-session",
            role="admin",
            mfa=True,
            support_session_id=grant,
            support_actor_id=operator,
            support_target_id=actors["integration-admin"],
            support_role="admin",
            super_admin_elevated=False,
        )
    }
    before = await rule_facts()
    response = await api_client.post(RULE_URL, headers=headers, json=payload)
    assert (
        response.status_code == 403
        and response.json()["code"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
    ), response.text
    assert await rule_facts() == before


async def test_rule_actor_refresh_after_waiting_pricing_fence(api_client, actors):
    from .test_access_control import assign_role

    await assign_role(PRICING_PERMISSIONS)
    payload = await rule_body(actors)
    async with engine.connect() as holder:
        tx = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        task = asyncio.create_task(api_client.post(RULE_URL, headers=AUTH, json=payload))
        try:
            waits = 0
            for _ in range(100):
                async with engine.connect() as observer:
                    waits = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT pg_advisory_xact_lock(%'"
                        )
                    )
                if waits:
                    break
                await asyncio.sleep(0.01)
            assert waits == 1
            # External authoritative session deletion, deliberately bypassing the
            # canonical policy fence only in this isolated security fixture.
            async with engine.begin() as revoker:
                await revoker.execute(
                    text("DELETE FROM auth_sessions WHERE id='integration-admin-session'")
                )
            await tx.commit()
            response = await task
            assert response.status_code == 401, response.text
        finally:
            if tx.is_active:
                await tx.rollback()
            await asyncio.gather(task, return_exceptions=True)
    facts = await rule_facts()
    assert facts["rules"] == [] and facts["revision"] == 1 and facts["audits"] == []


async def test_catalog_commands_bump_revision_only_on_effective_commercial_change(
    api_client, actors
):
    from .test_access_control import assign_role

    await assign_role([*PRICING_PERMISSIONS, "catalog.write", "inventory.adjust"])
    async with engine.connect() as db:
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
    path = f"/api/v1/admin/products/{product}"
    initial = (await api_client.get(path, headers=AUTH)).json()
    changed = await api_client.patch(
        path, headers=AUTH, json={"expected_updated_at": initial["updatedAt"], "price": "120.00"}
    )
    assert changed.status_code == 200, changed.text
    assert (await rule_facts())["revision"] == 2
    current = changed.json()["product"]
    noop = await api_client.patch(
        path, headers=AUTH, json={"expected_updated_at": current["updatedAt"], "price": "120.00"}
    )
    assert noop.status_code == 200, noop.text
    assert (await rule_facts())["revision"] == 2
    current = noop.json()["product"]
    label = await api_client.patch(
        path,
        headers=AUTH,
        json={"expected_updated_at": current["updatedAt"], "name": "New synthetic label"},
    )
    assert label.status_code == 200, label.text
    assert (await rule_facts())["revision"] == 2
    archive = await api_client.patch(
        path + "/status",
        headers=AUTH,
        json={"active": False, "reason": "Documented catalog archive"},
    )
    assert archive.status_code == 200, archive.text
    assert (await rule_facts())["revision"] == 3


@pytest.mark.parametrize("path", ["/api/v1/admin/products/bulk-upsert", "/api/v1/admin/catalog"])
async def test_bulk_catalog_prices_increment_one_revision_per_effective_command(
    api_client, ledger_virtual_locations, path
):
    from .test_access_control import assign_role

    await assign_role(
        [*PRICING_PERMISSIONS, "catalog.write", "inventory.adjust", "media.read", "media.write"]
    )
    payload = {
        "products": [
            {
                "sku": "INT-TEA",
                "name": "Synthetic existing tea",
                "category": "GENERAL HOUSEHOLDS",
                "price": "90.00",
            },
            {
                "sku": "RULE-REV-NEW",
                "name": "Synthetic new tea",
                "category": "GENERAL HOUSEHOLDS",
                "price": "120.00",
                "stock": 0,
            },
        ]
    }
    send = api_client.put if path.endswith("/catalog") else api_client.post
    response = await send(path, headers=AUTH, json=payload)
    assert response.status_code == 200, response.text
    assert (await rule_facts())["revision"] == 2
    noop = await send(path, headers=AUTH, json=payload)
    assert noop.status_code == 200, noop.text
    assert (await rule_facts())["revision"] == 2
    for row in payload["products"]:
        row["price"] = "95.00"
    amended = await send(path, headers=AUTH, json=payload)
    assert amended.status_code == 200, amended.text
    assert (await rule_facts())["revision"] == 3
    payload["products"][1]["price"] = "-1.00"
    failed = await send(path, headers=AUTH, json=payload)
    assert failed.status_code == 422, failed.text
    assert (await rule_facts())["revision"] == 3


async def test_rule_and_catalog_write_wait_before_target_and_product_locks(api_client, actors):
    from .test_access_control import assign_role

    await assign_role([*PRICING_PERMISSIONS, "catalog.write", "inventory.adjust"])
    payload = await rule_body(actors)
    path = f"/api/v1/admin/products/{payload['product_id']}"
    current = (await api_client.get(path, headers=AUTH)).json()
    async with engine.connect() as holder:
        tx = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        tasks = [
            asyncio.create_task(api_client.post(RULE_URL, headers=AUTH, json=payload)),
            asyncio.create_task(
                api_client.patch(
                    path,
                    headers=AUTH,
                    json={"expected_updated_at": current["updatedAt"], "price": "120.00"},
                )
            ),
        ]
        try:
            waits = 0
            for _ in range(100):
                async with engine.connect() as observer:
                    waits = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT pg_advisory_xact_lock(%'"
                        )
                    )
                if waits >= 2:
                    break
                await asyncio.sleep(0.01)
            assert waits == 2
            async with engine.begin() as probe:
                await probe.execute(
                    text("SELECT id FROM portal_users WHERE id=:id FOR UPDATE NOWAIT"),
                    {"id": actors["integration-buyer"]},
                )
                await probe.execute(
                    text("SELECT id FROM products WHERE id=:id FOR UPDATE NOWAIT"),
                    {"id": int(payload["product_id"])},
                )
            await tx.commit()
            responses = await asyncio.wait_for(asyncio.gather(*tasks), 10)
            assert all(r.status_code == 200 for r in responses), [
                (r.status_code, r.text) for r in responses
            ]
        finally:
            if tx.is_active:
                await tx.rollback()
            await asyncio.gather(*tasks, return_exceptions=True)
    assert (await rule_facts())["revision"] == 3


async def test_rule_update_and_checkout_share_one_fence_order(
    api_client, actors, ledger_virtual_locations, monkeypatch
):
    from app.modules.inventory.bootstrap import initialize_product_inventory, read_opening_products
    from app.platform.database.database import async_session

    from .test_access_control import assign_role, install_real_verifier

    await assign_role(PRICING_PERMISSIONS)
    token = install_real_verifier(monkeypatch)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('integration-buyer','Buyer','buyer@example.com',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('integration-buyer-session','integration-buyer','synthetic-fenced-checkout',NOW()+INTERVAL '1 day',NOW())"
            )
        )
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
    async with async_session() as db, db.begin():
        opening = (await read_opening_products(db, product_id=product))[0]
        await initialize_product_inventory(db, opening)
    admin = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="admin", mfa=True)
    }
    buyer = {"Authorization": "Bearer " + token("integration-buyer", "integration-buyer-session")}
    payload = await rule_body(actors)
    async with engine.connect() as holder:
        tx = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        tasks = [
            asyncio.create_task(api_client.post(RULE_URL, headers=admin, json=payload)),
            asyncio.create_task(
                api_client.post(
                    "/api/v1/orders",
                    headers={**buyer, "Idempotency-Key": "fenced-checkout"},
                    json={"items": [{"product_id": product, "quantity": 1}]},
                )
            ),
        ]
        try:
            waits = 0
            for _ in range(100):
                async with engine.connect() as observer:
                    waits = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT pg_advisory_xact_lock%'"
                        )
                    )
                if waits >= 2:
                    break
                await asyncio.sleep(0.01)
            assert waits == 2
            async with engine.begin() as probe:
                await probe.execute(
                    text("SELECT id FROM portal_users WHERE id=:id FOR UPDATE NOWAIT"),
                    {"id": actors["integration-buyer"]},
                )
                await probe.execute(
                    text("SELECT id FROM products WHERE id=:id FOR UPDATE NOWAIT"), {"id": product}
                )
            await tx.commit()
            responses = await asyncio.wait_for(asyncio.gather(*tasks), 10)
            assert [r.status_code for r in responses] == [200, 200], [
                (r.status_code, r.text) for r in responses
            ]
        finally:
            if tx.is_active:
                await tx.rollback()
            await asyncio.gather(*tasks, return_exceptions=True)
    assert (await rule_facts())["revision"] == 2
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 1
        assert (
            await db.scalar(text("SELECT count(*) FROM inventory_commands WHERE kind='reserve'"))
            == 1
        )


@pytest.mark.parametrize("action", ["patch", "create", "bulk"])
async def test_catalog_session_revocation_after_pricing_wait_has_no_write(
    api_client, actors, ledger_virtual_locations, action
):
    from .test_access_control import assign_role

    await assign_role(
        [*PRICING_PERMISSIONS, "catalog.write", "inventory.adjust", "media.read", "media.write"]
    )
    payload = await rule_body(actors)
    path = f"/api/v1/admin/products/{payload['product_id']}"
    current = (await api_client.get(path, headers=AUTH)).json()
    async with engine.connect() as holder:
        tx = await holder.begin()
        await holder.execute(text("SELECT pg_advisory_xact_lock(6401042902)"))
        if action == "patch":
            request = api_client.patch(
                path,
                headers=AUTH,
                json={"expected_updated_at": current["updatedAt"], "price": "120.00"},
            )
        else:
            row = {
                "sku": "WAIT-CREATE" if action == "create" else "INT-TEA",
                "name": "Synthetic waiting writer",
                "category": "GENERAL HOUSEHOLDS",
                "price": "120.00",
            }
            request = api_client.post(
                "/api/v1/admin/products"
                if action == "create"
                else "/api/v1/admin/products/bulk-upsert",
                headers=AUTH,
                json=row if action == "create" else {"products": [row]},
            )
        task = asyncio.create_task(request)
        try:
            waits = 0
            for _ in range(100):
                async with engine.connect() as observer:
                    waits = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT pg_advisory_xact_lock(%'"
                        )
                    )
                if waits:
                    break
                await asyncio.sleep(0.01)
            assert waits == 1
            async with engine.begin() as revoker:
                await revoker.execute(
                    text("DELETE FROM auth_sessions WHERE id='integration-admin-session'")
                )
            await tx.commit()
            response = await task
            assert response.status_code == 401, response.text
        finally:
            if tx.is_active:
                await tx.rollback()
            await asyncio.gather(task, return_exceptions=True)
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM products")) == 1
        assert await db.scalar(text("SELECT price FROM products WHERE sku='INT-TEA'")) == Decimal(
            "100.00"
        )
        assert await db.scalar(text("SELECT count(*) FROM inventory_commands")) == 0
        assert await db.scalar(text("SELECT version FROM pricing_revision WHERE id=1")) == 1


async def test_rule_creation_does_not_treat_active_offer_as_monotonic_band(api_client, actors):
    from .test_access_control import assign_role

    await assign_role(PRICING_PERMISSIONS)
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE products SET offer_price=50,offer_starts_at=NOW()-INTERVAL '1 day',offer_ends_at=NOW()+INTERVAL '1 day' WHERE sku='INT-TEA'"
            )
        )
    response = await api_client.post(
        RULE_URL, headers=AUTH, json=await rule_body(actors, unit_price="80.00")
    )
    assert response.status_code == 200, response.text
    assert (await rule_facts())["revision"] == 2


async def test_rule_other_actor_cannot_replay_and_super_admin_needs_current_elevation(
    api_client, actors, monkeypatch
):
    import time

    from .test_access_control import assign_role, install_real_verifier

    await assign_role(PRICING_PERMISSIONS)
    original = await rule_body(actors)
    first = await api_client.post(RULE_URL, headers=AUTH, json=original)
    assert first.status_code == 200, first.text
    token = install_real_verifier(monkeypatch)
    now = int(time.time())

    def headers(until):
        return {
            "Authorization": "Bearer "
            + token(
                "integration-super",
                "integration-super-session",
                role="super_admin",
                mfa=True,
                super_admin_elevated=True,
                super_admin_elevated_at=now,
                super_admin_elevated_until=until,
            )
        }

    before = await rule_facts()
    wrong = await api_client.post(RULE_URL, headers=headers(now + 3600), json=original)
    assert wrong.status_code == 409 and wrong.json()["code"] == "OPERATION_CONFLICT", wrong.text
    assert "replayed" not in wrong.json() and await rule_facts() == before
    payload = {**original, "operation_id": str(uuid4()), "min_quantity": 10, "unit_price": "80.00"}
    authorized = await api_client.post(RULE_URL, headers=headers(now + 3600), json=payload)
    assert authorized.status_code == 200, authorized.text
    before = await rule_facts()
    denied = await api_client.post(RULE_URL, headers=headers(now - 1), json=payload)
    assert denied.status_code == 403, denied.text
    assert await rule_facts() == before


@pytest.fixture
async def context_book(actors):
    from datetime import datetime, timedelta, timezone

    instant = datetime(2026, 10, 30, 12, tzinfo=timezone.utc)
    async with engine.begin() as db:
        cat = await category(db, actors["integration-admin"])
        await db.execute(
            text(
                "INSERT INTO buyer_price_categories(buyer_id,category_id,changed_by) VALUES(:buyer,:cat,:actor)"
            ),
            {
                "buyer": actors["integration-buyer"],
                "cat": cat,
                "actor": actors["integration-admin"],
            },
        )
        await db.execute(
            text(
                "UPDATE products SET offer_price=90,offer_starts_at=:start,offer_ends_at=:end WHERE sku='INT-TEA'"
            ),
            {"start": instant - timedelta(hours=1), "end": instant + timedelta(hours=1)},
        )
        buyer_rule = await rule(
            db,
            actors["integration-admin"],
            buyer_id=actors["integration-buyer"],
            price=Decimal("85.00"),
        )
        category_rule = await rule(
            db, actors["integration-admin"], category_id=cat, qty=10, price=Decimal("80.00")
        )
        other = await db.scalar(
            text(
                "INSERT INTO portal_users(business_name,contact_name,role,status,auth_user_id) VALUES('Other pricing buyer','Other buyer','buyer','active','context-other-buyer') RETURNING id"
            )
        )
        other_rule = await rule(
            db, actors["integration-admin"], buyer_id=other, price=Decimal("1.00")
        )
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
    return {
        "buyer": actors["integration-buyer"],
        "category": cat,
        "buyer_rule": buyer_rule,
        "category_rule": category_rule,
        "other": other,
        "other_rule": other_rule,
        "product": product,
        "as_of": instant,
    }


async def load_test_pricing_context(db, actor):
    # Pure resolver tests supply a synthetic principal and hold their own fence.
    # Signed HTTP tests exercise the separate post-wait authorization boundary.
    from app.modules.catalog.customer_pricing import (
        _load_pricing_context_snapshot,
        lock_pricing_context,
    )

    await lock_pricing_context(db, shared=True)
    return await _load_pricing_context_snapshot(db, actor.id, actor.role)


def context_actor(identity, role="buyer"):
    from app.platform.auth.identity import AuthenticatedUser

    # Auth dependencies supply this effective actor in production. These are
    # owner/read-policy tests, not a replacement for signed HTTP auth tests above.
    return AuthenticatedUser(
        identity, "Synthetic context buyer", "Synthetic contact", role=role, status="active"
    )


@pytest.mark.parametrize("quantity", [1, 9, 10, 11])
@pytest.mark.parametrize("boundary", ["before", "start", "last", "end"])
@pytest.mark.parametrize("prices", [("85.00", "80.00"), ("95.00", "98.00"), ("90.00", "90.00")])
async def test_sql_python_context_price_parity(context_book, quantity, boundary, prices):
    from datetime import timedelta

    from app.modules.catalog.customer_pricing import (
        _context_price_sql,
        load_context_rules,
        resolve_context_price,
    )
    from app.modules.catalog.models import Product
    from app.platform.database.database import async_session
    from sqlalchemy import select

    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE customer_price_rules SET unit_price=:price,version=version+1 WHERE id=:id"
            ),
            {"price": Decimal(prices[0]), "id": context_book["buyer_rule"]},
        )
        await db.execute(
            text(
                "UPDATE customer_price_rules SET unit_price=:price,version=version+1 WHERE id=:id"
            ),
            {"price": Decimal(prices[1]), "id": context_book["category_rule"]},
        )
    instant = context_book["as_of"] + timedelta(
        seconds={"before": -3601, "start": -3600, "last": 3599, "end": 3600}[boundary]
    )
    async with async_session() as db, db.begin():
        context = await load_test_pricing_context(db, context_actor(context_book["buyer"]))
        product = await db.scalar(select(Product).where(Product.id == context_book["product"]))
        bands = (await load_context_rules(db, context, {product.id: quantity}))[product.id]
        python = resolve_context_price(
            product,
            context=context,
            as_of=instant,
            quantity=quantity,
            buyer_band=bands.buyer,
            category_band=bands.category,
        )
        sql = _context_price_sql(Product, context=context, as_of=instant, quantity=quantity)
        result = (
            await db.execute(
                select(sql.price, sql.source, sql.rule_id, sql.rule_version).where(
                    Product.id == product.id
                )
            )
        ).one()
        assert tuple(result) == (
            python.effective_price,
            python.price_source,
            python.price_rule_id,
            python.price_rule_version,
        )
        assert python.price_rule_id != context_book["other_rule"]
        assert python.is_scheduled_offer_active == (boundary in {"start", "last"})


async def test_other_buyer_rule_never_enters_batch_or_sql_candidates(context_book):
    from app.modules.catalog.customer_pricing import (
        context_price_expression,
        load_context_rules,
    )
    from app.modules.catalog.models import Product
    from app.platform.database.database import async_session
    from sqlalchemy import select

    async with async_session() as db, db.begin():
        first = await load_test_pricing_context(db, context_actor(context_book["buyer"]))
        selected = (await load_context_rules(db, first, {context_book["product"]: 10}))[
            context_book["product"]
        ]
        assert (
            selected.buyer.id == context_book["buyer_rule"]
            and selected.category.id == context_book["category_rule"]
        )
        value = await db.scalar(
            select(
                context_price_expression(
                    Product, context=first, as_of=context_book["as_of"], quantity=10
                )
            ).where(Product.id == context_book["product"])
        )
        assert value == Decimal("80.00")
        other = await load_test_pricing_context(db, context_actor(context_book["other"]))
        assert other.category_id is None and other.assignment_version == 0
        selected = (await load_context_rules(db, other, {context_book["product"]: 10}))[
            context_book["product"]
        ]
        assert selected.buyer.id == context_book["other_rule"] and selected.category is None
        value = await db.scalar(
            select(
                context_price_expression(
                    Product, context=other, as_of=context_book["as_of"], quantity=10
                )
            ).where(Product.id == context_book["product"])
        )
        assert value == Decimal("1.00")


@pytest.mark.parametrize("role", ["admin", "catalog_staff", "super_admin"])
async def test_staff_context_is_base_offer_even_with_an_accidental_mapping(
    context_book, actors, role
):
    from app.modules.catalog.customer_pricing import (
        context_price_expression,
        load_context_rules,
    )
    from app.modules.catalog.models import Product
    from app.platform.database.database import async_session
    from sqlalchemy import select

    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO buyer_price_categories(buyer_id,category_id,changed_by) VALUES(:id,:category,:actor)"
            ),
            {
                "id": actors["integration-admin"],
                "category": context_book["category"],
                "actor": actors["integration-admin"],
            },
        )
    async with async_session() as db, db.begin():
        context = await load_test_pricing_context(
            db, context_actor(actors["integration-admin"], role)
        )
        assert (
            context.buyer_id is None
            and context.category_id is None
            and context.assignment_version == 0
        )
        selected = (await load_context_rules(db, context, {context_book["product"]: 10}))[
            context_book["product"]
        ]
        assert (
            selected.buyer is None
            and selected.category is None
            and not selected.quantity_pricing_available
        )
        value = await db.scalar(
            select(
                context_price_expression(
                    Product, context=context, as_of=context_book["as_of"], quantity=10
                )
            ).where(Product.id == context_book["product"])
        )
        assert value == Decimal("90.00")


async def test_batch_rule_reads_are_fixed_and_quantity_availability_includes_future_bands(
    context_book,
):
    from app.modules.catalog.customer_pricing import load_context_rules
    from app.platform.database.database import async_session
    from sqlalchemy import event

    async with engine.begin() as db:
        await db.execute(
            text("UPDATE customer_price_rules SET active=false,version=version+1 WHERE id=:id"),
            {"id": context_book["buyer_rule"]},
        )
    async with async_session() as db, db.begin():
        context = await load_test_pricing_context(db, context_actor(context_book["buyer"]))
        statements = []

        def observed(*args):
            statements.append(1)

        event.listen(engine.sync_engine, "before_cursor_execute", observed)
        try:
            selected = (await load_context_rules(db, context, {context_book["product"]: 1}))[
                context_book["product"]
            ]
            assert (
                selected.buyer is None
                and selected.category is None
                and selected.quantity_pricing_available
            )
            assert len(statements) == 1
            statements.clear()
            selected = (await load_context_rules(db, context, {context_book["product"]: 10}))[
                context_book["product"]
            ]
            assert selected.category.id == context_book["category_rule"] and len(statements) == 2
        finally:
            event.remove(engine.sync_engine, "before_cursor_execute", observed)


async def test_duplicate_lines_choose_aggregate_context_band(context_book):
    from app.modules.catalog.customer_pricing import (
        aggregate_pricing_quantities,
        load_context_rules,
    )
    from app.platform.database.database import async_session

    async with async_session() as db, db.begin():
        context = await load_test_pricing_context(db, context_actor(context_book["buyer"]))
        quantities = aggregate_pricing_quantities(
            [(context_book["product"], 4), (context_book["product"], 6)]
        )
        selected = (await load_context_rules(db, context, quantities))[context_book["product"]]
        assert (
            quantities[context_book["product"]] == 10
            and selected.category.id == context_book["category_rule"]
        )


async def test_greatest_eligible_equal_price_band_retains_its_own_identity(context_book, actors):
    from app.modules.catalog.customer_pricing import (
        _context_price_sql,
        load_context_rules,
    )
    from app.modules.catalog.models import Product
    from app.platform.database.database import async_session
    from sqlalchemy import select

    async with engine.begin() as db:
        higher = await rule(
            db,
            actors["integration-admin"],
            buyer_id=context_book["buyer"],
            qty=10,
            price=Decimal("85.00"),
        )
        await db.execute(
            text("UPDATE customer_price_rules SET active=false,version=version+1 WHERE id=:id"),
            {"id": context_book["category_rule"]},
        )
    async with async_session() as db, db.begin():
        context = await load_test_pricing_context(db, context_actor(context_book["buyer"]))
        bands = (await load_context_rules(db, context, {context_book["product"]: 10}))[
            context_book["product"]
        ]
        assert bands.buyer.id == higher
        sql = _context_price_sql(Product, context=context, as_of=context_book["as_of"], quantity=10)
        row = (
            await db.execute(
                select(sql.price, sql.rule_id).where(Product.id == context_book["product"])
            )
        ).one()
        assert tuple(row) == (Decimal("85.00"), higher)


async def test_sql_invalid_selected_unit_is_unavailable_never_silent_base_fallback(context_book):
    from app.modules.catalog.customer_pricing import (
        _context_price_sql,
        load_context_rules,
        resolve_context_price,
    )
    from app.modules.catalog.models import Product
    from app.platform.database.database import async_session
    from sqlalchemy import select

    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE products SET inventory_unit_version=inventory_unit_version+1 WHERE id=:id"
            ),
            {"id": context_book["product"]},
        )
    async with async_session() as db, db.begin():
        context = await load_test_pricing_context(db, context_actor(context_book["buyer"]))
        bands = (await load_context_rules(db, context, {context_book["product"]: 10}))[
            context_book["product"]
        ]
        product = await db.scalar(select(Product).where(Product.id == context_book["product"]))
        with pytest.raises(ValueError, match="PRICE_UNIT_MISMATCH"):
            resolve_context_price(
                product,
                context=context,
                as_of=context_book["as_of"],
                quantity=10,
                buyer_band=bands.buyer,
                category_band=bands.category,
            )
        sql = _context_price_sql(Product, context=context, as_of=context_book["as_of"], quantity=10)
        row = (
            await db.execute(
                select(sql.price, sql.source, sql.rule_id).where(Product.id == product.id)
            )
        ).one()
        assert tuple(row) == (None, None, None)


async def test_stale_context_revision_is_rejected_by_batch_loader(context_book):
    from dataclasses import replace

    from app.modules.catalog.customer_pricing import load_context_rules
    from app.platform.database.database import async_session

    async with async_session() as db, db.begin():
        context = await load_test_pricing_context(db, context_actor(context_book["buyer"]))
        with pytest.raises(HTTPException) as error:
            await load_context_rules(
                db,
                replace(context, pricing_revision=context.pricing_revision + 1),
                {context_book["product"]: 10},
            )
        assert (
            error.value.status_code == 409
            and error.value.detail["code"] == "CATALOG_PRICE_CONTEXT_CHANGED"
        )


async def test_multi_product_batch_uses_two_queries_and_preserves_unit_basis(context_book, actors):
    from app.modules.catalog.customer_pricing import (
        context_price_expression,
        load_context_rules,
        resolve_context_price,
    )
    from app.modules.catalog.models import Product
    from app.platform.database.database import async_session
    from sqlalchemy import event, select

    bases = [("each", 1, None), ("12pc", 12, None), ("box", 24, None), ("custom", 6, "Tray")]
    products = {}
    async with engine.begin() as db:
        for index, (unit, pieces, label) in enumerate(bases):
            identity = await db.scalar(
                text("""INSERT INTO products(sku,name,category,description,pack,price,stock,
                    reserved_stock,order_increment,minimum_order,active,price_unit,pieces_per_unit,
                    custom_unit_label,inventory_unit_version)
                    VALUES(:sku,'Unit pricing fixture','GENERAL HOUSEHOLDS','','',100,0,0,1,1,
                    true,:unit,:pieces,:label,3) RETURNING id"""),
                {"sku": f"CONTEXT-UNIT-{index}", "unit": unit, "pieces": pieces, "label": label},
            )
            await rule(
                db,
                actors["integration-admin"],
                buyer_id=context_book["buyer"],
                product_id=identity,
                price=Decimal("75.00"),
                qty=10,
            )
            products[identity] = (unit, pieces, label, 3)
    async with async_session() as db, db.begin():
        context = await load_test_pricing_context(db, context_actor(context_book["buyer"]))
        statements = []

        def observed(*args):
            statements.append(1)

        event.listen(engine.sync_engine, "before_cursor_execute", observed)
        try:
            bands = await load_context_rules(db, context, dict.fromkeys(products, 10))
            assert len(statements) == 2
        finally:
            event.remove(engine.sync_engine, "before_cursor_execute", observed)
        projected = dict(
            (
                await db.execute(
                    select(
                        Product.id,
                        context_price_expression(
                            Product, context=context, as_of=context_book["as_of"], quantity=10
                        ),
                    ).where(Product.id.in_(products))
                )
            ).all()
        )
        for product in (await db.scalars(select(Product).where(Product.id.in_(products)))).all():
            snapshot = resolve_context_price(
                product,
                context=context,
                as_of=context_book["as_of"],
                quantity=10,
                buyer_band=bands[product.id].buyer,
                category_band=bands[product.id].category,
            )
            assert projected[product.id] == snapshot.effective_price == Decimal("75.00")
            assert (
                snapshot.price_unit,
                snapshot.pieces_per_unit,
                snapshot.custom_unit_label,
                snapshot.inventory_unit_version,
            ) == products[product.id]
            assert snapshot.priced_for_quantity == 10 and snapshot.price_source == "buyer_rule"

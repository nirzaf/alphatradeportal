"""T022 persistence only: real count baselines/unknown observations, no stock effect."""

from uuid import uuid4

import pytest
from app.modules.inventory.count_schemas import (
    CountCreate,
    CountObservation,
    CountRecord,
    CountSubmit,
)
from app.platform.database.database import engine
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from . import test_internal_inventory_adjustments as fixtures

buyer_headers = fixtures.buyer_headers
ready_checkout = fixtures.ready_checkout
staff_headers = fixtures.staff_headers
proposal_context = fixtures.proposal_context
pytestmark = pytest.mark.integration
REASON = "Synthetic explicit physical inventory count"


async def insert_count(db, where, products, *, operation=None):
    identity = await db.scalar(
        text(
            "INSERT INTO inventory_counts(location_id,created_by,reason,creation_operation_id,creation_request_hash) SELECT :where,id,:reason,:operation,repeat('a',64) FROM portal_users WHERE auth_user_id='integration-admin' RETURNING id"
        ),
        {"where": where, "reason": REASON, "operation": operation or uuid4()},
    )
    await db.execute(
        text("""
      INSERT INTO inventory_count_lines(count_id,product_id,baseline_on_hand,baseline_reserved,baseline_non_sellable,baseline_picked,baseline_version,inventory_unit_version,price_unit,pieces_per_unit,custom_unit_label)
      SELECT :id,p.id,COALESCE(b.on_hand,0),COALESCE(b.reserved,0),COALESCE(b.non_sellable,0),COALESCE(b.picked,0),COALESCE(b.version,0),p.inventory_unit_version,p.price_unit,p.pieces_per_unit,p.custom_unit_label
      FROM products p LEFT JOIN inventory_balances b ON b.product_id=p.id AND b.location_id=:where WHERE p.id=ANY(:products)
    """),
        {"id": identity, "where": where, "products": products},
    )
    return identity


async def create_count(where, products):
    async with engine.begin() as db:
        return await insert_count(db, where, products)


async def facts(identity):
    async with engine.connect() as db:
        header = (
            (
                await db.execute(
                    text("SELECT * FROM inventory_counts WHERE id=:id"), {"id": identity}
                )
            )
            .mappings()
            .one()
        )
        lines = (
            (
                await db.execute(
                    text(
                        "SELECT * FROM inventory_count_lines WHERE count_id=:id ORDER BY product_id"
                    ),
                    {"id": identity},
                )
            )
            .mappings()
            .all()
        )
        return dict(header), [dict(row) for row in lines]


async def record(db, identity, product, sellable, non_sellable, *, expected=1):
    changed = await db.execute(
        text(
            "UPDATE inventory_counts SET version=version+1,counted_by=created_by,recording_transaction_id=txid_current() WHERE id=:id AND version=:expected"
        ),
        {"id": identity, "expected": expected},
    )
    assert changed.rowcount == 1
    await db.execute(
        text(
            "UPDATE inventory_count_lines SET counted_sellable=:sellable,counted_non_sellable=:non_sellable,recorded_version=:version WHERE count_id=:id AND product_id=:product"
        ),
        {
            "id": identity,
            "product": product,
            "sellable": sellable,
            "non_sellable": non_sellable,
            "version": expected + 1,
        },
    )


async def test_count_baselines_are_per_bin_and_per_product(
    proposal_context, api_client, staff_headers
):
    product, first, second = proposal_context
    from .test_access_control import assign_role

    await assign_role(
        [
            "inventory.read",
            "inventory.adjust",
            "catalog.read",
            "catalog.write",
            "catalog.prices.write",
        ]
    )
    response = await api_client.post(
        "/api/v1/admin/products",
        headers=staff_headers["admin"],
        json={
            "sku": "COUNT-OTHER",
            "name": "Synthetic second count basis",
            "category": "GENERAL HOUSEHOLDS",
            "price": "100.00",
            "stock": 0,
            "price_unit": "12pc",
            "pieces_per_unit": 12,
        },
    )
    assert response.status_code == 201, response.text
    other = int(response.json()["product"]["id"])
    await fixtures.post_ok(
        api_client,
        fixtures.RECEIPTS,
        staff_headers["admin"],
        fixtures.receipt(other, first, quantity=4),
    )
    before = await fixtures.stock_facts()
    first_count = await create_count(first, [product, other])
    empty_count = await create_count(second, [product])
    _, first_lines = await facts(first_count)
    _, empty_lines = await facts(empty_count)
    assert [
        first_lines[0][key]
        for key in (
            "baseline_on_hand",
            "baseline_reserved",
            "baseline_non_sellable",
            "baseline_picked",
            "baseline_version",
        )
    ] == [10, 6, 2, 0, 3]
    assert [
        empty_lines[0][key]
        for key in (
            "baseline_on_hand",
            "baseline_reserved",
            "baseline_non_sellable",
            "baseline_picked",
            "baseline_version",
        )
    ] == [0, 0, 0, 0, 0]
    assert first_lines[0]["inventory_unit_version"] == empty_lines[0]["inventory_unit_version"] == 1
    assert first_lines[1]["product_id"] == other and first_lines[1]["baseline_on_hand"] == 4
    assert first_lines[1]["price_unit"] == "12pc" and first_lines[1]["pieces_per_unit"] == 12
    assert await fixtures.stock_facts() == before


async def test_unentered_count_is_null_not_zero(proposal_context):
    product, first, _ = proposal_context
    identity = await create_count(first, [product])
    header, lines = await facts(identity)
    assert header["status"] == "open" and header["version"] == 1 and header["counted_by"] is None
    assert lines[0]["counted_sellable"] is None and lines[0]["counted_non_sellable"] is None
    before = await fixtures.stock_facts()
    async with engine.begin() as db:
        await record(db, identity, product, 0, 0)
    header, lines = await facts(identity)
    assert lines[0]["counted_sellable"] == lines[0]["counted_non_sellable"] == 0
    assert header["counted_by"] == header["created_by"] and header["version"] == 2
    assert await fixtures.stock_facts() == before


async def test_count_unique_product_and_nonnegative_constraints(proposal_context):
    product, first, _ = proposal_context
    async with engine.begin() as db:
        transaction = await db.begin_nested()
        identity = await insert_count(db, first, [product])
        with pytest.raises(IntegrityError):
            await db.execute(
                text(
                    "INSERT INTO inventory_count_lines SELECT * FROM inventory_count_lines WHERE count_id=:id"
                ),
                {"id": identity},
            )
        await transaction.rollback()
    identity = await create_count(first, [product])
    for sellable, ns in ((-1, 0), (0, -1), (2147483647, 1)):
        with pytest.raises(IntegrityError):
            async with engine.begin() as db:
                await record(db, identity, product, sellable, ns)
        header, lines = await facts(identity)
        assert header["version"] == 1 and lines[0]["counted_sellable"] is None


async def test_count_schema_does_not_change_existing_balances(proposal_context):
    product, first, _ = proposal_context
    before = await fixtures.stock_facts()
    identity = await create_count(first, [product])
    async with engine.begin() as db:
        await db.run_sync(fixtures.downgrade)
        await db.run_sync(fixtures.upgrade)
    assert await fixtures.stock_facts() == before
    assert (await facts(identity))[1][0]["baseline_on_hand"] == 10


@pytest.mark.parametrize(
    "column,value",
    [
        ("baseline_on_hand", "11"),
        ("baseline_non_sellable", "1"),
        ("baseline_version", "4"),
        ("inventory_unit_version", "2"),
        ("price_unit", "'12pc'"),
        ("pieces_per_unit", "12"),
        ("custom_unit_label", "'Changed'"),
    ],
)
async def test_count_baseline_and_unit_fields_are_immutable(proposal_context, column, value):
    product, first, _ = proposal_context
    identity = await create_count(first, [product])
    before = await facts(identity)
    with pytest.raises(IntegrityError, match="COUNT_BASELINE_IMMUTABLE"):
        async with engine.begin() as db:
            await db.execute(
                text(f"UPDATE inventory_count_lines SET {column}={value} WHERE count_id=:id"),
                {"id": identity},
            )
    assert await facts(identity) == before


async def test_count_scope_cannot_be_extended_after_creation_commits(proposal_context):
    product, first, _ = proposal_context
    identity = await create_count(first, [product])
    with pytest.raises(IntegrityError, match="COUNT_BASELINE_IMMUTABLE"):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "INSERT INTO inventory_count_lines(count_id,product_id,baseline_on_hand,baseline_reserved,baseline_non_sellable,baseline_picked,baseline_version,inventory_unit_version,price_unit,pieces_per_unit) SELECT :id,id,0,0,0,0,0,inventory_unit_version,price_unit,pieces_per_unit FROM products WHERE id=:product"
                ),
                {"id": identity, "product": product},
            )


async def test_count_record_requires_header_version_in_same_transaction(proposal_context):
    product, first, _ = proposal_context
    identity = await create_count(first, [product])
    with pytest.raises(IntegrityError, match="COUNT_RECORD_VERSION_REQUIRED"):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "UPDATE inventory_count_lines SET counted_sellable=8,counted_non_sellable=2,recorded_version=2 WHERE count_id=:id"
                ),
                {"id": identity},
            )
    with pytest.raises(IntegrityError, match="COUNT_OBSERVATIONS_REQUIRED"):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "UPDATE inventory_counts SET version=2,counted_by=created_by,recording_transaction_id=txid_current() WHERE id=:id"
                ),
                {"id": identity},
            )
    async with engine.begin() as db:
        await record(db, identity, product, 8, 2)
    with pytest.raises(IntegrityError, match="COUNT_RECORD_VERSION_REQUIRED"):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "UPDATE inventory_count_lines SET counted_sellable=7,recorded_version=2 WHERE count_id=:id"
                ),
                {"id": identity},
            )
    async with engine.begin() as db:
        await record(db, identity, product, 7, 2, expected=2)
    assert (await facts(identity))[0]["version"] == 3


async def test_submitted_count_observations_are_frozen(proposal_context):
    product, first, _ = proposal_context
    identity = await create_count(first, [product])
    async with engine.begin() as db:
        await record(db, identity, product, 8, 2)
        await db.execute(
            text(
                "UPDATE inventory_counts SET status='submitted',version=3,submitted_at=NOW() WHERE id=:id"
            ),
            {"id": identity},
        )
    before = await facts(identity)
    with pytest.raises(IntegrityError, match="COUNT_TERMINAL"):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "UPDATE inventory_count_lines SET counted_sellable=7,recorded_version=4 WHERE count_id=:id"
                ),
                {"id": identity},
            )
    assert await facts(identity) == before


async def test_count_header_scope_and_terminal_evidence_are_immutable(proposal_context):
    product, first, second = proposal_context
    identity = await create_count(first, [product])
    with pytest.raises(IntegrityError, match="COUNT_BASELINE_IMMUTABLE"):
        async with engine.begin() as db:
            await db.execute(
                text("UPDATE inventory_counts SET location_id=:other,version=2 WHERE id=:id"),
                {"id": identity, "other": second},
            )
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE inventory_counts SET status='cancelled',version=2,approved_by=created_by,decision_reason='Synthetic cancelled count reason' WHERE id=:id"
            ),
            {"id": identity},
        )
    before = await facts(identity)
    with pytest.raises(IntegrityError, match="COUNT_TERMINAL"):
        async with engine.begin() as db:
            await db.execute(
                text("UPDATE inventory_counts SET version=3 WHERE id=:id"), {"id": identity}
            )
    with pytest.raises(IntegrityError, match="COUNT_BASELINE_IMMUTABLE"):
        async with engine.begin() as db:
            await db.execute(text("DELETE FROM inventory_counts WHERE id=:id"), {"id": identity})
    assert await facts(identity) == before


async def test_count_requires_physical_bin_and_nonempty_scope(proposal_context):
    _, first, _ = proposal_context
    async with engine.connect() as db:
        virtual = await db.scalar(
            text("SELECT id FROM inventory_locations WHERE is_system_unallocated AND kind='bin'")
        )
        warehouse = await db.scalar(
            text(
                "SELECT id FROM inventory_locations WHERE kind='warehouse' AND NOT is_system_unallocated LIMIT 1"
            )
        )
    for where in (virtual, warehouse):
        with pytest.raises(IntegrityError, match="COUNT_BIN_REQUIRED"):
            await create_count(where, [])
    with pytest.raises(IntegrityError, match="COUNT_LINES_REQUIRED"):
        await create_count(first, [])


@pytest.mark.parametrize("size", [500, 501])
async def test_count_scope_bound_is_enforced_at_commit(proposal_context, size):
    _, first, _ = proposal_context
    async with engine.begin() as db:
        products = (
            (
                await db.execute(
                    text(
                        "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,featured_rank,active,inventory_initialized) SELECT 'COUNT-'||n,'Synthetic counted product','GENERAL HOUSEHOLDS','','',1,0,0,1,1,100,true,true FROM generate_series(1,:size) n RETURNING id"
                    ),
                    {"size": size},
                )
            )
            .scalars()
            .all()
        )
    if size == 501:
        with pytest.raises(IntegrityError, match="COUNT_LINES_REQUIRED"):
            await create_count(first, list(products))
    else:
        identity = await create_count(first, list(products))
        assert len((await facts(identity))[1]) == 500


def test_count_inputs_are_strict_and_record_is_version_only():
    value = {
        "operation_id": str(uuid4()),
        "location_id": "1",
        "product_ids": ["2"],
        "reason": REASON,
    }
    assert CountCreate.model_validate(value).product_ids == ["2"]
    for changes in (
        {"location_id": True},
        {"product_ids": [2]},
        {"product_ids": ["01"]},
        {"product_ids": ["2"] * 501},
        {"stock": 0},
    ):
        with pytest.raises(ValidationError):
            CountCreate.model_validate({**value, **changes})
    for quantity in (True, -1, 0.5, "0", 2147483648):
        with pytest.raises(ValidationError):
            CountObservation(product_id="2", counted_sellable=quantity, counted_non_sellable=0)
    assert (
        CountRecord(
            expected_version=1,
            lines=[{"product_id": "2", "counted_sellable": 0, "counted_non_sellable": 0}],
        )
        .lines[0]
        .counted_sellable
        == 0
    )
    with pytest.raises(ValidationError):
        CountRecord(expected_version=1, lines=[], operation_id=str(uuid4()))
    assert CountSubmit(expected_version=1, reason=REASON).reason == REASON


async def test_count_does_not_freeze_checkout_or_rewrite_baseline(
    api_client, proposal_context, ready_checkout
):
    product, first, _ = proposal_context
    identity = await create_count(first, [product])
    before = await facts(identity)
    response = await fixtures.order_fixtures.submit(
        api_client, ready_checkout[1], product, quantity=1, key="count-does-not-freeze"
    )
    assert response.status_code == 200, response.text
    assert await facts(identity) == before
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT reserved_stock FROM products WHERE id=:id"), {"id": product}
            )
            == 7
        )


async def test_count_creation_uuid_remains_unique(proposal_context):
    product, first, second = proposal_context
    operation = uuid4()
    async with engine.begin() as db:
        identity = await insert_count(db, first, [product], operation=operation)
    before = await facts(identity)
    with pytest.raises(IntegrityError):
        async with engine.begin() as db:
            await insert_count(db, second, [product], operation=operation)
    assert await facts(identity) == before


COUNTS = "/api/v1/admin/inventory/counts"


@pytest.fixture
async def counter_context(proposal_context):
    from .test_access_control import assign_role

    await assign_role(["inventory.read", "inventory.count"])
    return proposal_context


def count_body(context, **changes):
    product, first, _ = context
    return {
        "operation_id": str(uuid4()),
        "location_id": str(first),
        "product_ids": [str(product)],
        "reason": REASON,
        **changes,
    }


async def http_count(api_client, context, headers, **changes):
    response = await api_client.post(COUNTS, headers=headers, json=count_body(context, **changes))
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    return response.json()


def observations(product, *, version=1, sellable=8, non_sellable=2):
    return {
        "expected_version": version,
        "lines": [
            {
                "product_id": str(product),
                "counted_sellable": sellable,
                "counted_non_sellable": non_sellable,
            }
        ],
    }


async def put_ok(api_client, identity, product, headers, **changes):
    response = await api_client.put(
        f"{COUNTS}/{identity}/lines", headers=headers, json=observations(product, **changes)
    )
    assert response.status_code == 200, response.text
    return response.json()


async def test_count_submission_requires_every_line(api_client, counter_context, staff_headers):
    from .test_access_control import assign_role

    product, _, _ = counter_context
    headers = staff_headers["admin"]
    await assign_role(
        [
            "inventory.read",
            "inventory.count",
            "inventory.adjust",
            "catalog.read",
            "catalog.write",
            "catalog.prices.write",
        ]
    )
    response = await api_client.post(
        "/api/v1/admin/products",
        headers=headers,
        json={
            "sku": "COUNT-INCOMPLETE",
            "name": "Synthetic second selected count",
            "category": "GENERAL HOUSEHOLDS",
            "price": "100.00",
            "stock": 0,
        },
    )
    assert response.status_code == 201, response.text
    other = response.json()["product"]["id"]
    header = await http_count(
        api_client, counter_context, headers, product_ids=[str(product), str(other)]
    )
    recorded = await put_ok(api_client, header["id"], product, headers)
    assert recorded["version"] == 2 and recorded["lines"][1]["counted_sellable"] is None
    before = await fixtures.stock_facts(), await facts(int(header["id"]))
    response = await api_client.post(
        f"{COUNTS}/{header['id']}/submit",
        headers=headers,
        json={"expected_version": 2, "reason": REASON},
    )
    assert response.status_code == 422 and response.json()["code"] == "COUNT_INCOMPLETE", (
        response.text
    )
    assert (await fixtures.stock_facts(), await facts(int(header["id"]))) == before


async def test_count_record_optimistic_race_one_winner(api_client, counter_context, staff_headers):
    import asyncio

    product, _, _ = counter_context
    headers = staff_headers["admin"]
    header = await http_count(api_client, counter_context, headers)
    before = await fixtures.stock_facts()
    responses = await asyncio.gather(
        *[
            api_client.put(
                f"{COUNTS}/{header['id']}/lines",
                headers=headers,
                json=observations(product, sellable=value),
            )
            for value in (7, 8)
        ]
    )
    assert sorted(result.status_code for result in responses) == [200, 409], [
        result.text for result in responses
    ]
    denied = next(result for result in responses if result.status_code == 409)
    assert denied.json()["code"] == "VERSION_CONFLICT"
    assert (await facts(int(header["id"])))[0]["version"] == 2
    assert await fixtures.stock_facts() == before


async def test_transfer_after_snapshot_invalidates_count(
    api_client, counter_context, staff_headers
):
    from .test_access_control import assign_role
    from .test_internal_inventory_movements import TRANSFERS, transfer

    product, first, second = counter_context
    headers = staff_headers["admin"]
    header = await http_count(api_client, counter_context, headers)
    await put_ok(api_client, header["id"], product, headers)
    await assign_role(["inventory.read", "inventory.count", "inventory.adjust"])
    await fixtures.post_ok(
        api_client,
        TRANSFERS,
        headers,
        transfer(product, first, second, quantity=1, origin_version=3),
    )
    before = await fixtures.stock_facts(), await facts(int(header["id"]))
    response = await api_client.post(
        f"{COUNTS}/{header['id']}/submit",
        headers=headers,
        json={"expected_version": 2, "reason": REASON},
    )
    assert response.status_code == 409 and response.json()["code"] == "COUNT_BASELINE_CHANGED", (
        response.text
    )
    assert (await fixtures.stock_facts(), await facts(int(header["id"]))) == before


async def test_count_below_reserved_is_rejected_without_releasing_orders(
    api_client, counter_context, staff_headers
):
    product, _, _ = counter_context
    headers = staff_headers["admin"]
    header = await http_count(api_client, counter_context, headers)
    before = await fixtures.stock_facts(), await facts(int(header["id"]))
    response = await api_client.put(
        f"{COUNTS}/{header['id']}/lines", headers=headers, json=observations(product, sellable=5)
    )
    assert response.status_code == 422 and response.json()["code"] == "COUNT_BELOW_RESERVED", (
        response.text
    )
    assert (await fixtures.stock_facts(), await facts(int(header["id"]))) == before


async def test_complete_count_submits_without_adding_reservations_twice(
    api_client, counter_context, staff_headers
):
    product, _, _ = counter_context
    headers = staff_headers["admin"]
    header = await http_count(api_client, counter_context, headers)
    before = await fixtures.stock_facts()
    recorded = await put_ok(api_client, header["id"], product, headers)
    assert recorded["lines"][0]["counted_on_hand"] == 10
    assert recorded["lines"][0]["delta_on_hand"] == recorded["lines"][0]["delta_non_sellable"] == 0
    response = await api_client.post(
        f"{COUNTS}/{header['id']}/submit",
        headers=headers,
        json={"expected_version": 2, "reason": REASON},
    )
    assert (
        response.status_code == 200
        and response.json()["status"] == "submitted"
        and response.json()["version"] == 3
    ), response.text
    assert response.json()["command_id"] is None
    assert await fixtures.stock_facts() == before
    repeat = await api_client.post(
        f"{COUNTS}/{header['id']}/submit",
        headers=headers,
        json={"expected_version": 2, "reason": REASON},
    )
    assert repeat.status_code == 409


async def test_count_creation_retry_preserves_original_open_receipt_after_recording(
    api_client, counter_context, staff_headers
):
    product, _, _ = counter_context
    headers = staff_headers["admin"]
    body = count_body(counter_context)
    original = await http_count(api_client, counter_context, headers, **body)
    await put_ok(api_client, original["id"], product, headers)
    replay = await http_count(api_client, counter_context, headers, **body)
    assert replay == {**original, "replayed": True}
    current = await api_client.get(f"{COUNTS}/{original['id']}", headers=headers)
    assert current.json()["version"] == 2 and current.json()["lines"][0]["counted_sellable"] == 8
    await api_client.put(
        f"{COUNTS}/{original['id']}/lines", headers=headers, json=observations(product)
    )
    current_again = await api_client.get(f"{COUNTS}/{original['id']}", headers=headers)
    assert current_again.json() == current.json()


@pytest.mark.parametrize("action", ["create", "record", "submit"])
async def test_count_audit_failure_rolls_back_intent_or_observations(
    api_client, counter_context, staff_headers, monkeypatch, action
):
    from app.modules.inventory import count_service

    product, _, _ = counter_context
    headers = staff_headers["admin"]
    header = None
    if action != "create":
        header = await http_count(api_client, counter_context, headers)
    if action == "submit":
        await put_ok(api_client, header["id"], product, headers)
    before = await fixtures.stock_facts()
    header_before = await facts(int(header["id"])) if header else None

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic count audit failure")

    monkeypatch.setattr(count_service, "record_event", fail)
    if action == "create":
        response = await api_client.post(COUNTS, headers=headers, json=count_body(counter_context))
    elif action == "record":
        response = await api_client.put(
            f"{COUNTS}/{header['id']}/lines", headers=headers, json=observations(product)
        )
    else:
        response = await api_client.post(
            f"{COUNTS}/{header['id']}/submit",
            headers=headers,
            json={"expected_version": 2, "reason": REASON},
        )
    assert response.status_code == 500, response.text
    assert await fixtures.stock_facts() == before
    if header:
        assert await facts(int(header["id"])) == header_before
    else:
        async with engine.connect() as db:
            assert await db.scalar(text("SELECT count(*) FROM inventory_counts")) == 0


async def test_count_list_and_exact_scope_validation(api_client, counter_context, staff_headers):
    headers = staff_headers["admin"]
    for _ in range(3):
        await http_count(api_client, counter_context, headers)
    response = await api_client.get(COUNTS, headers=headers, params={"limit": 1})
    assert response.status_code == 200 and response.json()["total_count"] == 3
    second = await api_client.get(COUNTS, headers=headers, params={"limit": 1, "page": 2})
    assert response.json()["rows"][0]["id"] != second.json()["rows"][0]["id"]
    for params in ({"limit": 101}, {"page": 0}, {"status": "unknown"}, {"location_id": "01"}):
        assert (await api_client.get(COUNTS, headers=headers, params=params)).status_code == 422
    assert (await api_client.get(COUNTS)).status_code == 401
    assert (
        await api_client.get(f"{COUNTS}/9223372036854775807", headers=headers)
    ).status_code == 404


approvers = fixtures.approvers


async def test_count_writes_require_count_capability_and_creator_ownership(
    api_client, counter_context, staff_headers, approvers
):
    from .test_access_control import assign_role

    product, _, _ = counter_context
    headers = staff_headers["admin"]
    value = count_body(counter_context)
    header = await http_count(api_client, counter_context, headers, **value)
    await assign_role(["inventory.read", "inventory.count"], subject="reviewer-one")
    other = approvers[0][1]
    assert (await api_client.get(f"{COUNTS}/{header['id']}", headers=other)).status_code == 200
    response = await api_client.post(COUNTS, headers=other, json=value)
    assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT"
    assert (
        await api_client.put(
            f"{COUNTS}/{header['id']}/lines", headers=other, json=observations(product)
        )
    ).status_code == 403
    await assign_role(["inventory.read", "inventory.adjust"])
    before = await fixtures.stock_facts(), await facts(int(header["id"]))
    assert (await api_client.post(COUNTS, headers=headers, json=value)).status_code == 403
    assert (
        await api_client.put(
            f"{COUNTS}/{header['id']}/lines", headers=headers, json=observations(product)
        )
    ).status_code == 403
    assert (
        await api_client.post(
            f"{COUNTS}/{header['id']}/submit",
            headers=headers,
            json={"expected_version": 1, "reason": REASON},
        )
    ).status_code == 403
    assert (await fixtures.stock_facts(), await facts(int(header["id"]))) == before


async def test_count_creation_replay_rejects_ended_session(
    api_client, counter_context, staff_headers
):
    headers = staff_headers["admin"]
    value = count_body(counter_context)
    header = await http_count(api_client, counter_context, headers, **value)
    before = await fixtures.stock_facts(), await facts(int(header["id"]))
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    response = await api_client.post(COUNTS, headers=headers, json=value)
    assert response.status_code in {401, 403}, response.text
    assert (await fixtures.stock_facts(), await facts(int(header["id"]))) == before


async def test_count_uuid_cannot_be_reinterpreted_as_adjustment_or_receipt(
    api_client, counter_context, staff_headers
):
    from .test_access_control import assign_role

    product, _, second = counter_context
    headers = staff_headers["admin"]
    value = count_body(counter_context)
    header = await http_count(api_client, counter_context, headers, **value)
    await assign_role(["inventory.read", "inventory.count", "inventory.adjust"])
    before = await fixtures.stock_facts(), await facts(int(header["id"]))
    receipt = fixtures.receipt(product, second, quantity=1)
    receipt["operation_id"] = value["operation_id"]
    correction = fixtures.body(counter_context, operation_id=value["operation_id"])
    for path, body in ((fixtures.RECEIPTS, receipt), (fixtures.ADJUSTMENTS, correction)):
        response = await api_client.post(path, headers=headers, json=body)
        assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
            response.text
        )
    assert (await fixtures.stock_facts(), await facts(int(header["id"]))) == before


async def test_count_creation_rejects_an_existing_adjustment_uuid(
    api_client, counter_context, staff_headers
):
    from .test_access_control import assign_role

    headers = staff_headers["admin"]
    await assign_role(["inventory.read", "inventory.count", "inventory.adjust"])
    correction = await fixtures.http_proposal(api_client, counter_context, headers)
    response = await api_client.post(
        COUNTS,
        headers=headers,
        json=count_body(counter_context, operation_id=correction["operation_id"]),
    )
    assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
        response.text
    )
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM inventory_counts")) == 0


async def test_concurrent_count_creation_has_one_original_receipt(
    api_client, counter_context, staff_headers
):
    import asyncio

    headers = staff_headers["admin"]
    value = count_body(counter_context)
    before = await fixtures.stock_facts()
    responses = await asyncio.gather(
        *[api_client.post(COUNTS, headers=headers, json=value) for _ in range(2)]
    )
    assert all(response.status_code == 200 for response in responses), [
        response.text for response in responses
    ]
    assert sorted(response.json()["replayed"] for response in responses) == [False, True]
    assert responses[0].json()["id"] == responses[1].json()["id"]
    assert await fixtures.stock_facts() == before


@pytest.mark.parametrize("mutation", ["create", "record", "submit"])
async def test_count_commit_failure_never_returns_success(
    api_client, counter_context, staff_headers, monkeypatch, mutation
):
    from sqlalchemy.ext.asyncio import AsyncSession

    product, _, _ = counter_context
    headers = staff_headers["admin"]
    header = None
    if mutation != "create":
        header = await http_count(api_client, counter_context, headers)
    if mutation == "submit":
        await put_ok(api_client, header["id"], product, headers)
    before = await fixtures.stock_facts()
    header_before = await facts(int(header["id"])) if header else None

    async def fail(self):
        raise RuntimeError("Synthetic count commit failure")

    monkeypatch.setattr(AsyncSession, "commit", fail)
    if mutation == "create":
        response = await api_client.post(COUNTS, headers=headers, json=count_body(counter_context))
    elif mutation == "record":
        response = await api_client.put(
            f"{COUNTS}/{header['id']}/lines", headers=headers, json=observations(product)
        )
    else:
        response = await api_client.post(
            f"{COUNTS}/{header['id']}/submit",
            headers=headers,
            json={"expected_version": 2, "reason": REASON},
        )
    assert response.status_code == 500, response.text
    assert await fixtures.stock_facts() == before
    if header:
        assert await facts(int(header["id"])) == header_before
    else:
        async with engine.connect() as db:
            assert await db.scalar(text("SELECT count(*) FROM inventory_counts")) == 0


async def test_count_unknown_duplicate_and_nonselected_products_fail_without_effect(
    api_client, counter_context, staff_headers
):
    product, _, _ = counter_context
    headers = staff_headers["admin"]
    before = await fixtures.stock_facts()
    for changes, status in (
        ({"product_ids": [str(product), str(product)]}, 422),
        ({"product_ids": ["9223372036854775807"]}, 404),
        ({"location_id": "01"}, 422),
    ):
        response = await api_client.post(
            COUNTS, headers=headers, json=count_body(counter_context, **changes)
        )
        assert response.status_code == status, response.text
    header = await http_count(api_client, counter_context, headers)
    original = await facts(int(header["id"]))
    for body in (
        observations("9223372036854775807"),
        {"expected_version": 1, "lines": observations(product)["lines"] * 2},
        {**observations(product), "operation_id": str(uuid4())},
    ):
        response = await api_client.put(
            f"{COUNTS}/{header['id']}/lines", headers=headers, json=body
        )
        assert response.status_code == 422, response.text
    assert await fixtures.stock_facts() == before and await facts(int(header["id"])) == original


async def test_open_count_protects_empty_bin_until_terminal(
    api_client, counter_context, staff_headers
):
    from .test_access_control import assign_role

    _, _, second = counter_context
    headers = staff_headers["admin"]
    await assign_role(["inventory.read", "inventory.count", "inventory.locations.manage"])
    header = await http_count(api_client, counter_context, headers, location_id=str(second))
    path = f"/api/v1/admin/inventory/locations/{second}"
    response = await api_client.patch(
        path, headers=headers, json={"expected_version": 1, "active": False}
    )
    assert response.status_code == 409 and response.json()["code"] == "LOCATION_IN_USE", (
        response.text
    )
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE inventory_counts SET status='cancelled',version=2,approved_by=created_by,decision_reason='Synthetic persistence-only cancellation' WHERE id=:id"
            ),
            {"id": int(header["id"])},
        )
    response = await api_client.patch(
        path, headers=headers, json={"expected_version": 1, "active": False}
    )
    assert response.status_code == 200, response.text
    assert (await facts(int(header["id"])))[0]["status"] == "cancelled"


async def test_count_create_and_archive_serialize_the_same_bin(
    api_client, counter_context, staff_headers
):
    import asyncio

    from .test_access_control import assign_role

    _, _, second = counter_context
    headers = staff_headers["admin"]
    await assign_role(["inventory.read", "inventory.count", "inventory.locations.manage"])
    created, archived = await asyncio.gather(
        api_client.post(
            COUNTS, headers=headers, json=count_body(counter_context, location_id=str(second))
        ),
        api_client.patch(
            f"/api/v1/admin/inventory/locations/{second}",
            headers=headers,
            json={"expected_version": 1, "active": False},
        ),
    )
    assert (created.status_code, archived.status_code) in {(200, 409), (422, 200)}, (
        created.text,
        archived.text,
    )
    async with engine.connect() as db:
        invalid = await db.scalar(
            text(
                "SELECT count(*) FROM inventory_counts c JOIN inventory_locations l ON l.id=c.location_id WHERE c.status IN ('open','submitted') AND NOT l.active"
            )
        )
    assert invalid == 0


async def test_count_routes_reject_support_writes_without_effect(
    api_client, counter_context, staff_headers, buyer_headers
):
    import json

    from .test_access_control import assign_role

    product, _, _ = counter_context
    await assign_role(
        ["inventory.read", "inventory.count", "inventory.adjust", "inventory.approve"]
    )
    header = await http_count(api_client, counter_context, staff_headers["admin"])
    correction = await fixtures.propose(fixtures.body(counter_context))
    grant = str(uuid4())
    async with engine.begin() as db:
        ids = dict(
            (
                await db.execute(
                    text(
                        "SELECT auth_user_id,id FROM portal_users WHERE auth_user_id IN ('integration-admin','integration-super')"
                    )
                )
            ).all()
        )
        await db.execute(
            text(
                "INSERT INTO auth_verifications(id,identifier,value,expires_at,created_at,updated_at) VALUES (:id,:identifier,:value,NOW()+INTERVAL '10 minutes',NOW(),NOW())"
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
        + buyer_headers[1](
            "integration-admin",
            "integration-super-session",
            role="admin",
            mfa=True,
            support_session_id=grant,
            support_actor_id=ids["integration-super"],
            support_target_id=ids["integration-admin"],
            support_role="admin",
            super_admin_elevated=False,
        )
    }

    async def snapshot():
        async with engine.connect() as db:
            adjustment = (
                await db.execute(
                    text("SELECT * FROM stock_adjustment_requests WHERE id=:id"),
                    {"id": int(correction.id)},
                )
            ).one()
        return (
            await fixtures.stock_facts(),
            await facts(int(header["id"])),
            await audit_facts(),
            tuple(adjustment),
        )

    before = await snapshot()
    adjustment_path = f"/api/v1/admin/inventory/adjustments/{correction.id}"
    for method, path, body in (
        ("POST", COUNTS, count_body(counter_context)),
        ("PUT", f"{COUNTS}/{header['id']}/lines", observations(product)),
        ("POST", f"{COUNTS}/{header['id']}/submit", {"expected_version": 1, "reason": REASON}),
        ("POST", f"{COUNTS}/{header['id']}/decision", count_decision("apply", expected_version=1)),
        ("POST", f"{COUNTS}/{header['id']}/decision", count_decision("reject", expected_version=1)),
        ("POST", f"{COUNTS}/{header['id']}/cancel", {"expected_version": 1, "reason": REASON}),
        (
            "POST",
            adjustment_path + "/decision",
            {
                "operation_id": str(uuid4()),
                "expected_version": 1,
                "decision": "apply",
                "reason": REASON,
            },
        ),
        (
            "POST",
            adjustment_path + "/decision",
            {
                "operation_id": str(uuid4()),
                "expected_version": 1,
                "decision": "reject",
                "reason": REASON,
            },
        ),
        (
            "POST",
            adjustment_path + "/cancel",
            {"operation_id": str(uuid4()), "expected_version": 1, "reason": REASON},
        ),
    ):
        response = await api_client.request(method, path, headers=headers, json=body)
        assert (
            response.status_code == 403
            and response.json()["code"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
        ), response.text
        assert await snapshot() == before


def count_decision(action="apply", **changes):
    return {
        "operation_id": str(uuid4()),
        "expected_version": 3,
        "decision": action,
        "reason": "Independently reviewed synthetic count",
        **changes,
    }


async def submitted_count(api_client, context, headers, *, sellable=7, non_sellable=2):
    header = await http_count(api_client, context, headers)
    await put_ok(
        api_client, header["id"], context[0], headers, sellable=sellable, non_sellable=non_sellable
    )
    response = await api_client.post(
        f"{COUNTS}/{header['id']}/submit",
        headers=headers,
        json={"expected_version": 2, "reason": REASON},
    )
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("stale", [False, True])
async def test_count_apply_is_all_or_nothing_for_many_products(
    api_client, counter_context, staff_headers, approvers, stale
):
    from .test_access_control import assign_role

    product, first, _ = counter_context
    headers = staff_headers["admin"]
    await assign_role(
        [
            "inventory.read",
            "inventory.count",
            "inventory.adjust",
            "catalog.read",
            "catalog.write",
            "catalog.prices.write",
        ]
    )
    response = await api_client.post(
        "/api/v1/admin/products",
        headers=headers,
        json={
            "sku": "COUNT-APPLY-OTHER",
            "name": "Synthetic second variance",
            "category": "GENERAL HOUSEHOLDS",
            "price": "100.00",
            "stock": 0,
            "price_unit": "12pc",
            "pieces_per_unit": 12,
        },
    )
    assert response.status_code == 201, response.text
    other = int(response.json()["product"]["id"])
    header = await http_count(
        api_client, counter_context, headers, product_ids=[str(product), str(other)]
    )
    value = observations(product, sellable=7)
    value["lines"].append(
        {"product_id": str(other), "counted_sellable": 3, "counted_non_sellable": 0}
    )
    response = await api_client.put(f"{COUNTS}/{header['id']}/lines", headers=headers, json=value)
    assert response.status_code == 200, response.text
    response = await api_client.post(
        f"{COUNTS}/{header['id']}/submit",
        headers=headers,
        json={"expected_version": 2, "reason": REASON},
    )
    assert response.status_code == 200, response.text
    if stale:
        await fixtures.post_ok(
            api_client, fixtures.RECEIPTS, headers, fixtures.receipt(other, first, quantity=1)
        )
    before = await fixtures.stock_facts(), await facts(int(header["id"]))
    result = await api_client.post(
        f"{COUNTS}/{header['id']}/decision", headers=approvers[0][1], json=count_decision()
    )
    if stale:
        assert result.status_code == 409 and result.json()["code"] == "COUNT_BASELINE_CHANGED", (
            result.text
        )
        assert (await fixtures.stock_facts(), await facts(int(header["id"]))) == before
    else:
        assert (
            result.status_code == 200
            and result.json()["status"] == "applied"
            and result.json()["version"] == 4
        ), result.text
        after = await fixtures.stock_facts()
        assert (
            after["allocations"] == before[0]["allocations"]
            and after["orders"] == before[0]["orders"]
        )
        assert next(row for row in after["products"] if row[0] == product)[1:] == (19, 6, 2)
        assert next(row for row in after["products"] if row[0] == other)[1:] == (3, 0, 0)
        async with engine.connect() as db:
            command = int(result.json()["command_id"])
            assert (
                await db.scalar(
                    text("SELECT count(*) FROM stock_movements WHERE command_id=:id"),
                    {"id": command},
                )
                == 2
            )
            assert (
                await db.scalar(
                    text("SELECT count(*) FROM stock_adjustments WHERE command_id=:id"),
                    {"id": command},
                )
                == 2
            )


@pytest.mark.parametrize("action", ["apply", "reject"])
async def test_count_self_approval_and_double_apply_rejected(
    api_client, counter_context, staff_headers, approvers, action
):
    from .test_access_control import assign_role

    await assign_role(["inventory.read", "inventory.count", "inventory.approve"])
    for headers in (staff_headers["admin"], staff_headers["super"]):
        header = await submitted_count(api_client, counter_context, headers)
        before = await fixtures.stock_facts(), await facts(int(header["id"])), await audit_facts()
        response = await api_client.post(
            f"{COUNTS}/{header['id']}/decision", headers=headers, json=count_decision(action)
        )
        assert (
            response.status_code == 409 and response.json()["code"] == "SELF_APPROVAL_FORBIDDEN"
        ), response.text
        assert (
            await fixtures.stock_facts(),
            await facts(int(header["id"])),
            await audit_facts(),
        ) == before
    payload = count_decision()
    result = await api_client.post(
        f"{COUNTS}/{header['id']}/decision", headers=approvers[0][1], json=payload
    )
    assert result.status_code == 200, result.text
    before = await fixtures.stock_facts(), await facts(int(header["id"])), await audit_facts()
    repeated = await api_client.post(
        f"{COUNTS}/{header['id']}/decision", headers=approvers[0][1], json=count_decision()
    )
    assert repeated.status_code == 409 and repeated.json()["code"] == "COUNT_TERMINAL"
    assert (
        await fixtures.stock_facts(),
        await facts(int(header["id"])),
        await audit_facts(),
    ) == before


async def test_zero_variance_count_has_no_phantom_movement(
    api_client, counter_context, staff_headers, approvers
):
    header = await submitted_count(api_client, counter_context, staff_headers["admin"], sellable=8)
    before = await fixtures.stock_facts()
    response = await api_client.post(
        f"{COUNTS}/{header['id']}/decision", headers=approvers[0][1], json=count_decision()
    )
    assert (
        response.status_code == 200
        and response.json()["status"] == "applied"
        and response.json()["command_id"] is not None
    ), response.text
    after = await fixtures.stock_facts()
    assert len(after.pop("commands")) == len(before.pop("commands")) + 1
    assert after == before
    async with engine.connect() as db:
        command = int(response.json()["command_id"])
        assert (
            await db.scalar(
                text("SELECT count(*) FROM stock_movements WHERE command_id=:id"), {"id": command}
            )
            == 0
        )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM stock_adjustments WHERE command_id=:id"), {"id": command}
            )
            == 0
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='inventory_count_applied' AND target_id=:id"
                ),
                {"id": header["id"]},
            )
            == 1
        )


async def test_count_audit_failure_rolls_back_stock(
    api_client, counter_context, staff_headers, approvers, monkeypatch
):
    from app.modules.inventory import count_service

    header = await submitted_count(api_client, counter_context, staff_headers["admin"])
    before = await fixtures.stock_facts(), await facts(int(header["id"]))

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic final count audit failure")

    monkeypatch.setattr(count_service, "record_event", fail)
    response = await api_client.post(
        f"{COUNTS}/{header['id']}/decision", headers=approvers[0][1], json=count_decision()
    )
    assert response.status_code == 500, response.text
    assert (await fixtures.stock_facts(), await facts(int(header["id"]))) == before


@pytest.mark.parametrize("first", ["sale", "apply"])
async def test_sale_racing_count_apply_either_precedes_or_invalidates_it(
    api_client, counter_context, ready_checkout, staff_headers, approvers, monkeypatch, first
):
    import asyncio

    from app.modules.inventory import count_service

    product, _, _ = counter_context
    header = await submitted_count(api_client, counter_context, staff_headers["admin"])

    async def sale():
        return await fixtures.order_fixtures.submit(
            api_client, ready_checkout[1], product, quantity=1, key="count-sale-race"
        )

    async def apply():
        return await api_client.post(
            f"{COUNTS}/{header['id']}/decision", headers=approvers[0][1], json=count_decision()
        )

    if first == "sale":
        assert (await sale()).status_code == 200
        response = await apply()
        assert (
            response.status_code == 409 and response.json()["code"] == "COUNT_BASELINE_CHANGED"
        ), response.text
    else:
        locked = asyncio.Event()
        release = asyncio.Event()
        original = count_service._lock_count_baseline

        async def gated(*args):
            await original(*args)
            locked.set()
            await release.wait()

        monkeypatch.setattr(count_service, "_lock_count_baseline", gated)
        applying = asyncio.create_task(apply())
        await asyncio.wait_for(locked.wait(), 10)
        selling = asyncio.create_task(sale())
        release.set()
        applied, sold = await asyncio.gather(applying, selling)
        assert applied.status_code == sold.status_code == 200, (applied.text, sold.text)
    async with engine.connect() as db:
        quantity = (
            await db.execute(
                text("SELECT stock,reserved_stock,non_sellable_stock FROM products WHERE id=:id"),
                {"id": product},
            )
        ).one()
    assert quantity == ((20, 7, 2) if first == "sale" else (19, 7, 2))


@pytest.mark.parametrize("action", ["apply", "reject"])
async def test_count_decision_replay_is_actor_body_and_hash_bound(
    api_client, counter_context, staff_headers, approvers, action
):
    from app.main import app
    from httpx import ASGITransport, AsyncClient, ReadTimeout

    class TimeoutAfterCommit(ASGITransport):
        receipt: dict[str, object] | None = None

        async def handle_async_request(self, request):
            response = await super().handle_async_request(request)
            if response.status_code == 200:
                await response.aread()
                self.receipt = response.json()
                raise ReadTimeout("Synthetic committed count decision timeout", request=request)
            return response

    header = await submitted_count(api_client, counter_context, staff_headers["admin"])
    payload = count_decision(action)
    path = f"{COUNTS}/{header['id']}/decision"
    original_facts = await fixtures.stock_facts()
    transport = TimeoutAfterCommit(app=app, raise_app_exceptions=False)
    async with AsyncClient(
        transport=transport, base_url="http://integration.test", headers=approvers[0][1]
    ) as client:
        with pytest.raises(ReadTimeout):
            await client.post(path, json=payload)
    original = transport.receipt
    assert original is not None
    before = await fixtures.stock_facts(), await facts(int(header["id"]))
    assert len(before[0]["commands"]) == len(original_facts["commands"]) + 1
    assert len(before[0]["movements"]) == len(original_facts["movements"]) + (action == "apply")
    assert before[0]["allocations"] == original_facts["allocations"]
    assert before[0]["orders"] == original_facts["orders"]
    repeated = await api_client.post(path, headers=approvers[0][1], json=payload)
    assert repeated.status_code == 200 and repeated.json() == {
        **original,
        "replayed": True,
    }, repeated.text
    changed = await api_client.post(
        path,
        headers=approvers[0][1],
        json={**payload, "reason": "Changed synthetic decision reason"},
    )
    assert changed.status_code == 409 and changed.json()["code"] == "OPERATION_CONFLICT"
    other = await api_client.post(path, headers=approvers[1][1], json=payload)
    assert other.status_code == 409 and other.json()["code"] == "OPERATION_CONFLICT"
    assert (await fixtures.stock_facts(), await facts(int(header["id"]))) == before


async def test_count_cancel_is_creator_version_only_and_has_no_stock_effect(
    api_client, counter_context, staff_headers, approvers
):
    from .test_access_control import assign_role

    headers = staff_headers["admin"]
    header = await http_count(api_client, counter_context, headers)
    before = await fixtures.stock_facts()
    await assign_role(["inventory.read", "inventory.count"], subject="reviewer-one")
    value = {"expected_version": 1, "reason": "Synthetic count cancellation reason"}
    path = f"{COUNTS}/{header['id']}/cancel"
    assert (await api_client.post(path, headers=approvers[0][1], json=value)).status_code == 403
    response = await api_client.post(path, headers=headers, json=value)
    assert response.status_code == 200 and response.json()["status"] == "cancelled", response.text
    assert response.json()["command_id"] is None
    assert await fixtures.stock_facts() == before
    assert (await api_client.post(path, headers=headers, json=value)).status_code == 409


async def audit_facts():
    async with engine.connect() as db:
        return (
            await db.execute(
                text("SELECT id,event_type,actor_id,target_id FROM audit_events ORDER BY id")
            )
        ).all()


async def test_count_distinct_counter_is_forbidden_by_creator_recording_contract(
    api_client, counter_context, staff_headers, approvers
):
    from .test_access_control import assign_role

    product, _, _ = counter_context
    header = await http_count(api_client, counter_context, staff_headers["admin"])
    await assign_role(["inventory.read", "inventory.count"], subject="reviewer-one")
    before = await fixtures.stock_facts(), await facts(int(header["id"])), await audit_facts()
    response = await api_client.put(
        f"{COUNTS}/{header['id']}/lines", headers=approvers[0][1], json=observations(product)
    )
    assert response.status_code == 403, response.text
    # D04 permits observations only by the creator, so a different counted_by
    # cannot be manufactured through either API recording or a database update.
    with pytest.raises(IntegrityError, match="COUNT_STATE_INVALID"):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "UPDATE inventory_counts SET version=2,counted_by=:other,recording_transaction_id=txid_current() WHERE id=:id"
                ),
                {"id": int(header["id"]), "other": approvers[0][0]},
            )
    assert (
        await fixtures.stock_facts(),
        await facts(int(header["id"])),
        await audit_facts(),
    ) == before


async def test_count_replay_uses_frozen_intent_after_a_later_receipt(
    api_client, counter_context, staff_headers, approvers
):
    from .test_access_control import assign_role

    product, first, _ = counter_context
    header = await submitted_count(api_client, counter_context, staff_headers["admin"])
    value = count_decision()
    path = f"{COUNTS}/{header['id']}/decision"
    original = await api_client.post(path, headers=approvers[0][1], json=value)
    assert original.status_code == 200, original.text
    await assign_role(["inventory.read", "inventory.count", "inventory.adjust"])
    await fixtures.post_ok(
        api_client,
        fixtures.RECEIPTS,
        staff_headers["admin"],
        fixtures.receipt(product, first, quantity=1, version=4),
    )
    before = await fixtures.stock_facts(), await facts(int(header["id"])), await audit_facts()
    response = await api_client.post(path, headers=approvers[0][1], json=value)
    assert response.status_code == 200 and response.json() == {
        **original.json(),
        "replayed": True,
    }, response.text
    assert (
        await fixtures.stock_facts(),
        await facts(int(header["id"])),
        await audit_facts(),
    ) == before
    await assign_role(["inventory.read"], subject="reviewer-one")
    assert (await api_client.post(path, headers=approvers[0][1], json=value)).status_code == 403


async def test_zero_variance_still_requires_unchanged_unit_basis(
    api_client, counter_context, staff_headers, approvers
):
    from .test_access_control import assign_role
    from .test_internal_catalog_inventory_boundary import existing

    _, _, second = counter_context
    headers = staff_headers["admin"]
    await assign_role(
        [
            "inventory.read",
            "inventory.count",
            "inventory.adjust",
            "catalog.read",
            "catalog.write",
            "catalog.prices.write",
        ]
    )
    response = await api_client.post(
        "/api/v1/admin/products",
        headers=headers,
        json={
            "sku": "COUNT-ZERO-UNIT",
            "name": "Synthetic empty count basis",
            "category": "GENERAL HOUSEHOLDS",
            "price": "100.00",
            "stock": 0,
        },
    )
    assert response.status_code == 201, response.text
    product = response.json()["product"]["id"]
    header = await submitted_count(
        api_client, (product, second, None), headers, sellable=0, non_sellable=0
    )
    current = await existing(api_client, product, headers)
    changed = await api_client.patch(
        f"/api/v1/admin/products/{product}",
        headers=headers,
        json={
            "price_unit": "12pc",
            "pieces_per_unit": 12,
            "price": "100.00",
            "stock": 0,
            "expected_updated_at": current["updatedAt"],
        },
    )
    assert changed.status_code == 200, changed.text
    before = await fixtures.stock_facts(), await facts(int(header["id"])), await audit_facts()
    response = await api_client.post(
        f"{COUNTS}/{header['id']}/decision", headers=approvers[0][1], json=count_decision()
    )
    assert response.status_code == 409 and response.json()["code"] == "COUNT_BASELINE_CHANGED", (
        response.text
    )
    assert (
        await fixtures.stock_facts(),
        await facts(int(header["id"])),
        await audit_facts(),
    ) == before


async def test_count_rejection_retains_decision_command_without_stock_effect(
    api_client, counter_context, staff_headers, approvers
):
    header = await submitted_count(api_client, counter_context, staff_headers["admin"])
    before = await fixtures.stock_facts()
    value = count_decision("reject")
    response = await api_client.post(
        f"{COUNTS}/{header['id']}/decision", headers=approvers[0][1], json=value
    )
    assert (
        response.status_code == 200
        and response.json()["status"] == "cancelled"
        and response.json()["command_id"] is None
    ), response.text
    after = await fixtures.stock_facts()
    assert len(after.pop("commands")) == len(before.pop("commands")) + 1 and after == before
    async with engine.connect() as db:
        decision = (
            await db.execute(
                text(
                    "SELECT kind,source_type,source_id,source_version,completed FROM inventory_commands WHERE operation_id=:id"
                ),
                {"id": value["operation_id"]},
            )
        ).one()
    assert decision == ("count_decision", "count", int(header["id"]), 3, True)


async def test_count_decision_commit_failure_has_no_success_or_partial_stock(
    api_client, counter_context, staff_headers, approvers, monkeypatch
):
    from sqlalchemy.ext.asyncio import AsyncSession

    header = await submitted_count(api_client, counter_context, staff_headers["admin"])
    before = await fixtures.stock_facts(), await facts(int(header["id"])), await audit_facts()

    async def fail(self):
        raise RuntimeError("Synthetic count decision commit failure")

    monkeypatch.setattr(AsyncSession, "commit", fail)
    response = await api_client.post(
        f"{COUNTS}/{header['id']}/decision", headers=approvers[0][1], json=count_decision()
    )
    assert response.status_code == 500, response.text
    assert (
        await fixtures.stock_facts(),
        await facts(int(header["id"])),
        await audit_facts(),
    ) == before


async def test_count_cancel_can_retire_intent_when_tracking_disabled(
    api_client, counter_context, staff_headers, approvers
):
    header = await submitted_count(api_client, counter_context, staff_headers["admin"])
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    before = await fixtures.stock_facts()
    apply = await api_client.post(
        f"{COUNTS}/{header['id']}/decision", headers=approvers[0][1], json=count_decision()
    )
    assert apply.status_code == 409 and apply.json()["code"] == "INVENTORY_DISABLED", apply.text
    cancelled = await api_client.post(
        f"{COUNTS}/{header['id']}/cancel",
        headers=staff_headers["admin"],
        json={"expected_version": 3, "reason": "Synthetic disabled-tracking cancellation"},
    )
    assert cancelled.status_code == 200, cancelled.text
    assert await fixtures.stock_facts() == before


async def test_count_get_joins_current_labels_without_changing_frozen_receipt(
    api_client, counter_context, staff_headers
):
    product, _, _ = counter_context
    headers = staff_headers["admin"]
    body = count_body(counter_context)
    original = await http_count(api_client, counter_context, headers, **body)
    assert original["lines"][0]["sku"] is None
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE products SET name='Renamed count product' WHERE id=:id"),
            {"id": int(product)},
        )
    current = await api_client.get(f"{COUNTS}/{original['id']}", headers=headers)
    assert current.status_code == 200
    line = current.json()["lines"][0]
    assert line["product_name"] == "Renamed count product" and line["sku"]
    assert {key: value for key, value in line.items() if key not in {"sku", "product_name"}} == {
        key: value
        for key, value in original["lines"][0].items()
        if key not in {"sku", "product_name"}
    }
    replay = await http_count(api_client, counter_context, headers, **body)
    assert replay == {**original, "replayed": True}

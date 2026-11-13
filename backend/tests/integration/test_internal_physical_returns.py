"""T026 storage only: physical evidence remains separate from claims and money."""

import asyncio
import importlib.util
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.orders.return_schemas import (
    ReturnAuthorize,
    ReturnClose,
    ReturnInspect,
    ReturnReceive,
)
from app.platform.database.database import engine
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from . import test_internal_inventory_order_races as order_fixtures
from .test_access_control import assign_role
from .test_internal_inventory_ledger import new_product
from .test_internal_inventory_movements import state as stock_state
from .test_internal_locations import chain

buyer_headers = order_fixtures.buyer_headers
staff_headers = order_fixtures.staff_headers
ready_checkout = order_fixtures.ready_checkout

pytestmark = pytest.mark.integration
REASON = "Documented synthetic physical returned goods"
RETURN_TABLES = (
    "return_operations",
    "return_dispositions",
    "return_receipt_lines",
    "return_receipts",
    "physical_return_lines",
    "physical_returns",
)


@pytest.fixture
async def return_context():
    async with engine.begin() as db:
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        inspector = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
        other_product = await new_product(db, "RETURN-OTHER")
        where = (await chain(db))[-1]
        scopes = []
        for _ in range(2):
            order = await db.scalar(
                text(
                    "INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency,payment_terms,invoice_version,invoice_url) SELECT 'RT-'||gen_random_uuid(),id,500,1,'delivered','LKR','Net 30',3,'https://example.test/synthetic-invoice.pdf' FROM portal_users WHERE auth_user_id='integration-buyer' RETURNING id"
                )
            )
            line = await db.scalar(
                text(
                    "INSERT INTO order_items(order_id,product_id,quantity,unit_price,price_unit,pieces_per_unit,fulfilled_quantity,fulfilled_quantity_explicit) VALUES(:order,:product,5,100,'each',1,5,true) RETURNING id"
                ),
                {"order": order, "product": product},
            )
            claim = await db.scalar(
                text(
                    "INSERT INTO order_claims(order_id,buyer_id,status,reason,idempotency_key,request_hash) SELECT :order,buyer_id,'approved','damaged',gen_random_uuid()::text,repeat('a',64) FROM orders WHERE id=:order RETURNING id"
                ),
                {"order": order},
            )
            claim_line = await db.scalar(
                text(
                    "INSERT INTO order_claim_items(claim_id,order_item_id,product_id,quantity) VALUES(:claim,:line,:product,5) RETURNING id"
                ),
                {"claim": claim, "line": line, "product": product},
            )
            scopes.append(dict(order=order, line=line, claim=claim, claim_line=claim_line))
        await db.execute(
            text(
                "INSERT INTO sales_performance_adjustments(order_id,order_item_id,kind,selling_units_reduction,value_reduction,currency,claim_id,reason_code,reason,operation_id,request_hash,actor_id) VALUES(:order,:line,'return',1,100,'LKR',:claim,'return_confirmed',:reason,gen_random_uuid()::text,repeat('b',64),:actor)"
            ),
            {
                "order": scopes[0]["order"],
                "line": scopes[0]["line"],
                "claim": scopes[0]["claim"],
                "actor": actor,
                "reason": REASON,
            },
        )
    return dict(
        **scopes[0],
        other=scopes[1],
        actor=actor,
        inspector=inspector,
        product=product,
        other_product=other_product,
        where=where,
    )


async def insert_return(db, context, **changes):
    values = dict(context, operation=uuid4(), reason=REASON, **changes)
    identity = await db.scalar(
        text(
            "INSERT INTO physical_returns(order_id,claim_id,created_by,reason,creation_operation_id,creation_request_hash) VALUES(:order,:claim,:actor,:reason,:operation,repeat('a',64)) RETURNING id"
        ),
        values,
    )
    return identity


async def insert_line(db, context, identity, **changes):
    values = {**context, "id": identity, "quantity": 5, **changes}
    return await db.scalar(
        text(
            "INSERT INTO physical_return_lines(return_id,claim_item_id,order_item_id,product_id,authorized_quantity,price_unit,pieces_per_unit,inventory_unit_version) VALUES(:id,:claim_line,:line,:product,:quantity,'each',1,1) RETURNING id"
        ),
        values,
    )


async def authorized(context):
    async with engine.begin() as db:
        identity = await insert_return(db, context)
        line = await insert_line(db, context, identity)
    return identity, line


async def commercial_facts(db):
    return {
        table: [
            tuple(row)
            for row in (await db.execute(text(f"SELECT * FROM {table} ORDER BY id"))).all()
        ]
        for table in (
            "orders",
            "order_items",
            "order_claims",
            "order_claim_items",
            "sales_performance_adjustments",
            "products",
        )
    }


async def synthetic_command(db, context, kind, actor, *, operation=None):
    operation = operation or uuid4()
    command = await db.scalar(
        text(
            "INSERT INTO inventory_commands(operation_id,request_hash,kind,actor_id,source_type,completed,result_json) VALUES(:operation,repeat('a',64),:kind,:actor,'manual',true,'{}') RETURNING id"
        ),
        {"operation": operation, "kind": kind, "actor": actor},
    )
    return command, operation


async def receipt_facts(db, context, identity, line, quantity=3, *, command=None, operation=None):
    if command is None:
        command, operation = await synthetic_command(
            db, context, "return_receive", context["actor"], operation=operation
        )
    receipt = await db.scalar(
        text(
            "INSERT INTO return_receipts(return_id,received_by,reason,reference,operation_id,request_hash,command_id) VALUES(:id,:actor,:reason,'QA-RECEIPT',:operation,repeat('a',64),:command) RETURNING id"
        ),
        {
            "id": identity,
            "actor": context["actor"],
            "reason": REASON,
            "operation": operation,
            "command": command,
        },
    )
    receipt_line = await db.scalar(
        text(
            "INSERT INTO return_receipt_lines(receipt_id,return_line_id,location_id,quantity) VALUES(:receipt,:line,:where,:quantity) RETURNING id"
        ),
        {"receipt": receipt, "line": line, "where": context["where"], "quantity": quantity},
    )
    await db.execute(
        text("UPDATE physical_returns SET status=:status,version=version+1 WHERE id=:id"),
        {"id": identity, "status": "received" if quantity == 5 else "receiving"},
    )
    await db.execute(
        text(
            "UPDATE physical_return_lines SET received_quantity=received_quantity+:quantity WHERE id=:line"
        ),
        {"line": line, "quantity": quantity},
    )
    return receipt, receipt_line


async def dispose_facts(db, context, receipt_line, *, inspector=None, quantity=2):
    inspector = inspector or context["inspector"]
    command, operation = await synthetic_command(db, context, "return_restock", inspector)
    result = await db.scalar(
        text(
            "INSERT INTO return_dispositions(receipt_line_id,inspected_by,restock_quantity,reason,operation_id,request_hash,command_id) VALUES(:line,:actor,:quantity,:reason,:operation,repeat('a',64),:command) RETURNING id"
        ),
        {
            "line": receipt_line,
            "actor": inspector,
            "quantity": quantity,
            "reason": REASON,
            "operation": operation,
            "command": command,
        },
    )
    await db.execute(
        text(
            "UPDATE physical_return_lines SET disposed_quantity=disposed_quantity+:quantity WHERE id=(SELECT return_line_id FROM return_receipt_lines WHERE id=:id)"
        ),
        {"quantity": quantity, "id": receipt_line},
    )
    return result


@pytest.mark.parametrize("mismatch", ["claim_order", "claim_line", "order_line", "product"])
async def test_return_schema_links_same_order_lines(return_context, mismatch):
    c = return_context
    with pytest.raises(IntegrityError, match="RETURN_(CLAIM|LINE)_SCOPE_INVALID"):
        async with engine.begin() as db:
            identity = await insert_return(
                db, c, claim=c["other"]["claim"] if mismatch == "claim_order" else c["claim"]
            )
            changes = (
                {"claim_line": c["other"]["claim_line"]}
                if mismatch == "claim_line"
                else {"line": c["other"]["line"]}
                if mismatch == "order_line"
                else {"product": c["other_product"]}
                if mismatch == "product"
                else {}
            )
            await insert_line(db, c, identity, **changes)


async def test_return_authorization_is_unique_per_claim_and_original_lines_are_sealed(
    return_context,
):
    c = return_context
    identity, line = await authorized(c)
    for query, params in [
        ("UPDATE physical_return_lines SET authorized_quantity=4 WHERE id=:id", {"id": line}),
        ("DELETE FROM physical_return_lines WHERE id=:id", {"id": line}),
        (
            "UPDATE physical_returns SET reason='Changed immutable reason',version=2 WHERE id=:id",
            {"id": identity},
        ),
    ]:
        with pytest.raises(IntegrityError, match="RETURN_FACT_IMMUTABLE"):
            async with engine.begin() as db:
                await db.execute(text(query), params)
    with pytest.raises(IntegrityError):
        async with engine.begin() as db:
            await insert_return(db, c)
    with pytest.raises(IntegrityError, match="RETURN_LINE_SCOPE_INVALID"):
        async with engine.begin() as db:
            await insert_line(db, c, identity)


@pytest.mark.parametrize("target,status", [("order", "approved"), ("claim", "submitted")])
async def test_return_header_requires_delivered_order_and_approved_claim(
    return_context, target, status
):
    async with engine.begin() as db:
        await db.execute(
            text(
                f"UPDATE {'orders' if target == 'order' else 'order_claims'} SET status=:status WHERE id=:id"
            ),
            {"status": status, "id": return_context[target]},
        )
    with pytest.raises(IntegrityError, match="RETURN_CLAIM_SCOPE_INVALID"):
        async with engine.begin() as db:
            await insert_return(db, return_context)


@pytest.mark.parametrize(
    "column,value", [("received_quantity", 6), ("disposed_quantity", 1), ("received_quantity", -1)]
)
async def test_received_and_disposed_constraints(return_context, column, value):
    identity, line = await authorized(return_context)
    with pytest.raises(IntegrityError):
        async with engine.begin() as db:
            await db.execute(
                text(f"UPDATE physical_return_lines SET {column}=:value WHERE id=:id"),
                {"value": value, "id": line},
            )
            await db.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))


async def test_receipt_operation_is_unique(return_context):
    c = return_context
    identity, line = await authorized(c)
    async with engine.begin() as db:
        receipt, receipt_line = await receipt_facts(db, c, identity, line)
        row = (
            (await db.execute(text("SELECT * FROM return_receipts WHERE id=:id"), {"id": receipt}))
            .mappings()
            .one()
        )
        operation, command = row["operation_id"], row["command_id"]
    with pytest.raises(IntegrityError):
        async with engine.begin() as db:
            await receipt_facts(
                db, c, identity, line, quantity=1, command=command, operation=operation
            )
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT received_quantity FROM physical_return_lines WHERE id=:id"),
                {"id": line},
            )
            == 3
        )
        assert await db.scalar(text("SELECT count(*) FROM return_receipts")) == 1


async def test_receipt_line_cannot_refer_to_another_return(return_context):
    c = return_context
    identity, line = await authorized(c)
    other = {**c, **c["other"]}
    _, other_line = await authorized(other)
    with pytest.raises(IntegrityError, match="RETURN_RECEIPT_SCOPE_INVALID"):
        async with engine.begin() as db:
            await receipt_facts(db, c, identity, other_line)


async def test_disposition_requires_independent_inspector_and_cannot_exceed_receipt(return_context):
    c = return_context
    identity, line = await authorized(c)
    async with engine.begin() as db:
        _, receipt_line = await receipt_facts(db, c, identity, line)
    with pytest.raises(IntegrityError, match="RETURN_DISPOSITION_INVALID"):
        async with engine.begin() as db:
            await dispose_facts(db, c, receipt_line, inspector=c["actor"])
    with pytest.raises(IntegrityError):
        async with engine.begin() as db:
            await dispose_facts(db, c, receipt_line, quantity=4)
    async with engine.begin() as db:
        await dispose_facts(db, c, receipt_line, quantity=2)
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT disposed_quantity FROM physical_return_lines WHERE id=:id"),
                {"id": line},
            )
            == 2
        )


@pytest.mark.parametrize(
    "table", ["return_receipts", "return_receipt_lines", "return_dispositions", "return_operations"]
)
async def test_return_events_are_append_only(return_context, table):
    c = return_context
    identity, line = await authorized(c)
    if table == "return_operations":
        async with engine.begin() as db:
            await db.execute(
                text(
                    "UPDATE physical_returns SET status='cancelled',version=2,closed_at=NOW() WHERE id=:id"
                ),
                {"id": identity},
            )
            await db.execute(
                text(
                    "INSERT INTO return_operations(operation_id,actor_id,return_id,action,request_hash,result_json) VALUES(gen_random_uuid(),:actor,:id,'cancel',repeat('c',64),'{}')"
                ),
                {"actor": c["actor"], "id": identity},
            )
    else:
        async with engine.begin() as db:
            _, receipt_line = await receipt_facts(db, c, identity, line)
            if table == "return_dispositions":
                await dispose_facts(db, c, receipt_line)
    for action in ("UPDATE", "DELETE"):
        with pytest.raises(IntegrityError, match="RETURN_FACT_IMMUTABLE"):
            async with engine.begin() as db:
                await db.execute(
                    text(
                        f"UPDATE {table} SET created_at=created_at"
                        if action == "UPDATE" and table != "return_receipt_lines"
                        else f"UPDATE {table} SET quantity=quantity"
                        if action == "UPDATE"
                        else f"DELETE FROM {table}"
                    )
                )


def migration():
    path = Path(__file__).parents[2] / "app/migrations/versions/065_physical_returns.py"
    spec = importlib.util.spec_from_file_location("physical_return_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def upgrade(connection):
    with Operations.context(MigrationContext.configure(connection)):
        migration().upgrade()


def downgrade(connection):
    with Operations.context(MigrationContext.configure(connection)):
        migration().downgrade()


async def test_return_upgrade_does_not_rewrite_claims_sales_adjustments_or_invoices(return_context):
    async with engine.begin() as db:
        probe = await db.begin_nested()
        try:
            before = await commercial_facts(db)
            for name in RETURN_TABLES:
                await db.execute(text(f"DROP TABLE {name}"))
            await db.run_sync(upgrade)
            assert await commercial_facts(db) == before
            for name in RETURN_TABLES:
                assert await db.scalar(text(f"SELECT count(*) FROM {name}")) == 0
        finally:
            await probe.rollback()


async def test_return_application_rollback_and_reupgrade_preserves_facts(return_context):
    identity, line = await authorized(return_context)
    async with engine.begin() as db:
        before = (
            (await db.execute(text("SELECT * FROM physical_returns ORDER BY id"))).all(),
            (await db.execute(text("SELECT * FROM physical_return_lines ORDER BY id"))).all(),
        )
        await db.run_sync(downgrade)
        await db.run_sync(upgrade)
        after = (
            (await db.execute(text("SELECT * FROM physical_returns ORDER BY id"))).all(),
            (await db.execute(text("SELECT * FROM physical_return_lines ORDER BY id"))).all(),
        )
        assert before == after
    with pytest.raises(IntegrityError, match="RETURN_FACT_IMMUTABLE"):
        async with engine.begin() as db:
            await db.execute(text("DELETE FROM physical_returns WHERE id=:id"), {"id": identity})


@pytest.mark.parametrize("kind", ["duplicate", "zero", "bool", "identifier", "extra", "reason"])
async def test_return_input_is_bounded_explicit_and_strict(kind):
    body = {
        "operation_id": str(uuid4()),
        "reason": REASON,
        "claim_id": "1",
        "lines": [{"claim_item_id": "1", "quantity": 2}],
    }
    if kind == "duplicate":
        body["lines"] *= 2
    elif kind == "zero":
        body["lines"][0]["quantity"] = 0
    elif kind == "bool":
        body["lines"][0]["quantity"] = True
    elif kind == "identifier":
        body["claim_id"] = "01"
    elif kind == "extra":
        body["refund_amount"] = "100"
    else:
        body["reason"] = "short"
    with pytest.raises(ValidationError):
        ReturnAuthorize.model_validate(body)


@pytest.mark.parametrize(
    "change", ["unknown_fulfillment", "unknown_composition", "unit_version", "quantity"]
)
async def test_return_line_does_not_invent_historical_fulfillment_or_units(return_context, change):
    c = return_context
    if change in {"unknown_fulfillment", "unknown_composition"}:
        async with engine.begin() as db:
            sql = (
                "fulfilled_quantity=0, fulfilled_quantity_explicit=false"
                if change == "unknown_fulfillment"
                else "price_unit=NULL, pieces_per_unit=NULL"
            )
            await db.execute(text(f"UPDATE order_items SET {sql} WHERE id=:id"), {"id": c["line"]})
    with pytest.raises(IntegrityError, match="RETURN_LINE_SCOPE_INVALID"):
        async with engine.begin() as db:
            identity = await insert_return(db, c)
            if change == "unit_version":
                await db.execute(
                    text(
                        "INSERT INTO physical_return_lines(return_id,claim_item_id,order_item_id,product_id,authorized_quantity,price_unit,pieces_per_unit,inventory_unit_version) VALUES(:id,:claim_line,:line,:product,5,'each',1,2)"
                    ),
                    {**c, "id": identity},
                )
            else:
                await insert_line(db, c, identity, quantity=6 if change == "quantity" else 5)


async def test_return_quantities_cannot_be_double_authorized_across_claims(return_context):
    c = return_context
    async with engine.begin() as db:
        identity = await insert_return(db, c)
        await insert_line(db, c, identity, quantity=4)
        claim = await db.scalar(
            text(
                "INSERT INTO order_claims(order_id,buyer_id,status,reason,idempotency_key,request_hash) SELECT :order,buyer_id,'approved','damaged',gen_random_uuid()::text,repeat('c',64) FROM orders WHERE id=:order RETURNING id"
            ),
            c,
        )
        claim_line = await db.scalar(
            text(
                "INSERT INTO order_claim_items(claim_id,order_item_id,product_id,quantity) VALUES(:claim,:line,:product,5) RETURNING id"
            ),
            {**c, "claim": claim},
        )
    with pytest.raises(IntegrityError, match="RETURN_QUANTITY_EXCEEDED"):
        async with engine.begin() as db:
            identity = await insert_return(db, c, claim=claim)
            await insert_line(db, c, identity, claim_line=claim_line, quantity=2)


async def test_receipt_lines_cannot_be_appended_after_the_receipt_commits(return_context):
    c = return_context
    identity, line = await authorized(c)
    async with engine.begin() as db:
        receipt, _ = await receipt_facts(db, c, identity, line)
    with pytest.raises(IntegrityError, match="RETURN_RECEIPT_SCOPE_INVALID"):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "INSERT INTO return_receipt_lines(receipt_id,return_line_id,location_id,quantity) VALUES(:receipt,:line,:where,1)"
                ),
                {"receipt": receipt, "line": line, "where": c["where"]},
            )


async def test_return_receipt_inspection_and_closure_inputs_are_strict():
    common = {"operation_id": str(uuid4()), "reason": REASON, "expected_version": 1}
    receipt = {
        **common,
        "reference": "QA-001",
        "lines": [
            {
                "return_line_id": "1",
                "location_id": "2",
                "quantity": 1,
                "expected_balance_version": 0,
            }
        ],
    }
    assert ReturnReceive.model_validate(receipt).lines[0].quantity == 1
    for changed in (
        {**receipt, "reference": " "},
        {**receipt, "lines": receipt["lines"] * 2},
        {**receipt, "refund": True},
    ):
        with pytest.raises(ValidationError):
            ReturnReceive.model_validate(changed)
    inspection = {
        **common,
        "receipt_line_id": "1",
        "restock_quantity": 1,
        "write_off_quantity": 0,
        "expected_balance_version": 1,
    }
    assert ReturnInspect.model_validate(inspection).restock_quantity == 1
    for changed in (
        {**inspection, "restock_quantity": 0},
        {**inspection, "write_off_quantity": -1},
        {**inspection, "restock_quantity": True},
    ):
        with pytest.raises(ValidationError):
            ReturnInspect.model_validate(changed)
    assert ReturnClose.model_validate(common).waive_unreceived is False
    with pytest.raises(ValidationError):
        ReturnClose.model_validate({**common, "waive_unreceived": "true"})


RETURNS = "/api/v1/admin/orders"


def authorize_body(context, **changes):
    return {
        "operation_id": str(uuid4()),
        "claim_id": str(context["claim"]),
        "reason": REASON,
        "lines": [{"claim_item_id": str(context["claim_line"]), "quantity": 3}],
        **changes,
    }


async def authorize_http(client, context, headers, **body):
    response = await client.post(
        f"{RETURNS}/{context['order']}/returns",
        headers=headers,
        json=body or authorize_body(context),
    )
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    return response.json()


async def authorize_grants():
    await assign_role(["orders.manage", "orders.read", "inventory.read", "inventory.adjust"])


async def return_facts():
    async with engine.connect() as db:
        return {
            table: [
                tuple(row)
                for row in (await db.execute(text(f"SELECT * FROM {table} ORDER BY 1"))).all()
            ]
            for table in (*RETURN_TABLES, "audit_events")
        }


async def test_authorization_is_replay_safe_and_has_no_inventory_effect(
    api_client, return_context, staff_headers
):
    c = return_context
    await authorize_grants()
    body = authorize_body(c)
    async with engine.connect() as db:
        before = await commercial_facts(db)
    before_stock = await stock_state()
    before_stock.pop("audit")
    first = await authorize_http(api_client, c, staff_headers["admin"], **body)
    replay = await authorize_http(api_client, c, staff_headers["admin"], **body)
    assert replay == {**first, "replayed": True}
    assert first["status"] == "authorized" and first["version"] == 1
    assert first["lines"][0]["received_quantity"] == first["lines"][0]["disposed_quantity"] == 0
    assert first["lines"][0]["inventory_unit_version"] == 1
    after_stock = await stock_state()
    after_stock.pop("audit")
    assert after_stock == before_stock
    async with engine.connect() as db:
        assert await commercial_facts(db) == before
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='physical_return_authorized'"
                )
            )
            == 1
        )
    detail = await api_client.get(
        f"/api/v1/admin/returns/{first['id']}", headers=staff_headers["admin"]
    )
    assert detail.status_code == 200 and detail.json() == first
    listing = await api_client.get(
        f"{RETURNS}/{c['order']}/returns", headers=staff_headers["admin"]
    )
    assert listing.status_code == 200 and listing.json()["total_count"] == 1
    assert listing.json()["rows"][0]["line_count"] == 1
    assert (
        not {"creation_transaction_id", "creation_request_hash", "unit_price", "buyer_id"}
        & first.keys()
    )


async def test_return_authorization_rejects_other_order_claim(
    api_client, return_context, staff_headers
):
    await authorize_grants()
    c = return_context
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"{RETURNS}/{c['order']}/returns",
        headers=staff_headers["admin"],
        json=authorize_body(c, claim_id=str(c["other"]["claim"])),
    )
    assert response.status_code == 409 and response.json()["code"] == "RETURN_CLAIM_INVALID"
    assert (await return_facts(), await stock_state()) == before


@pytest.mark.parametrize(
    "change,code",
    [
        ("fulfillment", "FULFILLMENT_UNKNOWN"),
        ("composition", "RETURN_UNIT_BASIS_MISMATCH"),
        ("quantity", "RETURN_QUANTITY_EXCEEDED"),
    ],
)
async def test_unknown_legacy_fulfillment_does_not_assume_full_delivery(
    api_client, return_context, staff_headers, change, code
):
    c = return_context
    await authorize_grants()
    if change != "quantity":
        async with engine.begin() as db:
            assignment = (
                "fulfilled_quantity=0, fulfilled_quantity_explicit=false"
                if change == "fulfillment"
                else "price_unit=NULL,pieces_per_unit=NULL"
            )
            await db.execute(
                text(f"UPDATE order_items SET {assignment} WHERE id=:id"), {"id": c["line"]}
            )
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"{RETURNS}/{c['order']}/returns",
        headers=staff_headers["admin"],
        json=authorize_body(
            c,
            **(
                {"lines": [{"claim_item_id": str(c["claim_line"]), "quantity": 6}]}
                if change == "quantity"
                else {}
            ),
        ),
    )
    assert response.status_code == 409 and response.json()["code"] == code, response.text
    assert (await return_facts(), await stock_state()) == before


async def test_two_claims_cannot_over_authorize_delivered_line(
    api_client, return_context, staff_headers
):
    c = return_context
    await authorize_grants()
    async with engine.begin() as db:
        claim = await db.scalar(
            text(
                "INSERT INTO order_claims(order_id,buyer_id,status,reason,idempotency_key,request_hash) SELECT :order,buyer_id,'approved','damaged',gen_random_uuid()::text,repeat('c',64) FROM orders WHERE id=:order RETURNING id"
            ),
            c,
        )
        claim_line = await db.scalar(
            text(
                "INSERT INTO order_claim_items(claim_id,order_item_id,product_id,quantity) VALUES(:claim,:line,:product,5) RETURNING id"
            ),
            {**c, "claim": claim},
        )
    requests = [
        authorize_body(c, lines=[{"claim_item_id": str(c["claim_line"]), "quantity": 4}]),
        authorize_body(
            c, claim_id=str(claim), lines=[{"claim_item_id": str(claim_line), "quantity": 4}]
        ),
    ]
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(
            text("SELECT id FROM orders WHERE id=:id FOR UPDATE"), {"id": c["order"]}
        )
        tasks = [
            asyncio.create_task(
                api_client.post(
                    f"{RETURNS}/{c['order']}/returns", headers=staff_headers["admin"], json=body
                )
            )
            for body in requests
        ]
        try:
            waiting = 0
            for _ in range(100):
                async with engine.connect() as observer:
                    waiting = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%orders%' AND query ILIKE '%FOR UPDATE%'"
                        )
                    )
                if waiting >= 2:
                    break
                await asyncio.sleep(0.01)
            assert waiting >= 2, "both requests must reach the held order root"
            await transaction.commit()
            results = await asyncio.gather(*tasks)
        finally:
            if transaction.is_active:
                await transaction.rollback()
            await asyncio.gather(*tasks, return_exceptions=True)
    assert sorted(response.status_code for response in results) == [200, 409]
    denied = next(response for response in results if response.status_code == 409)
    assert denied.json()["code"] == "RETURN_QUANTITY_EXCEEDED", denied.text
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT sum(authorized_quantity) FROM physical_return_lines")) == 4
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='physical_return_authorized'"
                )
            )
            == 1
        )


@pytest.mark.parametrize("boundary", ["orders.manage", "inventory.adjust", "session"])
async def test_return_creation_replay_checks_current_authority(
    api_client, return_context, staff_headers, boundary
):
    c = return_context
    await authorize_grants()
    body = authorize_body(c)
    await authorize_http(api_client, c, staff_headers["admin"], **body)
    before = await return_facts(), await stock_state()
    if boundary == "session":
        async with engine.begin() as db:
            await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    else:
        await assign_role(
            [
                key
                for key in ["orders.manage", "orders.read", "inventory.read", "inventory.adjust"]
                if key != boundary
            ]
        )
    response = await api_client.post(
        f"{RETURNS}/{c['order']}/returns", headers=staff_headers["admin"], json=body
    )
    assert response.status_code in {401, 403}, response.text
    assert (await return_facts(), await stock_state()) == before


async def test_return_reuse_of_another_physical_workflow_key_is_refused(
    api_client, return_context, staff_headers
):
    c = return_context
    await authorize_grants()
    async with engine.begin() as db:
        _, operation = await synthetic_command(db, c, "receipt", c["actor"])
    response = await api_client.post(
        f"{RETURNS}/{c['order']}/returns",
        headers=staff_headers["admin"],
        json=authorize_body(c, operation_id=str(operation)),
    )
    assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT"
    body = authorize_body(c)
    await authorize_http(api_client, c, staff_headers["admin"], **body)
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        "/api/v1/admin/inventory/receipts",
        headers=staff_headers["admin"],
        json={
            "operation_id": body["operation_id"],
            "product_id": str(c["product"]),
            "location_id": str(c["where"]),
            "quantity": 1,
            "non_sellable": True,
            "expected_balance_version": 0,
            "reason": REASON,
            "reference": "QA-RETURN-REUSE",
        },
    )
    assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
        response.text
    )
    assert (await return_facts(), await stock_state()) == before
    await assign_role(
        ["orders.manage", "orders.read", "inventory.read", "inventory.adjust", "inventory.count"]
    )
    for path, payload in (
        (
            "/api/v1/admin/inventory/counts",
            {"location_id": str(c["where"]), "product_ids": [str(c["product"])]},
        ),
        (
            "/api/v1/admin/inventory/adjustments",
            {
                "reason_code": "audit_correction",
                "lines": [
                    {
                        "product_id": str(c["product"]),
                        "location_id": str(c["where"]),
                        "delta_on_hand": 1,
                        "delta_non_sellable": 0,
                        "expected_balance_version": 0,
                    }
                ],
            },
        ),
        ("/api/v1/admin/inventory/adjustments/9223372036854775807/cancel", {"expected_version": 1}),
    ):
        response = await api_client.post(
            path,
            headers=staff_headers["admin"],
            json={"operation_id": body["operation_id"], "reason": REASON, **payload},
        )
        assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
            response.text
        )
        assert (await return_facts(), await stock_state()) == before


async def test_return_original_authorization_replay_survives_later_receipt_facts(
    api_client, return_context, staff_headers
):
    c = return_context
    await authorize_grants()
    body = authorize_body(c, lines=[{"claim_item_id": str(c["claim_line"]), "quantity": 5}])
    original = await authorize_http(api_client, c, staff_headers["admin"], **body)
    async with engine.begin() as db:
        await receipt_facts(db, c, int(original["id"]), int(original["lines"][0]["id"]))
    repeated = await authorize_http(api_client, c, staff_headers["admin"], **body)
    assert repeated == {**original, "replayed": True}
    detail = await api_client.get(
        f"/api/v1/admin/returns/{original['id']}", headers=staff_headers["admin"]
    )
    assert (
        detail.status_code == 200
        and detail.json()["status"] == "receiving"
        and detail.json()["version"] == 2
    )
    assert detail.json()["lines"][0]["received_quantity"] == 3


@pytest.mark.parametrize("changed", ["reason", "quantity", "resource", "actor"])
async def test_return_uuid_is_actor_body_and_resource_bound(
    api_client, return_context, staff_headers, changed
):
    c = return_context
    await authorize_grants()
    body = authorize_body(c)
    await authorize_http(api_client, c, staff_headers["admin"], **body)
    before = await return_facts(), await stock_state()
    if changed == "reason":
        body = {**body, "reason": "Another reviewed physical return reason"}
    if changed == "quantity":
        body = {**body, "lines": [{"claim_item_id": str(c["claim_line"]), "quantity": 2}]}
    response = await api_client.post(
        f"{RETURNS}/{c['other']['order'] if changed == 'resource' else c['order']}/returns",
        headers=staff_headers["super" if changed == "actor" else "admin"],
        json=body,
    )
    assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
        response.text
    )
    assert (await return_facts(), await stock_state()) == before


@pytest.mark.parametrize("failure", ["audit", "commit"])
async def test_return_authorization_failure_has_no_success_or_partial_effect(
    api_client, return_context, staff_headers, monkeypatch, failure
):
    from app.modules.orders import return_service
    from sqlalchemy.ext.asyncio import AsyncSession

    c = return_context
    await authorize_grants()
    before = await return_facts(), await stock_state()

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic return authorization failure")

    if failure == "audit":
        monkeypatch.setattr(return_service, "record_event", fail)
    else:
        monkeypatch.setattr(AsyncSession, "commit", fail)
    response = await api_client.post(
        f"{RETURNS}/{c['order']}/returns", headers=staff_headers["admin"], json=authorize_body(c)
    )
    assert response.status_code == 500, response.text
    assert (await return_facts(), await stock_state()) == before
    assert "Synthetic return authorization failure" not in response.text


async def test_return_support_grant_cannot_authorize_even_with_all_permissions(
    api_client, return_context, staff_headers, buyer_headers
):
    import json

    c = return_context
    await authorize_grants()
    grant = str(uuid4())
    async with engine.begin() as db:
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
        + buyer_headers[1](
            "integration-admin",
            "integration-super-session",
            role="admin",
            mfa=True,
            support_session_id=grant,
            support_actor_id=c["inspector"],
            support_target_id=c["actor"],
            support_role="admin",
            super_admin_elevated=False,
        )
    }
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"{RETURNS}/{c['order']}/returns", headers=headers, json=authorize_body(c)
    )
    assert (
        response.status_code == 403
        and response.json()["code"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
    ), response.text
    assert (await return_facts(), await stock_state()) == before


async def test_return_read_permission_is_independent_of_creation_and_lists_are_bounded(
    api_client, return_context, staff_headers
):
    c = return_context
    await authorize_grants()
    result = await authorize_http(api_client, c, staff_headers["admin"])
    await assign_role(["orders.read"])
    url = f"{RETURNS}/{c['order']}/returns"
    listing = await api_client.get(url, headers=staff_headers["admin"], params={"limit": 1})
    assert listing.status_code == 200 and listing.json()["rows"][0]["id"] == result["id"]
    for params in ({"limit": 101}, {"page": 0}, {"page": 2147483648}):
        assert (
            await api_client.get(url, headers=staff_headers["admin"], params=params)
        ).status_code == 422
    assert (
        await api_client.get(
            f"/api/v1/admin/returns/{result['id']}", headers=staff_headers["admin"]
        )
    ).status_code == 200
    assert (
        await api_client.post(url, headers=staff_headers["admin"], json=authorize_body(c))
    ).status_code == 403
    await assign_role(["inventory.read"])
    assert (await api_client.get(url, headers=staff_headers["admin"])).status_code == 403


async def test_return_list_uses_batched_lines_and_stable_page_order(
    api_client, return_context, staff_headers
):
    from sqlalchemy import event

    c = return_context
    await authorize_grants()
    first = await authorize_http(api_client, c, staff_headers["admin"])
    async with engine.begin() as db:
        claim = await db.scalar(
            text(
                "INSERT INTO order_claims(order_id,buyer_id,status,reason,idempotency_key,request_hash) SELECT :order,buyer_id,'approved','damaged',gen_random_uuid()::text,repeat('c',64) FROM orders WHERE id=:order RETURNING id"
            ),
            c,
        )
        claim_line = await db.scalar(
            text(
                "INSERT INTO order_claim_items(claim_id,order_item_id,product_id,quantity) VALUES(:claim,:line,:product,2) RETURNING id"
            ),
            {**c, "claim": claim},
        )
    second = await authorize_http(
        api_client,
        c,
        staff_headers["admin"],
        **authorize_body(
            c, claim_id=str(claim), lines=[{"claim_item_id": str(claim_line), "quantity": 2}]
        ),
    )
    queries = []

    def capture(_conn, _cursor, statement, _params, _context, _many):
        if "physical_return" in statement:
            queries.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", capture)
    try:
        response = await api_client.get(
            f"{RETURNS}/{c['order']}/returns", headers=staff_headers["admin"], params={"limit": 1}
        )
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", capture)
    assert response.status_code == 200 and response.json()["total_count"] == 2
    assert response.json()["rows"][0]["id"] == second["id"]
    assert len(queries) == 2
    response = await api_client.get(
        f"{RETURNS}/{c['order']}/returns",
        headers=staff_headers["admin"],
        params={"limit": 1, "page": 2},
    )
    assert response.json()["rows"][0]["id"] == first["id"]


@pytest.mark.parametrize("mismatch", ["unit", "pieces", "custom_label"])
async def test_return_authorization_compares_complete_historical_unit_tuple(
    api_client, return_context, staff_headers, mismatch
):
    c = return_context
    await authorize_grants()
    if mismatch == "unit":
        order_basis = ("card", 1, None)
        current_basis = ("each", 1, None)
    elif mismatch == "pieces":
        order_basis = ("box", 2, None)
        current_basis = ("box", 3, None)
    else:
        order_basis = ("custom", 3, "Historical label")
        current_basis = ("custom", 3, "Current label")
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE order_items SET price_unit=:unit,pieces_per_unit=:pieces,custom_unit_label=:label WHERE id=:id"
            ),
            dict(zip(["unit", "pieces", "label"], order_basis, strict=True), id=c["line"]),
        )
        await db.execute(
            text(
                "UPDATE products SET price_unit=:unit,pieces_per_unit=:pieces,custom_unit_label=:label WHERE id=:id"
            ),
            dict(zip(["unit", "pieces", "label"], current_basis, strict=True), id=c["product"]),
        )
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"{RETURNS}/{c['order']}/returns", headers=staff_headers["admin"], json=authorize_body(c)
    )
    assert (
        response.status_code == 409 and response.json()["code"] == "RETURN_UNIT_BASIS_MISMATCH"
    ), response.text
    assert (await return_facts(), await stock_state()) == before


async def test_return_captures_current_inventory_version_only_after_matching_history(
    api_client, return_context, staff_headers
):
    c = return_context
    await authorize_grants()
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE products SET inventory_unit_version=7 WHERE id=:id"), {"id": c["product"]}
        )
    result = await authorize_http(api_client, c, staff_headers["admin"])
    assert result["lines"][0]["inventory_unit_version"] == 7
    assert result["lines"][0]["price_unit"] == "each" and result["lines"][0]["pieces_per_unit"] == 1


async def test_closed_return_received_goods_still_reduce_remaining_authorization(
    api_client, return_context, staff_headers
):
    c = return_context
    await authorize_grants()
    first = await authorize_http(api_client, c, staff_headers["admin"])
    async with engine.begin() as db:
        _, receipt_line = await receipt_facts(
            db, c, int(first["id"]), int(first["lines"][0]["id"]), quantity=3
        )
        # The first authorization was for 3: all 3 are received, then disposed.
        await db.execute(
            text("UPDATE physical_returns SET status='received',version=version+1 WHERE id=:id"),
            {"id": int(first["id"])},
        )
        await dispose_facts(db, c, receipt_line, quantity=3)
        await db.execute(
            text(
                "UPDATE physical_returns SET status='closed',version=version+1,closed_at=NOW() WHERE id=:id"
            ),
            {"id": int(first["id"])},
        )
        claim = await db.scalar(
            text(
                "INSERT INTO order_claims(order_id,buyer_id,status,reason,idempotency_key,request_hash) SELECT :order,buyer_id,'approved','damaged',gen_random_uuid()::text,repeat('c',64) FROM orders WHERE id=:order RETURNING id"
            ),
            c,
        )
        claim_line = await db.scalar(
            text(
                "INSERT INTO order_claim_items(claim_id,order_item_id,product_id,quantity) VALUES(:claim,:line,:product,5) RETURNING id"
            ),
            {**c, "claim": claim},
        )
    response = await api_client.post(
        f"{RETURNS}/{c['order']}/returns",
        headers=staff_headers["admin"],
        json=authorize_body(
            c, claim_id=str(claim), lines=[{"claim_item_id": str(claim_line), "quantity": 3}]
        ),
    )
    assert response.status_code == 409 and response.json()["code"] == "RETURN_QUANTITY_EXCEEDED", (
        response.text
    )
    result = await authorize_http(
        api_client,
        c,
        staff_headers["admin"],
        **authorize_body(
            c, claim_id=str(claim), lines=[{"claim_item_id": str(claim_line), "quantity": 2}]
        ),
    )
    assert result["lines"][0]["authorized_quantity"] == 2


async def test_return_reads_handle_canonical_id_and_maximum_page_boundaries(
    api_client, return_context, staff_headers
):
    c = return_context
    await authorize_grants()
    await authorize_http(api_client, c, staff_headers["admin"])
    for identity in ("01", "9223372036854775808", "-1"):
        response = await api_client.get(
            f"/api/v1/admin/returns/{identity}", headers=staff_headers["admin"]
        )
        assert response.status_code == 422 and response.json()["code"] == "INPUT_INVALID"
    response = await api_client.get(
        "/api/v1/admin/returns/9223372036854775807", headers=staff_headers["admin"]
    )
    assert response.status_code == 404
    response = await api_client.get(
        f"{RETURNS}/{c['order']}/returns",
        headers=staff_headers["admin"],
        params={"page": 2147483647, "limit": 100},
    )
    assert response.status_code == 200 and response.json()["rows"] == []


async def test_return_authorization_waits_for_product_before_locking_order_item(
    api_client, return_context, staff_headers
):
    c = return_context
    await authorize_grants()
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(
            text("SELECT id FROM products WHERE id=:id FOR UPDATE"), {"id": c["product"]}
        )
        task = asyncio.create_task(
            api_client.post(
                f"{RETURNS}/{c['order']}/returns",
                headers=staff_headers["admin"],
                json=authorize_body(c),
            )
        )
        try:
            waiting = 0
            for _ in range(100):
                async with engine.connect() as observer:
                    waiting = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%products%' AND query ILIKE '%FOR UPDATE%'"
                        )
                    )
                if waiting:
                    break
                await asyncio.sleep(0.01)
            assert waiting, "authorization must reach the held product lock"
            async with engine.begin() as probe:
                # A real row-lock probe proves the item was not acquired early.
                assert (
                    await probe.scalar(
                        text("SELECT id FROM order_items WHERE id=:id FOR UPDATE NOWAIT"),
                        {"id": c["line"]},
                    )
                    == c["line"]
                )
        finally:
            await transaction.rollback()
            response = await task
    assert response.status_code == 200, response.text


@pytest.fixture
async def receiving_context(api_client, return_context, ready_checkout, staff_headers):
    c = return_context
    await authorize_grants()
    header = await authorize_http(
        api_client,
        c,
        staff_headers["admin"],
        **authorize_body(c, lines=[{"claim_item_id": str(c["claim_line"]), "quantity": 5}]),
    )
    return {**c, "authorization": header}


def receive_body(context, **changes):
    return {
        "operation_id": str(uuid4()),
        "expected_version": 1,
        "reason": REASON,
        "reference": "QA-PHYSICAL-RETURN",
        "lines": [
            {
                "return_line_id": context["authorization"]["lines"][0]["id"],
                "location_id": str(context["where"]),
                "quantity": 3,
                "expected_balance_version": 0,
            }
        ],
        **changes,
    }


async def receive_http(client, context, headers, **body):
    response = await client.post(
        f"/api/v1/admin/returns/{context['authorization']['id']}/receipts",
        headers=headers,
        json=body or receive_body(context),
    )
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    return response.json()


async def financial_facts():
    async with engine.connect() as db:
        facts = await commercial_facts(db)
    facts.pop("products")
    return facts


async def test_partial_return_receipt_adds_quarantine_not_available(
    api_client, receiving_context, staff_headers
):
    c = receiving_context
    before_financial = await financial_facts()
    async with engine.connect() as db:
        before = tuple(
            (
                await db.execute(
                    text(
                        "SELECT stock,reserved_stock,non_sellable_stock FROM products WHERE id=:id"
                    ),
                    {"id": c["product"]},
                )
            ).one()
        )
    result = await receive_http(api_client, c, staff_headers["admin"])
    assert result["received_by"] == str(c["actor"]) and result["lines"][0]["quantity"] == 3
    assert (
        result["lines"][0]["price_unit"] == "each"
        and result["lines"][0]["inventory_unit_version"] == 1
    )
    assert await financial_facts() == before_financial
    async with engine.connect() as db:
        after = tuple(
            (
                await db.execute(
                    text(
                        "SELECT stock,reserved_stock,non_sellable_stock FROM products WHERE id=:id"
                    ),
                    {"id": c["product"]},
                )
            ).one()
        )
        assert after == (before[0] + 3, before[1], before[2] + 3)
        assert after[0] - after[1] - after[2] == before[0] - before[1] - before[2]
        assert tuple(
            (
                await db.execute(
                    text(
                        "SELECT on_hand,reserved,non_sellable,picked FROM inventory_balances WHERE product_id=:product AND location_id=:where"
                    ),
                    c,
                )
            ).one()
        ) == (3, 0, 3, 0)
        movement = (
            await db.execute(
                text(
                    "SELECT delta_on_hand,delta_reserved,delta_non_sellable,delta_picked,order_id FROM stock_movements WHERE command_id=:id"
                ),
                {"id": int(result["command_id"])},
            )
        ).one()
        assert tuple(movement) == (3, 0, 3, 0, c["order"])
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='physical_return_received'"
                )
            )
            == 1
        )
    detail = await api_client.get(
        f"/api/v1/admin/returns/{c['authorization']['id']}", headers=staff_headers["admin"]
    )
    assert detail.json()["status"] == "receiving" and detail.json()["version"] == 2
    assert detail.json()["lines"][0]["received_quantity"] == 3


async def test_lost_receipt_response_replay_does_not_double_stock(
    api_client, receiving_context, staff_headers
):
    from app.main import app
    from httpx import ASGITransport, AsyncClient, ReadTimeout

    class LoseReceiptResponse(ASGITransport):
        receipt: dict[str, object] | None = None

        async def handle_async_request(self, request):
            response = await super().handle_async_request(request)
            if response.status_code == 200:
                await response.aread()
                self.receipt = response.json()
                raise ReadTimeout("Synthetic committed return receipt timeout", request=request)
            return response

    c = receiving_context
    body = receive_body(c)
    path = f"/api/v1/admin/returns/{c['authorization']['id']}/receipts"
    transport = LoseReceiptResponse(app=app, raise_app_exceptions=False)
    async with AsyncClient(
        transport=transport, base_url="http://integration.test", headers=staff_headers["admin"]
    ) as client:
        with pytest.raises(ReadTimeout):
            await client.post(path, json=body)
    original = transport.receipt
    assert original is not None
    first = await return_facts(), await stock_state()
    replay = await receive_http(api_client, c, staff_headers["admin"], **body)
    assert replay == {**original, "replayed": True}
    assert (await return_facts(), await stock_state()) == first
    next_body = receive_body(
        c,
        expected_version=2,
        lines=[{**body["lines"][0], "quantity": 2, "expected_balance_version": 1}],
    )
    await receive_http(api_client, c, staff_headers["admin"], **next_body)
    after = await return_facts(), await stock_state()
    replay = await receive_http(api_client, c, staff_headers["admin"], **body)
    assert replay == {**original, "replayed": True}
    assert (await return_facts(), await stock_state()) == after
    detail = await api_client.get(
        f"/api/v1/admin/returns/{c['authorization']['id']}", headers=staff_headers["admin"]
    )
    assert detail.json()["status"] == "received" and detail.json()["version"] == 3


@pytest.mark.parametrize("failure", ["audit", "commit"])
async def test_receipt_audit_failure_rolls_back_return_and_inventory(
    api_client, receiving_context, staff_headers, monkeypatch, failure
):
    from app.modules.orders import return_service
    from sqlalchemy.ext.asyncio import AsyncSession

    c = receiving_context
    before = await return_facts(), await stock_state(), await financial_facts()

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic physical receipt failure")

    if failure == "audit":
        monkeypatch.setattr(return_service, "record_event", fail)
    else:
        monkeypatch.setattr(AsyncSession, "commit", fail)
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/receipts",
        headers=staff_headers["admin"],
        json=receive_body(c),
    )
    assert response.status_code == 500, response.text
    assert (await return_facts(), await stock_state(), await financial_facts()) == before
    assert "Synthetic physical receipt failure" not in response.text


async def test_two_receivers_cannot_exceed_authorization(
    api_client, receiving_context, staff_headers
):
    c = receiving_context
    receivers = [staff_headers["admin"], staff_headers["super"]]
    bodies = [receive_body(c), receive_body(c)]
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(
            text("SELECT id FROM orders WHERE id=:id FOR UPDATE"), {"id": c["order"]}
        )
        tasks = [
            asyncio.create_task(
                api_client.post(
                    f"/api/v1/admin/returns/{c['authorization']['id']}/receipts",
                    headers=receivers[index],
                    json=body,
                )
            )
            for index, body in enumerate(bodies)
        ]
        try:
            waiting = 0
            for _ in range(100):
                async with engine.connect() as observer:
                    waiting = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%orders%' AND query ILIKE '%FOR UPDATE%'"
                        )
                    )
                if waiting >= 2:
                    break
                await asyncio.sleep(0.01)
            assert waiting >= 2, "both receipt requests must wait at the order root"
            await transaction.commit()
            responses = await asyncio.gather(*tasks)
        finally:
            if transaction.is_active:
                await transaction.rollback()
            await asyncio.gather(*tasks, return_exceptions=True)
    assert sorted(response.status_code for response in responses) == [200, 409]
    denied = next(response for response in responses if response.status_code == 409)
    assert denied.json()["code"] == "VERSION_CONFLICT", denied.text
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/receipts",
        headers=staff_headers["admin"],
        json=receive_body(c, expected_version=2),
    )
    assert response.status_code == 409 and response.json()["code"] == "RETURN_QUANTITY_EXCEEDED"
    assert (await return_facts(), await stock_state()) == before
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT sum(quantity) FROM return_receipt_lines")) == 3
        assert (
            await db.scalar(
                text("SELECT count(*) FROM inventory_commands WHERE kind='return_receive'")
            )
            == 1
        )


@pytest.mark.parametrize(
    "failure",
    ["disabled", "inactive", "virtual", "return_version", "balance_version", "unit_basis"],
)
async def test_return_receipt_denials_leave_every_effect_unchanged(
    api_client, receiving_context, staff_headers, failure
):
    c = receiving_context
    body = receive_body(c)
    code = "VERSION_CONFLICT"
    status = 409
    async with engine.begin() as db:
        if failure == "disabled":
            await db.execute(
                text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
            )
            code = "INVENTORY_DISABLED"
        elif failure == "inactive":
            await db.execute(
                text("UPDATE inventory_locations SET active=false,version=version+1 WHERE id=:id"),
                {"id": c["where"]},
            )
            code = "RETURN_LOCATION_INVALID"
            status = 422
        elif failure == "virtual":
            body["lines"][0]["location_id"] = str(
                await db.scalar(
                    text(
                        "SELECT id FROM inventory_locations WHERE kind='bin' AND is_system_unallocated"
                    )
                )
            )
            code = "RETURN_LOCATION_INVALID"
            status = 422
        elif failure == "return_version":
            body["expected_version"] = 2
        elif failure == "balance_version":
            body["lines"][0]["expected_balance_version"] = 4
        else:
            await db.execute(
                text("UPDATE products SET inventory_unit_version=2 WHERE id=:id"),
                {"id": c["product"]},
            )
            code = "RETURN_UNIT_BASIS_MISMATCH"
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/receipts",
        headers=staff_headers["admin"],
        json=body,
    )
    assert response.status_code == status and response.json()["code"] == code, response.text
    assert (await return_facts(), await stock_state()) == before


async def test_return_receipt_refuses_uninitialized_legacy_product(
    api_client, return_context, staff_headers
):
    c = return_context
    await authorize_grants()
    c = {
        **c,
        "authorization": await authorize_http(
            api_client,
            c,
            staff_headers["admin"],
            **authorize_body(c, lines=[{"claim_item_id": str(c["claim_line"]), "quantity": 5}]),
        ),
    }
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/receipts",
        headers=staff_headers["admin"],
        json=receive_body(c),
    )
    assert response.status_code == 409 and response.json()["code"] == "INVENTORY_NOT_INITIALIZED", (
        response.text
    )
    assert (await return_facts(), await stock_state()) == before


@pytest.mark.parametrize("changed", ["reference", "quantity", "version", "actor"])
async def test_return_receipt_replay_is_actor_and_body_bound(
    api_client, receiving_context, staff_headers, changed
):
    c = receiving_context
    body = receive_body(c)
    await receive_http(api_client, c, staff_headers["admin"], **body)
    before = await return_facts(), await stock_state()
    if changed == "reference":
        body = {**body, "reference": "Different receipt reference"}
    elif changed == "quantity":
        body = {**body, "lines": [{**body["lines"][0], "quantity": 2}]}
    elif changed == "version":
        body = {**body, "expected_version": 2}
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/receipts",
        headers=staff_headers["super" if changed == "actor" else "admin"],
        json=body,
    )
    assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
        response.text
    )
    assert (await return_facts(), await stock_state()) == before


@pytest.mark.parametrize("boundary", ["orders.manage", "inventory.adjust", "session", "support"])
async def test_receipt_replay_requires_fresh_session_permissions_and_support_gate(
    api_client, receiving_context, staff_headers, buyer_headers, boundary
):
    import json

    c = receiving_context
    body = receive_body(c)
    await receive_http(api_client, c, staff_headers["admin"], **body)
    before = await return_facts(), await stock_state()
    headers = staff_headers["admin"]
    if boundary == "session":
        async with engine.begin() as db:
            await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    elif boundary == "support":
        grant = str(uuid4())
        async with engine.begin() as db:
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
            + buyer_headers[1](
                "integration-admin",
                "integration-super-session",
                role="admin",
                mfa=True,
                support_session_id=grant,
                support_actor_id=c["inspector"],
                support_target_id=c["actor"],
                support_role="admin",
                super_admin_elevated=False,
            )
        }
    else:
        await assign_role(
            [
                key
                for key in ["orders.manage", "orders.read", "inventory.read", "inventory.adjust"]
                if key != boundary
            ]
        )
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/receipts", headers=headers, json=body
    )
    assert response.status_code in {401, 403}, response.text
    if boundary == "support":
        assert response.json()["code"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
    assert (await return_facts(), await stock_state()) == before


async def test_return_receipt_exact_replay_survives_disabled_inventory(
    api_client, receiving_context, staff_headers
):
    c = receiving_context
    body = receive_body(c)
    original = await receive_http(api_client, c, staff_headers["admin"], **body)
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    before = await return_facts(), await stock_state()
    assert await receive_http(api_client, c, staff_headers["admin"], **body) == {
        **original,
        "replayed": True,
    }
    assert (await return_facts(), await stock_state()) == before


async def test_same_receipt_uuid_concurrent_retries_commit_once(
    api_client, receiving_context, staff_headers
):
    c = receiving_context
    body = receive_body(c)
    responses = await asyncio.gather(
        *[
            api_client.post(
                f"/api/v1/admin/returns/{c['authorization']['id']}/receipts",
                headers=staff_headers["admin"],
                json=body,
            )
            for _ in range(2)
        ]
    )
    assert [response.status_code for response in responses] == [200, 200]
    assert sorted(response.json()["replayed"] for response in responses) == [False, True]
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT sum(quantity) FROM return_receipt_lines")) == 3
        assert (
            await db.scalar(
                text("SELECT count(*) FROM inventory_commands WHERE kind='return_receive'")
            )
            == 1
        )


async def test_one_return_line_can_be_received_across_two_physical_bins(
    api_client, receiving_context, staff_headers
):
    from .test_internal_locations import location

    c = receiving_context
    body = receive_body(c)
    async with engine.begin() as db:
        parent = await db.scalar(
            text("SELECT parent_id FROM inventory_locations WHERE id=:id"), {"id": c["where"]}
        )
        other = await location(db, "bin", parent, "RETURN-BIN-2")
    body["lines"] = [
        {**body["lines"][0], "quantity": 2},
        {**body["lines"][0], "location_id": str(other), "quantity": 1},
    ]
    result = await receive_http(api_client, c, staff_headers["admin"], **body)
    assert sorted(line["quantity"] for line in result["lines"]) == [1, 2]
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT received_quantity FROM physical_return_lines WHERE id=:id"),
                {"id": int(body["lines"][0]["return_line_id"])},
            )
            == 3
        )
        assert (
            await db.scalar(
                text("SELECT sum(non_sellable) FROM inventory_balances WHERE product_id=:id"),
                {"id": c["product"]},
            )
            == 3
        )
    reversed_body = {**body, "lines": list(reversed(body["lines"]))}
    replay = await receive_http(api_client, c, staff_headers["admin"], **reversed_body)
    assert replay == {**result, "replayed": True}


async def test_receipt_waits_for_product_without_early_return_line_lock(
    api_client, receiving_context, staff_headers
):
    c = receiving_context
    body = receive_body(c)
    async with engine.connect() as holder:
        transaction = await holder.begin()
        await holder.execute(
            text("SELECT id FROM products WHERE id=:id FOR UPDATE"), {"id": c["product"]}
        )
        task = asyncio.create_task(
            api_client.post(
                f"/api/v1/admin/returns/{c['authorization']['id']}/receipts",
                headers=staff_headers["admin"],
                json=body,
            )
        )
        try:
            waiting = 0
            for _ in range(100):
                async with engine.connect() as observer:
                    waiting = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%products%' AND query ILIKE '%FOR UPDATE%'"
                        )
                    )
                if waiting:
                    break
                await asyncio.sleep(0.01)
            assert waiting, "receipt must reach the held product lock"
            async with engine.begin() as probe:
                assert await probe.scalar(
                    text("SELECT id FROM physical_return_lines WHERE id=:id FOR UPDATE NOWAIT"),
                    {"id": int(body["lines"][0]["return_line_id"])},
                ) == int(body["lines"][0]["return_line_id"])
        finally:
            await transaction.rollback()
            response = await task
    assert response.status_code == 200, response.text


async def test_receipt_preserves_order_read_redaction_in_inventory_history(
    api_client, receiving_context, staff_headers
):
    c = receiving_context
    result = await receive_http(api_client, c, staff_headers["admin"])
    await assign_role(["inventory.read"])
    response = await api_client.get(
        "/api/v1/admin/inventory/movements",
        headers=staff_headers["admin"],
        params={"command_id": result["command_id"]},
    )
    assert response.status_code == 200 and response.json()["order_references_visible"] is False
    row = response.json()["rows"][0]
    for key in (
        "order_id",
        "order_number",
        "order_item_id_snapshot",
        "source_id",
        "source_version",
        "reason",
        "reference",
    ):
        assert row[key] is None
    assert row["delta_on_hand"] == row["delta_non_sellable"] == 3


async def test_quarantine_receipt_preserves_another_orders_reservations_and_picks(
    api_client, receiving_context, ready_checkout, staff_headers
):
    c = receiving_context
    order, _, items = await order_fixtures.submitted_order(api_client, ready_checkout, quantity=4)
    await order_fixtures.approve_processing(api_client, order, staff_headers["admin"])
    async with engine.connect() as db:
        origin = await db.scalar(
            text("SELECT id FROM inventory_locations WHERE kind='bin' AND is_system_unallocated")
        )
        version = await db.scalar(
            text("SELECT inventory_effect_version FROM orders WHERE id=:id"), {"id": order}
        )
    picked = await api_client.post(
        f"/api/v1/admin/orders/{order}/picks",
        headers=staff_headers["admin"],
        json={
            "operation_id": str(uuid4()),
            "reason": REASON,
            "order_item_id": str(items[0]),
            "from_location_id": str(origin),
            "to_location_id": str(c["where"]),
            "quantity": 2,
            "expected_inventory_effect_version": version,
            "action": "pick",
        },
    )
    assert picked.status_code == 200, picked.text
    before = await stock_state()
    before_financial = await financial_facts()
    body = receive_body(c)
    async with engine.connect() as db:
        body["lines"][0]["expected_balance_version"] = await db.scalar(
            text(
                "SELECT version FROM inventory_balances WHERE product_id=:product AND location_id=:where"
            ),
            c,
        )
    await receive_http(api_client, c, staff_headers["admin"], **body)
    after = await stock_state()
    assert after["allocations"] == before["allocations"] and after["orders"] == before["orders"]
    assert await financial_facts() == before_financial
    product_before = next(row for row in before["products"] if row[0] == c["product"])
    product_after = next(row for row in after["products"] if row[0] == c["product"])
    assert product_before[2] == product_after[2] == 4
    assert product_after[1] == product_before[1] + 3 and product_after[3] == product_before[3] + 3
    async with engine.connect() as db:
        assert tuple(
            (
                await db.execute(
                    text(
                        "SELECT on_hand,reserved,non_sellable,picked FROM inventory_balances WHERE product_id=:product AND location_id=:where"
                    ),
                    c,
                )
            ).one()
        ) == (5, 2, 3, 2)


@pytest.mark.parametrize("invalid", ["quantity", "reference", "extra"])
async def test_private_receipt_validation_never_echoes_input_or_changes_state(
    api_client, receiving_context, staff_headers, invalid
):
    c = receiving_context
    body = receive_body(c)
    private_marker = "SyntheticPrivateReturnReference"
    if invalid == "quantity":
        body["lines"][0]["quantity"] = True
    elif invalid == "reference":
        body["reference"] = private_marker * 5
    else:
        body["financial_refund"] = private_marker
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/receipts",
        headers=staff_headers["admin"],
        json=body,
    )
    assert response.status_code == 422 and response.json()["code"] == "INPUT_INVALID", response.text
    if invalid == "quantity":
        assert response.json()["data"]["errors"] == [{"field": "quantity", "row": 1}]
    elif invalid == "reference":
        assert response.json()["data"]["errors"] == [{"field": "reference"}]
    else:
        assert not response.json().get("data")
    assert private_marker not in response.text
    assert (await return_facts(), await stock_state()) == before


async def test_receipt_rechecks_actual_shipped_capacity_after_authorization(
    api_client, receiving_context, staff_headers
):
    c = receiving_context
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE order_items SET fulfilled_quantity=2 WHERE id=:id"), {"id": c["line"]}
        )
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/receipts",
        headers=staff_headers["admin"],
        json=receive_body(c),
    )
    assert response.status_code == 409 and response.json()["code"] == "RETURN_QUANTITY_EXCEEDED", (
        response.text
    )
    assert (await return_facts(), await stock_state()) == before


@pytest.fixture
async def inspection_context(api_client, receiving_context, staff_headers):
    c = receiving_context
    receipt = await receive_http(api_client, c, staff_headers["admin"])
    return {**c, "receipt": receipt}


def inspection_body(context, **changes):
    return {
        "operation_id": str(uuid4()),
        "expected_version": 2,
        "reason": REASON,
        "receipt_line_id": context["receipt"]["lines"][0]["id"],
        "restock_quantity": 2,
        "write_off_quantity": 1,
        "expected_balance_version": 1,
        **changes,
    }


async def return_action(client, context, headers, action, body):
    response = await client.post(
        f"/api/v1/admin/returns/{context['authorization']['id']}/{action}",
        headers=headers,
        json=body,
    )
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    return response.json()


def terminal_body(version, **changes):
    return {"operation_id": str(uuid4()), "expected_version": version, "reason": REASON, **changes}


async def test_mixed_inspection_restock_and_writeoff_conserves_stock(
    api_client, inspection_context, staff_headers
):
    c = inspection_context
    before = await financial_facts()
    result = await return_action(
        api_client, c, staff_headers["super"], "inspections", inspection_body(c)
    )
    assert result["restock_quantity"] == 2 and result["write_off_quantity"] == 1
    assert result["inspected_by"] == str(c["inspector"])
    assert await financial_facts() == before
    async with engine.connect() as db:
        assert tuple(
            (
                await db.execute(
                    text(
                        "SELECT on_hand,reserved,non_sellable,picked,version FROM inventory_balances WHERE product_id=:product AND location_id=:where"
                    ),
                    c,
                )
            ).one()
        ) == (2, 0, 0, 0, 2)
        assert tuple(
            (
                await db.execute(
                    text(
                        "SELECT delta_on_hand,delta_non_sellable,delta_reserved,delta_picked FROM stock_movements WHERE command_id=:id"
                    ),
                    {"id": int(result["command_id"])},
                )
            ).one()
        ) == (-1, -3, 0, 0)
        assert (
            await db.scalar(
                text("SELECT kind FROM inventory_commands WHERE id=:id"),
                {"id": int(result["command_id"])},
            )
            == "return_write_off"
        )
    current = await api_client.get(
        f"/api/v1/admin/returns/{c['authorization']['id']}", headers=staff_headers["admin"]
    )
    assert current.json()["version"] == 3 and current.json()["lines"][0]["disposed_quantity"] == 3
    assert current.json()["status"] == "receiving"


@pytest.mark.parametrize("restock,writeoff", [(3, 0), (0, 3)])
async def test_pure_inspection_dispositions_preserve_exact_stock_equations(
    api_client, inspection_context, staff_headers, restock, writeoff
):
    c = inspection_context
    result = await return_action(
        api_client,
        c,
        staff_headers["super"],
        "inspections",
        inspection_body(c, restock_quantity=restock, write_off_quantity=writeoff),
    )
    async with engine.connect() as db:
        assert tuple(
            (
                await db.execute(
                    text(
                        "SELECT on_hand,non_sellable,reserved,picked FROM inventory_balances WHERE product_id=:product AND location_id=:where"
                    ),
                    c,
                )
            ).one()
        ) == (restock, 0, 0, 0)
        assert await db.scalar(
            text("SELECT kind FROM inventory_commands WHERE id=:id"),
            {"id": int(result["command_id"])},
        ) == ("return_restock" if restock else "return_write_off")


async def test_short_close_requires_explicit_waiver(api_client, inspection_context, staff_headers):
    c = inspection_context
    body = terminal_body(2, waive_unreceived=True)
    before = await return_facts(), await stock_state()
    denied = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/close",
        headers=staff_headers["admin"],
        json=body,
    )
    assert denied.status_code == 409 and denied.json()["code"] == "RETURN_NOT_INSPECTED", (
        denied.text
    )
    assert (await return_facts(), await stock_state()) == before
    await return_action(api_client, c, staff_headers["super"], "inspections", inspection_body(c))
    body = terminal_body(3)
    before = await return_facts(), await stock_state(), await financial_facts()
    denied = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/close",
        headers=staff_headers["admin"],
        json=body,
    )
    assert denied.status_code == 409 and denied.json()["code"] == "RETURN_WAIVER_REQUIRED", (
        denied.text
    )
    assert (await return_facts(), await stock_state(), await financial_facts()) == before
    # Closure is a manager action; inventory.adjust is not a hidden prerequisite.
    await assign_role(["orders.read", "orders.manage"])
    result = await return_action(
        api_client, c, staff_headers["admin"], "close", {**body, "waive_unreceived": True}
    )
    assert (
        result["status"] == "closed"
        and result["version"] == 4
        and result["waive_unreceived"] is True
    )
    assert await financial_facts() == before[2]
    replay = await return_action(
        api_client, c, staff_headers["admin"], "close", {**body, "waive_unreceived": True}
    )
    assert replay == {**result, "replayed": True}


async def test_cancel_only_before_any_receipt_and_exact_terminal_replay(
    api_client, receiving_context, staff_headers
):
    c = receiving_context
    await assign_role(["orders.manage", "orders.read"])
    body = terminal_body(1)
    before = await stock_state(), await financial_facts()
    original = await return_action(api_client, c, staff_headers["admin"], "cancel", body)
    assert original["status"] == "cancelled" and original["version"] == 2
    replay = await return_action(api_client, c, staff_headers["admin"], "cancel", body)
    assert replay == {**original, "replayed": True}
    after = await stock_state()
    before[0].pop("audit")
    after.pop("audit")
    assert after == before[0] and await financial_facts() == before[1]
    snapshot = await return_facts(), await stock_state()
    for action in ("close", "cancel"):
        response = await api_client.post(
            f"/api/v1/admin/returns/{c['authorization']['id']}/{action}",
            headers=staff_headers["admin"],
            json=terminal_body(2, **({"waive_unreceived": True} if action == "close" else {})),
        )
        assert response.status_code == 409 and response.json()["code"] == "RETURN_TERMINAL", (
            response.text
        )
    assert (await return_facts(), await stock_state()) == snapshot


async def test_cannot_cancel_received_return(api_client, inspection_context, staff_headers):
    c = inspection_context
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/cancel",
        headers=staff_headers["admin"],
        json=terminal_body(2),
    )
    assert response.status_code == 409 and response.json()["code"] == "RETURN_ALREADY_RECEIVED", (
        response.text
    )
    assert (await return_facts(), await stock_state()) == before


async def test_inspection_replay_and_concurrent_double_disposition(
    api_client, inspection_context, staff_headers
):
    c = inspection_context
    body = inspection_body(c)
    # A real held root forces both separate operation IDs to contend.
    async with engine.connect() as holder:
        tx = await holder.begin()
        await holder.execute(
            text("SELECT id FROM orders WHERE id=:id FOR UPDATE"), {"id": c["order"]}
        )
        tasks = [
            asyncio.create_task(
                api_client.post(
                    f"/api/v1/admin/returns/{c['authorization']['id']}/inspections",
                    headers=staff_headers["super"],
                    json={**body, "operation_id": str(uuid4())},
                )
            )
            for _ in range(2)
        ]
        try:
            for _ in range(100):
                async with engine.connect() as probe:
                    waits = await probe.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%orders%' AND query ILIKE '%FOR UPDATE%'"
                        )
                    )
                if waits >= 2:
                    break
                await asyncio.sleep(0.01)
            assert waits >= 2
            await tx.commit()
            responses = await asyncio.gather(*tasks)
        finally:
            if tx.is_active:
                await tx.rollback()
            await asyncio.gather(*tasks, return_exceptions=True)
    assert sorted(r.status_code for r in responses) == [200, 409], [
        (r.status_code, r.text) for r in responses
    ]
    assert next(r for r in responses if r.status_code == 409).json()["code"] == "VERSION_CONFLICT"
    good = next(r for r in responses if r.status_code == 200).json()
    exact = {**body, "operation_id": good["operation_id"]}
    before = await return_facts(), await stock_state()
    replay = await return_action(api_client, c, staff_headers["super"], "inspections", exact)
    assert replay == {**good, "replayed": True}
    denied = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/inspections",
        headers=staff_headers["super"],
        json=inspection_body(
            c,
            expected_version=3,
            expected_balance_version=2,
            restock_quantity=1,
            write_off_quantity=0,
        ),
    )
    assert denied.status_code == 409 and denied.json()["code"] == "RETURN_DISPOSITION_EXCEEDED", (
        denied.text
    )
    assert (await return_facts(), await stock_state()) == before


@pytest.mark.parametrize("failure", ["audit", "commit"])
@pytest.mark.parametrize("action", ["inspections", "close", "cancel"])
async def test_return_inspection_terminal_failure_rolls_back_every_effect(
    api_client, inspection_context, staff_headers, monkeypatch, failure, action
):
    from app.modules.orders import return_service
    from sqlalchemy.ext.asyncio import AsyncSession

    c = inspection_context
    if action == "cancel":
        # A second independent authorized return has no receipts.
        c = {**c, **c["other"]}
        header = await authorize_http(api_client, c, staff_headers["admin"])
        c = {**c, "authorization": header}
        body = terminal_body(1)
    elif action == "close":
        await return_action(
            api_client, c, staff_headers["super"], "inspections", inspection_body(c)
        )
        body = terminal_body(3, waive_unreceived=True)
    else:
        body = inspection_body(c)
    before = await return_facts(), await stock_state(), await financial_facts()

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic final inspection failure")

    monkeypatch.setattr(
        return_service if failure == "audit" else AsyncSession,
        "record_event" if failure == "audit" else "commit",
        fail,
    )
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/{action}",
        headers=staff_headers["super" if action == "inspections" else "admin"],
        json=body,
    )
    assert response.status_code == 500, response.text
    assert "Synthetic final inspection" not in response.text
    assert (await return_facts(), await stock_state(), await financial_facts()) == before


@pytest.mark.parametrize("receiver", ["admin", "super"])
async def test_inspector_must_differ_from_receiver_including_super_admin(
    api_client, receiving_context, staff_headers, receiver
):
    c = receiving_context
    if receiver == "admin":
        await assign_role(
            [
                "orders.read",
                "orders.manage",
                "inventory.read",
                "inventory.adjust",
                "inventory.approve",
            ]
        )
    c = {**c, "receipt": await receive_http(api_client, c, staff_headers[receiver])}
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/inspections",
        headers=staff_headers[receiver],
        json=inspection_body(c),
    )
    assert response.status_code == 409 and response.json()["code"] == "SELF_APPROVAL_FORBIDDEN", (
        response.text
    )
    assert (await return_facts(), await stock_state()) == before


async def test_independent_approve_does_not_require_inventory_adjust(
    api_client, receiving_context, staff_headers
):
    c = receiving_context
    c = {**c, "receipt": await receive_http(api_client, c, staff_headers["super"])}
    await assign_role(["orders.read", "orders.manage", "inventory.read", "inventory.approve"])
    result = await return_action(
        api_client, c, staff_headers["admin"], "inspections", inspection_body(c)
    )
    assert result["inspected_by"] == str(c["actor"])


@pytest.mark.parametrize("boundary", ["orders.manage", "inventory.approve", "session"])
async def test_inspection_replay_requires_current_authority(
    api_client, receiving_context, staff_headers, boundary
):
    c = receiving_context
    c = {**c, "receipt": await receive_http(api_client, c, staff_headers["super"])}
    await assign_role(["orders.read", "orders.manage", "inventory.read", "inventory.approve"])
    body = inspection_body(c)
    await return_action(api_client, c, staff_headers["admin"], "inspections", body)
    if boundary == "session":
        async with engine.begin() as db:
            await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    else:
        await assign_role(
            [
                x
                for x in ["orders.read", "orders.manage", "inventory.read", "inventory.approve"]
                if x != boundary
            ]
        )
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/inspections",
        headers=staff_headers["admin"],
        json=body,
    )
    assert response.status_code in {401, 403}, response.text
    assert (await return_facts(), await stock_state()) == before


@pytest.mark.parametrize("changed", ["quantity", "actor", "version", "return"])
async def test_inspection_replay_cannot_change_actor_body_or_resource(
    api_client, inspection_context, staff_headers, changed
):
    c = inspection_context
    body = inspection_body(c)
    await return_action(api_client, c, staff_headers["super"], "inspections", body)
    before = await return_facts(), await stock_state()
    target = c["authorization"]["id"]
    actor = "super"
    if changed == "quantity":
        body = {**body, "restock_quantity": 1}
    elif changed == "version":
        body = {**body, "expected_version": 3}
    elif changed == "actor":
        actor = "admin"
        await assign_role(["orders.read", "orders.manage", "inventory.read", "inventory.approve"])
    else:
        other = {**c, **c["other"]}
        header = await authorize_http(api_client, other, staff_headers["admin"])
        target = header["id"]
        before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{target}/inspections", headers=staff_headers[actor], json=body
    )
    assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
        response.text
    )
    assert (await return_facts(), await stock_state()) == before


async def test_receipt_owned_inspection_does_not_consume_another_receipts_quota(
    api_client, inspection_context, staff_headers
):
    c = inspection_context
    # Inspect only two of the three units, then only one remains available to this receipt.
    await return_action(
        api_client,
        c,
        staff_headers["super"],
        "inspections",
        inspection_body(c, restock_quantity=2, write_off_quantity=0),
    )
    before = await return_facts(), await stock_state()
    denied = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/inspections",
        headers=staff_headers["super"],
        json=inspection_body(
            c,
            expected_version=3,
            expected_balance_version=2,
            restock_quantity=2,
            write_off_quantity=0,
        ),
    )
    assert denied.status_code == 409 and denied.json()["code"] == "RETURN_DISPOSITION_EXCEEDED", (
        denied.text
    )
    assert (await return_facts(), await stock_state()) == before
    await return_action(
        api_client,
        c,
        staff_headers["super"],
        "inspections",
        inspection_body(
            c,
            expected_version=3,
            expected_balance_version=2,
            restock_quantity=0,
            write_off_quantity=1,
        ),
    )


async def test_inspection_refuses_missing_quarantine_even_with_receipt_remainder(
    api_client, inspection_context, staff_headers
):
    from .test_internal_inventory_movements import transfer

    c = inspection_context
    async with engine.begin() as db:
        from .test_internal_locations import location

        floor = await db.scalar(
            text("SELECT parent_id FROM inventory_locations WHERE id=:id"), {"id": c["where"]}
        )
        destination = await location(db, "bin", floor, "RETURN-OTHER-BIN")
    # Existing valid non-sellable transfer removes the quarantine from the receipt bin.
    body = transfer(
        c["product"], c["where"], destination, quantity=3, state="non_sellable", origin_version=1
    )
    moved = await api_client.post(
        "/api/v1/admin/inventory/transfers", headers=staff_headers["admin"], json=body
    )
    assert moved.status_code == 200, moved.text
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/inspections",
        headers=staff_headers["super"],
        json=inspection_body(c, expected_balance_version=2),
    )
    assert (
        response.status_code == 409 and response.json()["code"] == "RETURN_DISPOSITION_EXCEEDED"
    ), response.text
    assert (await return_facts(), await stock_state()) == before


async def test_full_close_without_waiver_preserves_commercial_facts_and_replay(
    api_client, inspection_context, staff_headers
):
    c = inspection_context
    await receive_http(
        api_client,
        c,
        staff_headers["admin"],
        **receive_body(
            c,
            expected_version=2,
            lines=[{**receive_body(c)["lines"][0], "quantity": 2, "expected_balance_version": 1}],
        ),
    )
    await return_action(
        api_client,
        c,
        staff_headers["super"],
        "inspections",
        inspection_body(c, expected_version=3, expected_balance_version=2),
    )
    # Retrieve immutable second receipt-line identity in the isolated DB; T030 owns read UI.
    async with engine.connect() as db:
        second = await db.scalar(
            text(
                "SELECT max(rl.id) FROM return_receipt_lines rl JOIN return_receipts r ON r.id=rl.receipt_id WHERE r.return_id=:id"
            ),
            {"id": int(c["authorization"]["id"])},
        )
    await return_action(
        api_client,
        c,
        staff_headers["super"],
        "inspections",
        inspection_body(
            c,
            receipt_line_id=str(second),
            expected_version=4,
            expected_balance_version=3,
            restock_quantity=2,
            write_off_quantity=0,
        ),
    )
    before = await financial_facts()
    body = terminal_body(5)
    result = await return_action(api_client, c, staff_headers["admin"], "close", body)
    assert (
        result["version"] == 6
        and result["status"] == "closed"
        and result["waive_unreceived"] is False
    )
    assert await financial_facts() == before
    assert await return_action(api_client, c, staff_headers["admin"], "close", body) == {
        **result,
        "replayed": True,
    }
    snapshot = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/inspections",
        headers=staff_headers["super"],
        json=inspection_body(c, expected_version=6),
    )
    assert response.status_code == 409 and response.json()["code"] == "RETURN_TERMINAL", (
        response.text
    )
    assert (await return_facts(), await stock_state()) == snapshot


async def test_unfinished_return_blocks_empty_bin_archive_until_explicit_close(
    api_client, inspection_context, staff_headers
):
    c = inspection_context
    await return_action(
        api_client,
        c,
        staff_headers["super"],
        "inspections",
        inspection_body(c, restock_quantity=0, write_off_quantity=3),
    )
    await assign_role(
        ["orders.read", "orders.manage", "inventory.read", "inventory.locations.manage"]
    )
    async with engine.connect() as db:
        version = await db.scalar(
            text("SELECT version FROM inventory_locations WHERE id=:id"), {"id": c["where"]}
        )
    endpoint = f"/api/v1/admin/inventory/locations/{c['where']}"
    before = await return_facts(), await stock_state()
    denied = await api_client.patch(
        endpoint,
        headers=staff_headers["admin"],
        json={"expected_version": version, "active": False},
    )
    assert denied.status_code == 409 and denied.json()["code"] == "LOCATION_IN_USE", denied.text
    assert (await return_facts(), await stock_state()) == before
    await return_action(
        api_client, c, staff_headers["admin"], "close", terminal_body(3, waive_unreceived=True)
    )
    response = await api_client.patch(
        endpoint,
        headers=staff_headers["admin"],
        json={"expected_version": version, "active": False},
    )
    assert response.status_code == 200, response.text


@pytest.mark.parametrize("action", ["inspections", "close", "cancel"])
async def test_return_new_actions_refuse_real_support_grants_without_effect(
    api_client, inspection_context, staff_headers, buyer_headers, action
):
    import json

    c = inspection_context
    await assign_role(
        ["orders.read", "orders.manage", "inventory.read", "inventory.adjust", "inventory.approve"]
    )
    grant = str(uuid4())
    async with engine.begin() as db:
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
        + buyer_headers[1](
            "integration-admin",
            "integration-super-session",
            role="admin",
            mfa=True,
            support_session_id=grant,
            support_actor_id=c["inspector"],
            support_target_id=c["actor"],
            support_role="admin",
            super_admin_elevated=False,
        )
    }
    body = inspection_body(c) if action == "inspections" else terminal_body(2)
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/{action}", headers=headers, json=body
    )
    assert (
        response.status_code == 403
        and response.json()["code"] == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
    ), response.text
    assert (await return_facts(), await stock_state()) == before


@pytest.mark.parametrize("action", ["close", "cancel"])
@pytest.mark.parametrize(
    "changed", ["reason", "actor", "action", "version", "permission", "session"]
)
async def test_terminal_replay_is_actor_body_action_and_current_authority_bound(
    api_client, receiving_context, staff_headers, action, changed
):
    c = receiving_context
    body = terminal_body(1, **({"waive_unreceived": True} if action == "close" else {}))
    await return_action(api_client, c, staff_headers["admin"], action, body)
    before = await return_facts(), await stock_state()
    actor = "admin"
    if changed == "reason":
        body = {**body, "reason": "A different cancellation or closure reason"}
    elif changed == "actor":
        actor = "super"
    elif changed == "action":
        action = "cancel" if action == "close" else "close"
        body.pop("waive_unreceived", None)
    elif changed == "version":
        body = {**body, "expected_version": 2}
    elif changed == "permission":
        await assign_role(["orders.read"])
    else:
        async with engine.begin() as db:
            await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/{action}",
        headers=staff_headers[actor],
        json=body,
    )
    if changed in {"permission", "session"}:
        assert response.status_code in {401, 403}, response.text
    else:
        assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT", (
            response.text
        )
    assert (await return_facts(), await stock_state()) == before


async def test_return_close_keeps_original_inspection_receipt_replay_valid_when_tracking_disabled(
    api_client, inspection_context, staff_headers
):
    c = inspection_context
    body = inspection_body(c)
    original = await return_action(api_client, c, staff_headers["super"], "inspections", body)
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    await return_action(
        api_client, c, staff_headers["admin"], "close", terminal_body(3, waive_unreceived=True)
    )
    before = await return_facts(), await stock_state()
    assert await return_action(api_client, c, staff_headers["super"], "inspections", body) == {
        **original,
        "replayed": True,
    }
    assert (await return_facts(), await stock_state()) == before


@pytest.mark.parametrize(
    "boundary", ["version", "balance", "unit", "disabled", "scope", "overflow"]
)
async def test_inspection_current_boundary_denials_leave_no_effect(
    api_client, inspection_context, staff_headers, boundary
):
    c = inspection_context
    body = inspection_body(c)
    code = "VERSION_CONFLICT"
    status = 409
    if boundary == "version":
        body["expected_version"] = 1
    elif boundary == "balance":
        body["expected_balance_version"] = 0
    elif boundary == "unit":
        async with engine.begin() as db:
            await db.execute(
                text("UPDATE products SET inventory_unit_version=2 WHERE id=:product"), c
            )
        code = "RETURN_UNIT_BASIS_MISMATCH"
    elif boundary == "disabled":
        async with engine.begin() as db:
            await db.execute(
                text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
            )
        code = "INVENTORY_DISABLED"
    elif boundary == "scope":
        body["receipt_line_id"] = "9223372036854775807"
        status, code = 422, "RETURN_LINE_INVALID"
    else:
        body["expected_version"] = 2147483647
    before = await return_facts(), await stock_state()
    response = await api_client.post(
        f"/api/v1/admin/returns/{c['authorization']['id']}/inspections",
        headers=staff_headers["super"],
        json=body,
    )
    assert response.status_code == status and response.json()["code"] == code, response.text
    assert (await return_facts(), await stock_state()) == before


async def test_inspection_same_uuid_concurrent_retry_is_one_stock_release(
    api_client, inspection_context, staff_headers
):
    c = inspection_context
    body = inspection_body(c)
    responses = await asyncio.gather(
        *[
            api_client.post(
                f"/api/v1/admin/returns/{c['authorization']['id']}/inspections",
                headers=staff_headers["super"],
                json=body,
            )
            for _ in range(2)
        ]
    )
    assert [r.status_code for r in responses] == [200, 200], [r.text for r in responses]
    assert sorted(r.json()["replayed"] for r in responses) == [False, True]
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM return_dispositions")) == 1
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM inventory_commands WHERE kind IN ('return_restock','return_write_off')"
                )
            )
            == 1
        )


async def test_inspection_waits_for_product_without_early_return_line_lock(
    api_client, inspection_context, staff_headers
):
    c = inspection_context
    async with engine.connect() as holder:
        tx = await holder.begin()
        await holder.execute(text("SELECT id FROM products WHERE id=:product FOR UPDATE"), c)
        task = asyncio.create_task(
            api_client.post(
                f"/api/v1/admin/returns/{c['authorization']['id']}/inspections",
                headers=staff_headers["super"],
                json=inspection_body(c),
            )
        )
        try:
            for _ in range(100):
                async with engine.connect() as observer:
                    waits = await observer.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%products%' AND query ILIKE '%FOR UPDATE%'"
                        )
                    )
                if waits:
                    break
                await asyncio.sleep(0.01)
            assert waits
            async with engine.begin() as probe:
                line_id = int(c["authorization"]["lines"][0]["id"])
                assert (
                    await probe.scalar(
                        text("SELECT id FROM physical_return_lines WHERE id=:id FOR UPDATE NOWAIT"),
                        {"id": line_id},
                    )
                    == line_id
                )
        finally:
            await tx.rollback()
            response = await task
    assert response.status_code == 200, response.text


async def test_return_ui_options_are_scoped_bounded_and_known_quantity_only(
    api_client, return_context, staff_headers
):
    c = return_context
    await assign_role(["orders.read"])
    endpoint = f"/api/v1/admin/orders/{c['order']}/returns/options"
    result = await api_client.get(endpoint, headers=staff_headers["admin"], params={"limit": 1})
    assert result.status_code == 200 and result.headers["cache-control"] == "private, no-store", (
        result.text
    )
    page = result.json()
    assert page["total_count"] == 1 and len(page["rows"]) == 1
    row = page["rows"][0]
    assert row["claim_id"] == str(c["claim"]) and row["claim_item_id"] == str(c["claim_line"])
    assert row["maximum_quantity"] == row["shipped_quantity"] == 5 and row["blocked_code"] is None
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE order_items SET fulfilled_quantity=0,fulfilled_quantity_explicit=false WHERE id=:id"
            ),
            {"id": c["line"]},
        )
    row = (await api_client.get(endpoint, headers=staff_headers["admin"])).json()["rows"][0]
    assert (
        row["shipped_quantity"] is None
        and row["maximum_quantity"] == 0
        and row["blocked_code"] == "FULFILLMENT_UNKNOWN"
    )
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE order_items SET fulfilled_quantity_explicit=true WHERE id=:id"),
            {"id": c["line"]},
        )
    row = (await api_client.get(endpoint, headers=staff_headers["admin"])).json()["rows"][0]
    assert row["shipped_quantity"] == 0 and row["blocked_code"] == "RETURN_QUANTITY_EXCEEDED"
    assert (
        await api_client.get(
            endpoint, headers=staff_headers["admin"], params={"page": 2, "limit": 1}
        )
    ).json()["rows"] == []


async def test_return_ui_options_never_offer_an_already_authorized_claim(
    api_client, receiving_context, staff_headers
):
    c = receiving_context
    endpoint = f"/api/v1/admin/orders/{c['order']}/returns/options"
    response = await api_client.get(endpoint, headers=staff_headers["admin"])
    assert response.status_code == 200, response.text
    row = response.json()["rows"][0]
    assert row["maximum_quantity"] == 0 and row["blocked_code"] == "RETURN_ALREADY_AUTHORIZED"


async def test_return_receipt_read_returns_current_disposition_without_altering_original_replay(
    api_client, inspection_context, staff_headers
):
    c = inspection_context
    before = await return_facts(), await stock_state()
    endpoint = f"/api/v1/admin/returns/{c['authorization']['id']}/receipts"
    response = await api_client.get(endpoint, headers=staff_headers["admin"], params={"limit": 1})
    assert (
        response.status_code == 200 and response.headers["cache-control"] == "private, no-store"
    ), response.text
    row = response.json()["rows"][0]
    assert row["id"] == c["receipt"]["lines"][0]["id"] and row["disposed_quantity"] == 0
    assert (
        row["received_by"] == str(c["actor"])
        and row["quantity"] == 3
        and row["location_id"] == str(c["where"])
    )
    assert (await return_facts(), await stock_state()) == before
    await return_action(api_client, c, staff_headers["super"], "inspections", inspection_body(c))
    response = await api_client.get(endpoint, headers=staff_headers["admin"])
    assert response.json()["rows"][0]["disposed_quantity"] == 3
    assert (
        await api_client.get(
            endpoint, headers=staff_headers["admin"], params={"page": 2, "limit": 1}
        )
    ).json()["rows"] == []


@pytest.mark.parametrize("suffix", ["options", "receipts"])
async def test_return_ui_read_boundaries_and_permissions(
    api_client, receiving_context, staff_headers, suffix
):
    c = receiving_context
    endpoint = (
        f"/api/v1/admin/orders/{c['order']}/returns/options"
        if suffix == "options"
        else f"/api/v1/admin/returns/{c['authorization']['id']}/receipts"
    )
    for params in [{"limit": 101}, {"page": 0}]:
        response = await api_client.get(endpoint, headers=staff_headers["admin"], params=params)
        assert response.status_code == 422
    await assign_role(["inventory.read"])
    before = await return_facts(), await stock_state()
    response = await api_client.get(endpoint, headers=staff_headers["admin"])
    assert response.status_code == 403, response.text
    assert (await return_facts(), await stock_state()) == before


async def test_return_option_capacity_tracks_other_claim_authorization_and_cancel(
    api_client, return_context, staff_headers
):
    c = return_context
    await authorize_grants()
    first = await authorize_http(api_client, c, staff_headers["admin"])
    async with engine.begin() as db:
        claim = await db.scalar(
            text(
                "INSERT INTO order_claims(order_id,buyer_id,status,reason,idempotency_key,request_hash) SELECT :order,buyer_id,'approved','damaged',gen_random_uuid()::text,repeat('e',64) FROM orders WHERE id=:order RETURNING id"
            ),
            c,
        )
        claim_line = await db.scalar(
            text(
                "INSERT INTO order_claim_items(claim_id,order_item_id,product_id,quantity) VALUES(:claim,:line,:product,5) RETURNING id"
            ),
            {**c, "claim": claim},
        )
    endpoint = f"/api/v1/admin/orders/{c['order']}/returns/options"
    response = await api_client.get(endpoint, headers=staff_headers["admin"])
    candidate = next(
        row for row in response.json()["rows"] if row["claim_item_id"] == str(claim_line)
    )
    assert candidate["maximum_quantity"] == 2 and candidate["blocked_code"] is None
    await return_action(
        api_client,
        {**c, "authorization": first},
        staff_headers["admin"],
        "cancel",
        terminal_body(1),
    )
    response = await api_client.get(endpoint, headers=staff_headers["admin"])
    candidate = next(
        row for row in response.json()["rows"] if row["claim_item_id"] == str(claim_line)
    )
    assert candidate["maximum_quantity"] == 5 and candidate["blocked_code"] is None

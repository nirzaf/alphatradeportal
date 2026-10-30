"""Cross-feature journeys against the migrated, isolated PostgreSQL database."""

import asyncio
import json
from decimal import Decimal
from uuid import uuid4

import pytest
from app.platform.database.database import engine
from sqlalchemy import text

from . import test_internal_context_catalog as catalog
from . import test_internal_inventory_adjustments as adjustments
from . import test_internal_inventory_order_races as orders
from . import test_internal_physical_returns as returns
from . import test_internal_task_context_security as task_context
from . import test_internal_task_states as task_states
from .test_access_control import assign_role
from .test_internal_inventory_movements import TRANSFERS, bins, pick, post_ok, transfer

buyer_headers = orders.buyer_headers
ready_checkout = orders.ready_checkout
staff_headers = orders.staff_headers
approvers = adjustments.approvers
actors = catalog.actors
context_book = catalog.context_book
catalog_book = catalog.catalog_book
task_actors = task_states.task_actors
pytestmark = pytest.mark.integration


async def stock_snapshot(product):
    async with engine.connect() as db:
        balances = (
            await db.execute(
                text(
                    "SELECT coalesce(sum(on_hand),0),coalesce(sum(reserved),0),"
                    "coalesce(sum(non_sellable),0),coalesce(sum(picked),0) "
                    "FROM inventory_balances WHERE product_id=:id"
                ),
                {"id": product},
            )
        ).one()
        counters = (
            await db.execute(
                text("SELECT stock,reserved_stock,non_sellable_stock FROM products WHERE id=:id"),
                {"id": product},
            )
        ).one()
        allocations = (
            await db.execute(
                text(
                    "SELECT coalesce(sum(quantity),0),coalesce(sum(picked_quantity),0) "
                    "FROM reservation_allocations WHERE product_id=:id"
                ),
                {"id": product},
            )
        ).one()
        movements = (
            await db.execute(
                text(
                    "SELECT coalesce(sum(delta_on_hand),0),coalesce(sum(delta_reserved),0),"
                    "coalesce(sum(delta_non_sellable),0),coalesce(sum(delta_picked),0) "
                    "FROM stock_movements WHERE product_id=:id"
                ),
                {"id": product},
            )
        ).one()
        per_location = (
            await db.execute(
                text("""
                    SELECT b.on_hand,b.reserved,b.non_sellable,b.picked,
                           coalesce(m.on_hand,0),coalesce(m.reserved,0),
                           coalesce(m.non_sellable,0),coalesce(m.picked,0),
                           coalesce(a.reserved,0),coalesce(a.picked,0)
                    FROM inventory_balances b
                    LEFT JOIN (SELECT location_id,sum(delta_on_hand) on_hand,
                                      sum(delta_reserved) reserved,sum(delta_non_sellable) non_sellable,
                                      sum(delta_picked) picked
                               FROM stock_movements WHERE product_id=:id GROUP BY location_id) m
                      ON m.location_id=b.location_id
                    LEFT JOIN (SELECT location_id,sum(quantity) reserved,sum(picked_quantity) picked
                               FROM reservation_allocations WHERE product_id=:id GROUP BY location_id) a
                      ON a.location_id=b.location_id
                    WHERE b.product_id=:id
                """),
                {"id": product},
            )
        ).all()
    assert tuple(counters) == tuple(balances[:3])
    assert tuple(allocations) == (balances[1], balances[3])
    assert tuple(movements) == tuple(balances)
    for row in per_location:
        assert tuple(row[:4]) == tuple(row[4:8])
        assert (row[1], row[3]) == tuple(row[8:10])
    return tuple(balances)


async def balance_version(product, location):
    async with engine.connect() as db:
        return await db.scalar(
            text(
                "SELECT coalesce((SELECT version FROM inventory_balances "
                "WHERE product_id=:product AND location_id=:location),0)"
            ),
            {"product": product, "location": location},
        )


async def order_money(order):
    async with engine.connect() as db:
        return (
            await db.execute(
                text(
                    "SELECT o.total_amount,o.currency,i.quantity,i.unit_price,i.line_total,"
                    "i.original_price,i.price_unit,i.pieces_per_unit "
                    "FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.id=:id"
                ),
                {"id": order},
            )
        ).all()


@pytest.mark.parametrize("ready_checkout", [20], indirect=True)
async def test_order_inventory_return_count_and_ledger_reconcile(
    api_client, ready_checkout, staff_headers, approvers
):
    product, buyer = ready_checkout
    admin = staff_headers["admin"]
    await assign_role(["orders.read", "orders.manage", "inventory.read", "inventory.adjust"])
    first, second, virtual = await bins()
    assert await stock_snapshot(product) == (20, 0, 0, 0)
    for destination, quantity in ((first, 6), (second, 14)):
        await post_ok(
            api_client,
            TRANSFERS,
            admin,
            transfer(
                product,
                virtual,
                destination,
                quantity=quantity,
                origin_version=await balance_version(product, virtual),
            ),
        )
        assert await stock_snapshot(product) == (20, 0, 0, 0)

    order, number, lines = await orders.submitted_order(api_client, ready_checkout)
    money = await order_money(order)
    assert await stock_snapshot(product) == (20, 10, 0, 0)
    async with engine.connect() as db:
        allocations = (
            await db.execute(
                text(
                    "SELECT location_id,quantity FROM reservation_allocations WHERE order_item_id=:id ORDER BY location_id"
                ),
                {"id": lines[0]},
            )
        ).all()
    assert len(allocations) == 2 and sum(row.quantity for row in allocations) == 10
    await orders.approve_processing(api_client, order, admin)
    selected = next(row for row in allocations if row.quantity >= 6)
    await post_ok(
        api_client,
        f"/api/v1/admin/orders/{order}/picks",
        admin,
        pick(lines[0], selected.location_id, selected.location_id, quantity=6),
    )
    assert await stock_snapshot(product) == (20, 10, 0, 6)
    edit = await api_client.put(
        f"/api/v1/admin/orders/{order}/items",
        headers=admin,
        json={"items": [{"item_id": lines[0], "fulfilled_quantity": 8}]},
    )
    assert edit.status_code == 200, edit.text
    assert await order_money(order) == money
    for status in ("dispatched", "delivered"):
        response = await api_client.patch(
            f"/api/v1/admin/orders/{order}/status", headers=admin, json={"status": status}
        )
        assert response.status_code == 200, response.text
        assert await stock_snapshot(product) == (12, 0, 0, 0)
        assert await order_money(order) == money

    claim = await api_client.post(
        f"/api/v1/orders/{number}/claims",
        headers={**buyer, "Idempotency-Key": "t060-claim"},
        json={"reason": "damaged", "items": [{"order_item_id": lines[0], "quantity": 2}]},
    )
    assert claim.status_code == 201, claim.text
    for status in ("under_review", "approved"):
        approved = await api_client.patch(
            f"/api/v1/admin/claims/{claim.json()['id']}", headers=admin, json={"status": status}
        )
        assert approved.status_code == 200, approved.text
    async with engine.connect() as db:
        claim_line = await db.scalar(
            text("SELECT id FROM order_claim_items WHERE claim_id=:id"), {"id": claim.json()["id"]}
        )
    context = {
        "order": order,
        "claim": claim.json()["id"],
        "claim_line": claim_line,
        "where": first,
    }
    context["authorization"] = await returns.authorize_http(
        api_client,
        context,
        admin,
        **returns.authorize_body(
            context, lines=[{"claim_item_id": str(context["claim_line"]), "quantity": 2}]
        ),
    )
    assert await stock_snapshot(product) == (12, 0, 0, 0)
    receipt = returns.receive_body(
        context,
        lines=[
            {
                "return_line_id": context["authorization"]["lines"][0]["id"],
                "location_id": str(first),
                "quantity": 2,
                "expected_balance_version": await balance_version(product, first),
            }
        ],
    )
    context["receipt"] = await returns.receive_http(api_client, context, admin, **receipt)
    assert await stock_snapshot(product) == (14, 0, 2, 0)
    replay = await returns.receive_http(api_client, context, admin, **receipt)
    assert replay["replayed"] is True and await stock_snapshot(product) == (14, 0, 2, 0)
    inspect = returns.inspection_body(
        context,
        restock_quantity=1,
        write_off_quantity=1,
        expected_balance_version=await balance_version(product, first),
    )
    await returns.return_action(api_client, context, staff_headers["super"], "inspections", inspect)
    assert await stock_snapshot(product) == (13, 0, 0, 0)
    assert await order_money(order) == money

    proposal = await adjustments.http_proposal(
        api_client,
        (product, first, second),
        admin,
        lines=[
            {
                "product_id": str(product),
                "location_id": str(first),
                "delta_on_hand": 3,
                "delta_non_sellable": 0,
                "expected_balance_version": await balance_version(product, first),
            }
        ],
    )
    assert await stock_snapshot(product) == (13, 0, 0, 0)
    decision_body = adjustments.decision()
    decision = await api_client.post(
        f"{adjustments.ADJUSTMENTS}/{proposal['id']}/decision",
        headers=approvers[0][1],
        json=decision_body,
    )
    assert decision.status_code == 200, decision.text
    assert await stock_snapshot(product) == (16, 0, 0, 0)
    replay = await api_client.post(
        f"{adjustments.ADJUSTMENTS}/{proposal['id']}/decision",
        headers=approvers[0][1],
        json=decision_body,
    )
    assert replay.status_code == 200 and replay.json()["replayed"] is True
    assert await stock_snapshot(product) == (16, 0, 0, 0)
    assert await order_money(order) == money


async def test_two_buyers_contextual_price_isolation_and_submission_replay(
    api_client, catalog_book
):
    product = catalog_book["product"]
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
        await db.execute(
            text(
                "UPDATE products SET price=100,minimum_order=10,offer_price=NULL,"
                "offer_starts_at=NULL,offer_ends_at=NULL WHERE id=:id"
            ),
            {"id": product},
        )
        await db.execute(
            text(
                "UPDATE customer_price_rules SET active=false,version=version+1 "
                "WHERE id IN (:first,:second)"
            ),
            {"first": catalog_book["buyer_rule"], "second": catalog_book["other_rule"]},
        )
        await db.execute(text("UPDATE pricing_revision SET version=version+1 WHERE id=1"))
        comparison = await db.scalar(
            text(
                "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,"
                "order_increment,minimum_order,active) VALUES "
                "('T060-COMPARISON','Comparison','GENERAL HOUSEHOLDS','','case',90,10,0,1,10,true) RETURNING id"
            )
        )
    buyer_x = catalog_book["auth"]["integration-buyer"]
    buyer_y = catalog_book["auth"]["context-other-buyer"]
    body = {"items": [{"product_id": product, "quantity": 10}]}
    for auth, expected in ((buyer_x, Decimal("80")), (buyer_y, Decimal("100"))):
        quote = await api_client.post(
            "/api/v1/buyer/pricing/quote",
            headers=auth,
            json={"items": [{"product_id": str(product), "quantity": 10}]},
        )
        assert quote.status_code == 200, quote.text
        assert Decimal(quote.json()["items"][0]["effective_price"]) == expected
        listing = await api_client.get("/api/v1/catalog/v2", headers=auth, params={"sort": "price"})
        assert listing.status_code == 200, listing.text
        item = next(row for row in listing.json()["products"] if str(row["id"]) == str(product))
        assert Decimal(str(item["price"])) == expected
        ordered = [str(row["id"]) for row in listing.json()["products"]]
        if auth is buyer_x:
            assert ordered.index(str(product)) < ordered.index(str(comparison))
        else:
            assert ordered.index(str(comparison)) < ordered.index(str(product))
    headers = {**buyer_x, "Idempotency-Key": "t060-contextual-replay"}
    first = await api_client.post("/api/v1/orders", headers=headers, json=body)
    assert first.status_code == 200, first.text
    replay = await api_client.post("/api/v1/orders", headers=headers, json=body)
    assert replay.status_code == 200 and replay.json() == first.json(), replay.text
    other = await api_client.get(f"/api/v1/orders/{first.json()['order_number']}", headers=buyer_y)
    assert other.status_code == 404
    second = await api_client.post("/api/v1/orders", headers=buyer_y, json=body)
    assert second.status_code == 200, second.text
    async with engine.connect() as db:
        assert await db.scalar(text("SELECT count(*) FROM orders")) == 2
        rows = (
            await db.execute(
                text(
                    "SELECT o.total_amount,i.unit_price,i.price_source "
                    "FROM orders o JOIN order_items i ON i.order_id=o.id ORDER BY o.id"
                )
            )
        ).all()
        assert rows == [
            (Decimal("800"), Decimal("80"), "category_rule"),
            (Decimal("1000"), Decimal("100"), "base"),
        ]


async def test_private_order_activity_never_enters_buyer_projection(
    api_client, ready_checkout, staff_headers
):
    await assign_role(["orders.read", "orders.manage"])
    order, number, _ = await orders.submitted_order(api_client, ready_checkout, quantity=2)
    command = {"body": "Confidential operational note", "operation_id": str(uuid4())}
    note = await api_client.post(
        f"/api/v1/admin/orders/{order}/notes", headers=staff_headers["admin"], json=command
    )
    assert note.status_code == 200, note.text
    activity = await api_client.get(
        f"/api/v1/admin/orders/{order}/activity", headers=staff_headers["admin"]
    )
    assert activity.status_code == 200 and command["body"] in activity.text
    async with engine.connect() as db:
        actual = (
            await db.execute(
                text("SELECT actor_id,actor_name_snapshot FROM order_operational_notes")
            )
        ).one()
        admin = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        assert actual.actor_id == admin and actual.actor_name_snapshot
    buyer_response = await api_client.get(f"/api/v1/orders/{number}", headers=ready_checkout[1])
    assert buyer_response.status_code == 200, buyer_response.text
    assert command["body"] not in buyer_response.text
    assert "actor_name_snapshot" not in buyer_response.text


async def test_linked_task_reopen_does_not_change_order_and_revocation_redacts(
    api_client, task_actors
):
    actors = task_actors
    await task_context.grant(actors["admin_role"], "orders.read")
    async with engine.begin() as db:
        targets = await task_context.task_and_targets(db)
        original = (
            await db.execute(
                text("SELECT to_jsonb(o) FROM orders o WHERE id=:id"), {"id": targets["order"]}
            )
        ).scalar_one()
    task = await task_context.create(api_client, actors, actors["admin_id"])
    linked = await api_client.put(
        f"{task_states.TASKS}/{task}/context",
        headers=actors["admin"],
        json=task_context.context_body(order_id=str(targets["order"])),
    )
    assert linked.status_code == 200, linked.text
    for target, version, reason in (("completed", 2, None), ("pending", 3, "Reopen review")):
        changes = {"reason": reason} if reason else {}
        transition = task_states.transition(target, version, **changes)
        response = await api_client.post(
            f"{task_states.TASKS}/{task}/transitions",
            headers=actors["admin"],
            json=transition,
        )
        assert response.status_code == 200, response.text
        replay = await api_client.post(
            f"{task_states.TASKS}/{task}/transitions", headers=actors["admin"], json=transition
        )
        assert replay.status_code == 200 and replay.json()["replayed"] is True
    async with engine.begin() as db:
        assert (
            await db.execute(
                text("SELECT to_jsonb(o) FROM orders o WHERE id=:id"), {"id": targets["order"]}
            )
        ).scalar_one() == original
        await db.execute(
            text(
                "DELETE FROM access_role_permissions WHERE access_role_id=:role "
                "AND permission_code='orders.read'"
            ),
            {"role": actors["admin_role"]},
        )
    hidden = await api_client.get(f"{task_states.TASKS}/{task}", headers=actors["admin"])
    assert hidden.status_code == 200 and hidden.json()["context"]["order"] == {"restricted": True}
    assert "TASK-CONTEXT" not in hidden.text


async def test_import_preview_boundary_and_concurrent_commit_are_idempotent(
    api_client, buyer_headers, staff_headers
):
    await assign_role(["inventory.read", "catalog.read", "catalog.write", "catalog.prices.write"])
    headers = staff_headers["admin"]
    options = json.dumps({"mode": "upsert", "mapping": {"SKU": "sku", "Name": "name"}})

    async def preview(data):
        return await api_client.post(
            "/api/v1/admin/catalog-imports/preview",
            headers=headers,
            files={"file": ("preview.csv", data, "text/csv")},
            data={"options": options},
        )

    boundary = await preview(b"SKU,Name\n" + b"INT-TEA,Example\n" * 5000)
    assert boundary.status_code == 200, boundary.text
    assert boundary.json()["row_count"] == 5000
    too_many = await preview(b"SKU,Name\n" + b"INT-TEA,Example\n" * 5001)
    assert too_many.status_code in (400, 413, 422), too_many.text

    review = await preview(b"SKU,Name\nINT-TEA,T060 reviewed name\n")
    assert review.status_code == 200, review.text
    plan = review.json()
    command = {"operation_id": str(uuid4()), "plan_hash": plan["plan_hash"]}
    url = f"/api/v1/admin/catalog-change-plans/{plan['id']}/commit"
    first, second = await asyncio.gather(
        api_client.post(url, headers=headers, json=command),
        api_client.post(url, headers=headers, json=command),
    )
    assert first.status_code == second.status_code == 200, (first.text, second.text)
    assert sorted([first.json()["replayed"], second.json()["replayed"]]) == [False, True]
    assert first.json()["items"] == second.json()["items"]
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT name FROM products WHERE sku='INT-TEA'"))
            == "T060 reviewed name"
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE "
                    "event_type='catalog_reviewed_plan_applied'"
                )
            )
            == 1
        )


async def test_internal_feature_route_inventory_complete():
    from app.main import app
    from app.platform.auth.permissions import PERMISSIONS
    from app.platform.auth.route_policy import ROUTE_INVENTORY
    from fastapi.routing import APIRoute, iter_route_contexts

    modules = (
        "app.modules.inventory.",
        "app.modules.orders.return_router",
        "app.modules.orders.activity_router",
        "app.modules.orders.picking_router",
        "app.modules.administration.customer_category_router",
        "app.modules.administration.pricing_router",
        "app.modules.catalog.import_router",
        "app.modules.catalog.quote_router",
        "app.modules.tasks.router",
    )
    found = set()
    openapi = app.openapi()["paths"]
    for context in iter_route_contexts(app.routes):
        route = context.route
        if not isinstance(route, APIRoute) or not route.endpoint.__module__.startswith(modules):
            continue
        endpoint = f"{route.endpoint.__module__}.{route.endpoint.__name__}"
        for method in context.methods or ():
            key = f"{method} {context.path}"
            entry = ROUTE_INVENTORY[key]
            assert entry["endpoint"] == endpoint
            assert set(entry["permissions"]) <= PERMISSIONS.keys()
            assert method.lower() in openapi[context.path]
            if method not in {"GET", "HEAD", "OPTIONS"} and entry["kind"] != "buyer":
                assert entry.get("support_forbidden") is True
            found.add(key)
    assert {
        "POST /api/v1/admin/returns/{return_id}/inspections",
        "POST /api/v1/admin/orders/{order_id}/picks",
        "POST /api/v1/admin/catalog-change-plans/{plan_id}/commit",
        "PUT /api/v1/admin/tasks/{task_id}/context",
        "POST /api/v1/buyer/pricing/quote",
    } <= found
    assert ROUTE_INVENTORY["POST /api/v1/admin/returns/{return_id}/inspections"]["permissions"] == [
        "orders.manage",
        "inventory.approve",
    ]


async def test_internal_sql_python_permission_parity():
    from app.platform.auth.permissions import PERSONA_CEILINGS, evaluate_permissions

    grants = sorted(PERSONA_CEILINGS["admin"])
    await assign_role(grants)
    async with engine.begin() as db:
        user = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        for denied in [None, *grants]:
            if denied:
                await db.execute(
                    text(
                        "INSERT INTO user_permission_overrides(user_id,permission_code,effect,reason,changed_by) "
                        "VALUES (:id,:permission,'deny','Synthetic parity check',:id)"
                    ),
                    {"id": user, "permission": denied},
                )
            expected = evaluate_permissions(
                persona="admin",
                role_persona="admin",
                grants=grants,
                overrides=[{"permission": denied, "effect": "deny"}] if denied else [],
            )
            actual = await db.scalar(text("SELECT access_effective_permissions(:id)"), {"id": user})
            assert (actual is not None) == expected.valid, denied
            if expected.valid:
                assert frozenset(actual) == expected.permissions, denied
            if denied:
                await db.execute(
                    text(
                        "DELETE FROM user_permission_overrides WHERE user_id=:id AND permission_code=:permission"
                    ),
                    {"id": user, "permission": denied},
                )


async def test_all_inventory_products_balances_movements_and_allocations_reconcile(
    api_client, ready_checkout, staff_headers
):
    await assign_role(
        [
            "inventory.read",
            "inventory.adjust",
            "catalog.read",
            "catalog.write",
            "catalog.prices.write",
        ]
    )
    created = await api_client.post(
        "/api/v1/admin/products",
        headers=staff_headers["admin"],
        json={
            "sku": "T062-OPENING",
            "name": "Independent opening product",
            "category": "GENERAL HOUSEHOLDS",
            "price": "100.00",
            "stock": 7,
            "active": True,
        },
    )
    assert created.status_code == 201, created.text
    async with engine.connect() as db:
        products = (
            (
                await db.execute(
                    text("SELECT id FROM products WHERE inventory_initialized ORDER BY id")
                )
            )
            .scalars()
            .all()
        )
        assert len(products) == 2
        assert (
            await db.scalar(text("SELECT count(*) FROM products WHERE NOT inventory_initialized"))
            == 0
        )
    assert await stock_snapshot(ready_checkout[0]) == (10, 0, 0, 0)
    assert await stock_snapshot(created.json()["product"]["id"]) == (7, 0, 0, 0)


async def test_previous_authorization_registry_cannot_silently_widen_new_grants():
    import importlib.util
    from pathlib import Path

    role = await assign_role(["inventory.read", "inventory.approve"])
    path = Path(__file__).parents[2] / "app/migrations/versions/060_sales_reporting_targets.py"
    spec = importlib.util.spec_from_file_location("t062_previous_registry", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    statements = []

    class Capture:
        @staticmethod
        def execute(statement):
            statements.append(statement)

    migration.op = Capture()
    migration.upgrade()
    previous = next(
        statement
        for statement in statements
        if str(statement).startswith("CREATE OR REPLACE FUNCTION access_effective_permissions")
    )
    async with engine.connect() as db:
        transaction = await db.begin()
        try:
            user = await db.scalar(
                text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
            )
            current = await db.scalar(
                text("SELECT access_effective_permissions(:id)"), {"id": user}
            )
            assert set(current) == {"inventory.read", "inventory.approve"}
            await db.execute(previous)
            assert (
                await db.scalar(text("SELECT access_effective_permissions(:id)"), {"id": user})
                is None
            )
            assert (
                await db.scalar(
                    text("SELECT count(*) FROM access_role_permissions WHERE access_role_id=:id"),
                    {"id": role},
                )
                == 2
            )
        finally:
            await transaction.rollback()

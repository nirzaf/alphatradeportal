"""T002: migrated PostgreSQL preservation, immutable notes and buyer privacy."""

import importlib.util
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.buyers.models import BuyerNotificationPreference
from app.modules.orders.activity_models import OrderOperationalNote
from app.modules.orders.models import Order
from app.platform.database.database import async_session, engine
from sqlalchemy import func, select, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from .test_access_control import install_real_verifier

pytestmark = pytest.mark.integration


def activity_migration():
    path = Path(__file__).parents[2] / "app/migrations/versions/062_order_activity.py"
    spec = importlib.util.spec_from_file_location("order_activity_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def seed_order(db):
    return await db.scalar(
        text("""
        INSERT INTO orders(order_number,buyer_id,total_amount,item_count,status,currency,notes)
        SELECT 'ACTIVITY-' || substr(md5(random()::text),1,12),id,0,0,'submitted','LKR','Buyer-visible purchase note'
        FROM portal_users WHERE auth_user_id='integration-buyer' RETURNING id
    """)
    )


async def insert_note(db, order_id, **changes):
    values = {
        "order": order_id,
        "body": "Private packing note",
        "operation": uuid4(),
        "hash": "a" * 64,
    }
    values.update(changes)
    return await db.scalar(
        text("""
        INSERT INTO order_operational_notes(order_id,body,operation_id,request_hash,
          actor_id,actor_name_snapshot,operator_id,operator_name_snapshot)
        VALUES (:order,:body,:operation,:hash,987654,'Captured Operator',456789,'Support Operator')
        RETURNING id
    """),
        values,
    )


async def test_order_activity_upgrade_preserves_existing_history():
    # Reconstruct the preceding schema inside a rolled-back isolated transaction;
    # do not rewrite deployed migrations or backfill historical identity facts.
    async with engine.connect() as db:
        transaction = await db.begin()
        try:
            order = await seed_order(db)
            await db.execute(
                text("""
                INSERT INTO order_status_history(order_id,from_status,to_status,actor_id,actor_role,reason,request_id)
                VALUES (:order,NULL,'submitted',1001,'buyer','Original submission','request-one'),
                       (:order,'submitted','approved',1002,'admin','Original approval','request-two')
            """),
                {"order": order},
            )
            columns = (
                "id,order_id,from_status,to_status,actor_id,actor_role,reason,request_id,created_at"
            )
            before = (
                await db.execute(text(f"SELECT {columns} FROM order_status_history ORDER BY id"))
            ).all()
            await db.execute(text("DROP TABLE order_operational_notes"))
            await db.execute(text("DROP FUNCTION reject_order_note_mutation()"))
            await db.execute(text("DROP INDEX ix_order_history_order_time_id"))
            await db.execute(
                text(
                    "ALTER TABLE order_status_history DROP COLUMN actor_name_snapshot, DROP COLUMN operator_id, DROP COLUMN operator_name_snapshot"
                )
            )

            def upgrade(connection):
                with Operations.context(MigrationContext.configure(connection)):
                    activity_migration().upgrade()

            await db.run_sync(upgrade)
            after = (
                await db.execute(text(f"SELECT {columns} FROM order_status_history ORDER BY id"))
            ).all()
            assert before == after
            assert (
                await db.execute(
                    text(
                        "SELECT actor_name_snapshot,operator_id,operator_name_snapshot FROM order_status_history ORDER BY id"
                    )
                )
            ).all() == [(None, None, None), (None, None, None)]
            assert (
                await db.scalar(text("SELECT notes FROM orders WHERE id=:id"), {"id": order})
                == "Buyer-visible purchase note"
            )
        finally:
            await transaction.rollback()


async def test_note_operation_and_order_constraints():
    async with engine.begin() as db:
        order = await seed_order(db)
        operation = uuid4()
        await insert_note(db, order, operation=operation)
        for changes in [
            {"operation": operation},
            {"order": 9223372036854775807},
            {"hash": "not-a-request-hash"},
            {"body": ""},
            {"body": " \t\r\n "},
            {"body": "x" * 2001},
        ]:
            with pytest.raises(IntegrityError):
                async with db.begin_nested():
                    await insert_note(db, order, **changes)
        assert await db.scalar(text("SELECT count(*) FROM order_operational_notes")) == 1
        await insert_note(db, order, body="x" * 2000)


@pytest.mark.parametrize("body", ["", " \t\r\n", "x" * 2001, "bad\x00body"])
async def test_invalid_note_body_is_rejected_before_insert(body):
    async with async_session() as db:
        with pytest.raises(ValueError, match="INPUT_INVALID"):
            db.add(
                OrderOperationalNote(
                    order_id=1, body=body, operation_id=uuid4(), request_hash="a" * 64
                )
            )
        assert not db.new
        assert await db.scalar(text("SELECT count(*) FROM order_operational_notes")) == 0


async def test_notes_reject_updates_and_deletes_and_keep_authorship():
    async with engine.begin() as db:
        order = await seed_order(db)
        note = await insert_note(db, order)
        for statement in [
            "UPDATE order_operational_notes SET body='Changed' WHERE id=:id",
            "DELETE FROM order_operational_notes WHERE id=:id",
        ]:
            with pytest.raises(DBAPIError, match="ORDER_NOTE_APPEND_ONLY"):
                async with db.begin_nested():
                    await db.execute(text(statement), {"id": note})
        # No user FK/cascade: IDs and captured names may outlive current profiles.
        assert (
            await db.execute(
                text(
                    "SELECT actor_id,actor_name_snapshot,operator_id,operator_name_snapshot FROM order_operational_notes WHERE id=:id"
                ),
                {"id": note},
            )
        ).one() == (987654, "Captured Operator", 456789, "Support Operator")
        with pytest.raises(IntegrityError):
            async with db.begin_nested():
                await db.execute(text("DELETE FROM orders WHERE id=:id"), {"id": order})


async def test_notes_are_not_in_shared_order_projection(api_client):
    async with engine.begin() as db:
        order = await seed_order(db)
        order_number = await db.scalar(
            text("SELECT order_number FROM orders WHERE id=:id"), {"id": order}
        )
        await insert_note(db, order)
        await db.execute(
            text("""
            INSERT INTO order_status_history(order_id,to_status,actor_role,actor_name_snapshot,
              operator_id,operator_name_snapshot)
            VALUES (:id,'submitted','buyer','Private Actor',456789,'Private Operator')
        """),
            {"id": order},
        )
    response = await api_client.get(
        f"/api/v1/orders/{order_number}", headers={"Authorization": "Bearer buyer-token"}
    )
    assert response.status_code == 200
    data = response.json()
    assert data["notes"] == "Buyer-visible purchase note"
    serialized = response.text
    for private in [
        "Private packing note",
        "Private Actor",
        "Private Operator",
        "operational_notes",
        "operator_id",
        "actor_name_snapshot",
    ]:
        assert private not in serialized
    assert data["history"][0]["to_status"] == "submitted"


async def test_activity_application_rollback_and_reupgrade_preserve_facts():
    async with engine.begin() as db:
        order = await seed_order(db)
        note = await insert_note(db, order)
        await db.execute(
            text(
                "INSERT INTO portal_users(id,business_name,contact_name,role,status) VALUES (987654,'Synthetic temporary','Former operator','buyer','active')"
            )
        )
        await db.execute(text("DELETE FROM portal_users WHERE id=987654"))

        def rollback_and_upgrade(connection):
            with Operations.context(MigrationContext.configure(connection)):
                module = activity_migration()
                module.downgrade()
                module.upgrade()

        await db.run_sync(rollback_and_upgrade)
        assert (
            await db.execute(
                text(
                    "SELECT actor_id,actor_name_snapshot,body FROM order_operational_notes WHERE id=:id"
                ),
                {"id": note},
            )
        ).one() == (987654, "Captured Operator", "Private packing note")
        with pytest.raises(DBAPIError, match="ORDER_NOTE_APPEND_ONLY"):
            async with db.begin_nested():
                await db.execute(
                    text("DELETE FROM order_operational_notes WHERE id=:id"), {"id": note}
                )


async def test_activity_captures_support_operator_without_identity_secrets(api_client):
    from app.modules.orders.lifecycle import transition_order_lifecycle

    async with async_session() as db:
        order = await seed_order(db)
        actor = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        operator = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-super'")
        )
        db.info["support_identity"] = {
            "actor_id": operator,
            "target_id": actor,
            "support_session_id": "synthetic-private-grant",
        }
        await transition_order_lifecycle(
            db,
            order_id=order,
            to_status="rejected",
            actor_id=actor,
            actor_role="admin",
            reason="Synthetic rejection for activity",
            runtime_values={"enable_inventory": False},
        )
        await db.commit()
    response = await api_client.get(
        f"/api/v1/admin/orders/{order}/activity", headers={"Authorization": "Bearer admin-token"}
    )
    assert response.status_code == 200, response.text
    assert "no-store" in response.headers["cache-control"]
    row = response.json()["rows"][0]
    assert row["actor"]["id"] == str(actor)
    assert row["operator"]["id"] == str(operator)
    assert row["actor"]["name_provenance"] == row["operator"]["name_provenance"] == "captured"
    for private in [
        "email",
        "auth_user_id",
        "phone",
        "session_id",
        "synthetic-private-grant",
        "integration-admin",
    ]:
        assert private not in response.text


async def test_order_status_update_preferences_suppress_only_optional_alerts():
    from app.modules.notifications.email_outbox import EmailOutbox
    from app.modules.notifications.models import Notification
    from app.modules.notifications.sms_outbox import SmsOutbox
    from app.modules.orders.lifecycle import transition_order_lifecycle

    async with async_session() as db, db.begin():
        order_id = await seed_order(db)
        order = await db.get(Order, order_id)
        assert order is not None
        await db.merge(
            BuyerNotificationPreference(
                buyer_id=order.buyer_id,
                promotional_in_app=True,
                promotional_email=True,
                promotional_sms=True,
                stock_alert_in_app=True,
                stock_alert_email=False,
                stock_alert_sms=False,
                order_update_in_app=False,
                order_update_email=False,
                order_update_sms=False,
            )
        )
        actor_id = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        await transition_order_lifecycle(
            db,
            order_id=order_id,
            to_status="rejected",
            actor_id=actor_id,
            actor_role="admin",
            reason="Synthetic status preference check",
            runtime_values={"enable_inventory": False},
        )
        assert (
            await db.scalar(
                select(func.count())
                .select_from(Notification)
                .where(
                    Notification.entity_type == "order",
                    Notification.entity_id == order.order_number,
                    Notification.type == "order_status",
                )
            )
            == 0
        )
        assert (
            await db.scalar(
                select(func.count())
                .select_from(EmailOutbox)
                .where(
                    EmailOutbox.entity_type == "order",
                    EmailOutbox.entity_id == order.order_number,
                    EmailOutbox.template == "order-status-update",
                )
            )
            == 0
        )
        assert (
            await db.scalar(
                select(func.count())
                .select_from(SmsOutbox)
                .where(
                    SmsOutbox.entity_type == "order",
                    SmsOutbox.entity_id == order.order_number,
                    SmsOutbox.purpose == "order-status",
                )
            )
            == 0
        )


async def test_legacy_actor_name_is_labeled_current_not_historical(api_client):
    async with engine.begin() as db:
        order = await seed_order(db)
        await db.execute(
            text(
                "INSERT INTO order_status_history(order_id,to_status,actor_id) SELECT :order,'submitted',id FROM portal_users WHERE auth_user_id='integration-admin'"
            ),
            {"order": order},
        )
        await db.execute(
            text(
                "UPDATE portal_users SET contact_name='Renamed current operator' WHERE auth_user_id='integration-admin'"
            )
        )
        await db.execute(
            text(
                "INSERT INTO order_status_history(order_id,to_status,actor_id) VALUES (:order,'approved',987654321)"
            ),
            {"order": order},
        )
    response = await api_client.get(
        f"/api/v1/admin/orders/{order}/activity", headers={"Authorization": "Bearer admin-token"}
    )
    assert response.status_code == 200, response.text
    actors = [row["actor"] for row in response.json()["rows"]]
    assert any(
        p["display_name"] == "Renamed current operator"
        and p["name_provenance"] == "current_profile"
        for p in actors
    )
    assert any(p["display_name"] is None and p["name_provenance"] == "unknown" for p in actors)
    assert all(row["operator"] is None for row in response.json()["rows"])


async def test_activity_union_paginates_without_duplicates(api_client):
    async with engine.begin() as db:
        order = await seed_order(db)
        for i in range(16):
            await db.execute(
                text(
                    "INSERT INTO order_status_history(order_id,to_status,created_at) VALUES (:order,'submitted','2026-10-29T00:00:00Z')"
                ),
                {"order": order},
            )
            if i < 15:
                await db.execute(
                    text(
                        "INSERT INTO order_operational_notes(order_id,body,operation_id,request_hash,created_at) VALUES (:order,'Private note',:op,:hash,'2026-10-29T00:00:00Z')"
                    ),
                    {"order": order, "op": uuid4(), "hash": "a" * 64},
                )
    auth = {"Authorization": "Bearer admin-token"}
    first = await api_client.get(f"/api/v1/admin/orders/{order}/activity", headers=auth)
    second = await api_client.get(f"/api/v1/admin/orders/{order}/activity?page=2", headers=auth)
    assert first.status_code == second.status_code == 200
    assert first.json()["total_count"] == second.json()["total_count"] == 31
    rows = first.json()["rows"] + second.json()["rows"]
    assert len(first.json()["rows"]) == 25 and len(second.json()["rows"]) == 6
    assert len({(r["source_kind"], r["source_id"]) for r in rows}) == 31
    expected = sorted(rows, key=lambda r: (r["source_kind"], -int(r["source_id"])))
    assert rows == expected
    repeat = await api_client.get(f"/api/v1/admin/orders/{order}/activity", headers=auth)
    assert repeat.json() == first.json()


async def test_activity_queries_do_not_grow_per_actor(api_client):
    from sqlalchemy import event

    async with engine.begin() as db:
        order = await seed_order(db)
        await db.execute(
            text(
                "INSERT INTO order_status_history(order_id,to_status,actor_id) SELECT :order,'submitted',id FROM portal_users WHERE auth_user_id='integration-admin'"
            ),
            {"order": order},
        )

    async def query_count():
        statements = []

        def count(_conn, _cursor, statement, _params, _context, _many):
            if statement.lstrip().upper().startswith("SELECT"):
                statements.append(statement)

        event.listen(engine.sync_engine, "before_cursor_execute", count)
        try:
            response = await api_client.get(
                f"/api/v1/admin/orders/{order}/activity",
                headers={"Authorization": "Bearer admin-token"},
            )
            assert response.status_code == 200, response.text
            return len(statements), response.json()
        finally:
            event.remove(engine.sync_engine, "before_cursor_execute", count)

    small, _ = await query_count()
    async with engine.begin() as db:
        for index in range(24):
            actor = await db.scalar(
                text(
                    "INSERT INTO portal_users(business_name,contact_name,role,status) VALUES ('Synthetic actor',:name,'buyer','active') RETURNING id"
                ),
                {"name": f"Distinct operator {index}"},
            )
            await db.execute(
                text(
                    "INSERT INTO order_status_history(order_id,to_status,actor_id) VALUES (:order,'submitted',:actor)"
                ),
                {"order": order, "actor": actor},
            )
    large, data = await query_count()
    assert len(data["rows"]) == 25
    assert large <= small + 1


async def test_activity_access_and_invalid_requests(api_client):
    from .test_access_control import assign_role

    async with engine.begin() as db:
        order = await seed_order(db)
        await insert_note(db, order)
    url = f"/api/v1/admin/orders/{order}/activity"
    buyer = await api_client.get(url, headers={"Authorization": "Bearer buyer-token"})
    assert buyer.status_code == 403
    assert "Private packing note" not in buyer.text
    admin = {"Authorization": "Bearer admin-token"}
    missing = await api_client.get(
        "/api/v1/admin/orders/9223372036854775807/activity", headers=admin
    )
    assert missing.status_code == 404
    for path in ["0", "-1", "01", "1.0", "9223372036854775808"]:
        response = await api_client.get(f"/api/v1/admin/orders/{path}/activity", headers=admin)
        assert response.status_code == 422
    for query in ["limit=0", "limit=101", "page=0"]:
        response = await api_client.get(url + "?" + query, headers=admin)
        assert response.status_code == 422
    await assign_role(["reports.read"])
    denied = await api_client.get(url, headers=admin)
    assert denied.status_code == 403
    assert "Private packing note" not in denied.text


async def test_order_submission_captures_future_actor_name(
    api_client, initialized_inventory_ledger, monkeypatch
):
    token = install_real_verifier(monkeypatch)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified,phone_number,phone_number_verified) VALUES ('integration-buyer','Buyer','buyer@example.com',true,'+94770000001',true)"
            )
        )
        await db.execute(
            text(
                "UPDATE portal_users SET phone='+94770000001',street_address='Test Road',city='Fort',district='Colombo',province='Western' WHERE auth_user_id='integration-buyer'"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES ('activity-buyer-session','integration-buyer','synthetic-activity-session',NOW()+INTERVAL '1 day',NOW())"
            )
        )
    async with engine.connect() as db:
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
    response = await api_client.post(
        "/api/v1/orders",
        headers={"Authorization": "Bearer " + token("integration-buyer", "activity-buyer-session")},
        json={"items": [{"product_id": product, "quantity": 1}]},
    )
    assert response.status_code == 200, response.text
    number = response.json()["order_number"]
    async with engine.connect() as db:
        row = (
            await db.execute(
                text(
                    "SELECT h.actor_id,h.actor_name_snapshot,h.operator_id,h.operator_name_snapshot FROM order_status_history h JOIN orders o ON o.id=h.order_id WHERE o.order_number=:number"
                ),
                {"number": number},
            )
        ).one()
        buyer = (
            await db.execute(
                text(
                    "SELECT id,contact_name FROM portal_users WHERE auth_user_id='integration-buyer'"
                )
            )
        ).one()
    assert row == (buyer.id, buyer.contact_name, None, None)
    shared = await api_client.get(
        f"/api/v1/orders/{number}",
        headers={"Authorization": "Bearer " + token("integration-buyer", "activity-buyer-session")},
    )
    assert shared.status_code == 200
    assert "actor_name_snapshot" not in shared.text


async def note_counts():
    async with engine.connect() as db:
        return (
            await db.scalar(text("SELECT count(*) FROM order_operational_notes")),
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='order_operational_note_added'"
                )
            ),
        )


async def test_note_lost_response_retry_inserts_once(api_client):
    from app.main import app
    from httpx import ASGITransport, AsyncBaseTransport, AsyncClient, ReadError

    class LoseFirstResponse(AsyncBaseTransport):
        def __init__(self):
            self.transport = ASGITransport(app=app, raise_app_exceptions=False)
            self.drop = True

        async def handle_async_request(self, request):
            response = await self.transport.handle_async_request(request)
            if self.drop:
                self.drop = False
                assert response.status_code == 200
                await response.aclose()
                raise ReadError("Synthetic response lost after the server committed")
            return response

    async with engine.begin() as db:
        order = await seed_order(db)
        await db.execute(text("UPDATE orders SET status='delivered' WHERE id=:id"), {"id": order})
    command = {"body": "  Private terminal-order note  ", "operation_id": str(uuid4())}
    async with AsyncClient(
        transport=LoseFirstResponse(),
        base_url="http://integration.test",
        headers={"Authorization": "Bearer admin-token"},
    ) as client:
        with pytest.raises(ReadError):
            await client.post(f"/api/v1/admin/orders/{order}/notes", json=command)
        assert await note_counts() == (1, 1)
        response = await client.post(f"/api/v1/admin/orders/{order}/notes", json=command)
    assert response.status_code == 200, response.text
    assert response.json()["replayed"] is True
    assert response.json()["operation_id"] == command["operation_id"]
    assert response.json()["status"] == "recorded"
    assert "Private terminal-order note" not in response.text
    assert "no-store" in response.headers["cache-control"]
    assert await note_counts() == (1, 1)
    async with engine.connect() as db:
        note = (await db.execute(text("SELECT id,body FROM order_operational_notes"))).one()
        assert response.json()["id"] == str(note.id)
        assert note.body == command["body"].strip()
        assert (
            await db.scalar(text("SELECT status FROM orders WHERE id=:id"), {"id": order})
            == "delivered"
        )
        audit = (
            await db.execute(
                text(
                    "SELECT new_values FROM audit_events WHERE event_type='order_operational_note_added'"
                )
            )
        ).scalar_one()
        assert audit == {"note_id": note.id, "order_id": order, "body_length": len(note.body)}


async def test_note_uuid_other_actor_or_changed_body_conflicts(api_client):
    async with engine.begin() as db:
        order = await seed_order(db)
    command = {"body": "Private original note", "operation_id": str(uuid4())}
    url = f"/api/v1/admin/orders/{order}/notes"
    auth = {"Authorization": "Bearer admin-token"}
    first = await api_client.post(url, headers=auth, json=command)
    assert first.status_code == 200, first.text
    for body, token in [
        (dict(command, body="Changed note"), "admin-token"),
        (command, "super-token"),
    ]:
        conflict = await api_client.post(
            url, headers={"Authorization": "Bearer " + token}, json=body
        )
        assert conflict.status_code == 409, conflict.text
        assert conflict.json()["code"] == "OPERATION_CONFLICT"
        assert "Private original note" not in conflict.text
    assert await note_counts() == (1, 1)


async def test_note_audit_failure_rolls_back_note(api_client):
    from sqlalchemy import event

    async with engine.begin() as db:
        order = await seed_order(db)
    command = {"body": "Private note during failed audit", "operation_id": str(uuid4())}

    def fail_audit(_conn, _cursor, statement, params, _context, _many):
        if (
            statement.startswith("INSERT INTO audit_events")
            and "order_operational_note_added" in params
        ):
            raise RuntimeError("Synthetic audit failure")

    event.listen(engine.sync_engine, "before_cursor_execute", fail_audit)
    try:
        response = await api_client.post(
            f"/api/v1/admin/orders/{order}/notes",
            headers={"Authorization": "Bearer admin-token"},
            json=command,
        )
        assert response.status_code == 500
        assert "Private note during failed audit" not in response.text
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", fail_audit)
    assert await note_counts() == (0, 0)
    retry = await api_client.post(
        f"/api/v1/admin/orders/{order}/notes",
        headers={"Authorization": "Bearer admin-token"},
        json=command,
    )
    assert retry.status_code == 200 and retry.json()["replayed"] is False
    assert await note_counts() == (1, 1)


async def test_note_permission_and_support_denial(api_client):
    from app.modules.orders.activity_schemas import NoteCreate
    from app.modules.orders.activity_service import append_order_note
    from app.platform.auth.identity import AuthenticatedUser
    from fastapi import HTTPException

    from .test_access_control import assign_role

    async with engine.begin() as db:
        order = await seed_order(db)
    command = {"body": "Private denied note", "operation_id": str(uuid4())}
    url = f"/api/v1/admin/orders/{order}/notes"
    denied = await api_client.post(
        url, headers={"Authorization": "Bearer buyer-token"}, json=command
    )
    assert denied.status_code == 403
    await assign_role(["reports.read"])
    denied = await api_client.post(
        url, headers={"Authorization": "Bearer admin-token"}, json=command
    )
    assert denied.status_code == 403

    class NoDatabaseAccess:
        info = {"support_identity": {"actor_id": 1, "target_id": 2}}

        async def execute(self, *args, **kwargs):
            raise AssertionError("Support must be denied before any domain or replay query")

    with pytest.raises(HTTPException) as error:
        await append_order_note(
            NoDatabaseAccess(),
            order,
            AuthenticatedUser(
                id=2,
                business_name="Synthetic",
                contact_name="Synthetic",
                role="admin",
                status="active",
            ),
            NoteCreate(**command),
        )
    assert error.value.status_code == 403
    assert await note_counts() == (0, 0)


@pytest.mark.parametrize(
    "invalid",
    [
        {"body": ""},
        {"body": " \t\n "},
        {"body": "private\x00invalid"},
        {"body": "x" * 2001},
        {"body": 123},
        {"unexpected": "private invalid extra"},
        {"operation_id": "ABCDEFAB-1234-4321-ABCD-ABCDEFABCDEF"},
        {"operation_id": "abcdefab12344321abcdabcdefabcdef"},
    ],
)
async def test_note_input_errors_do_not_echo_private_text(api_client, invalid):
    async with engine.begin() as db:
        order = await seed_order(db)
    command = {"body": "Private sensitive draft", "operation_id": str(uuid4()), **invalid}
    response = await api_client.post(
        f"/api/v1/admin/orders/{order}/notes",
        headers={"Authorization": "Bearer admin-token"},
        json=command,
    )
    assert response.status_code == 422
    assert response.json()["code"] == "INPUT_INVALID"
    assert await note_counts() == (0, 0)


async def test_note_concurrent_exact_retries_write_once(api_client):
    import asyncio

    async with engine.begin() as db:
        order = await seed_order(db)
    command = {"body": "Private concurrent note", "operation_id": str(uuid4())}

    async def submit():
        return await api_client.post(
            f"/api/v1/admin/orders/{order}/notes",
            headers={"Authorization": "Bearer admin-token"},
            json=command,
        )

    responses = await asyncio.gather(submit(), submit())
    assert all(response.status_code == 200 for response in responses), [r.text for r in responses]
    assert len({r.json()["id"] for r in responses}) == 1
    assert sorted(r.json()["replayed"] for r in responses) == [False, True]
    assert await note_counts() == (1, 1)


async def test_note_replay_rechecks_revoked_permissions(api_client):
    from .test_access_control import assign_role

    async with engine.begin() as db:
        order = await seed_order(db)
    command = {"body": "Private revoked-authority note", "operation_id": str(uuid4())}
    auth = {"Authorization": "Bearer admin-token"}
    url = f"/api/v1/admin/orders/{order}/notes"
    first = await api_client.post(url, headers=auth, json=command)
    assert first.status_code == 200, first.text
    await assign_role(["reports.read"])
    denied = await api_client.post(url, headers=auth, json=command)
    assert denied.status_code == 403
    assert await note_counts() == (1, 1)


async def test_note_valid_support_grant_denied_http(api_client, monkeypatch):
    import json

    token = install_real_verifier(monkeypatch)
    grant = str(uuid4())
    async with engine.begin() as db:
        order = await seed_order(db)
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
    auth = {
        "Authorization": "Bearer "
        + token(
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
    allowed_read = await api_client.get(f"/api/v1/admin/orders/{order}/activity", headers=auth)
    assert allowed_read.status_code == 200, allowed_read.text
    denied = await api_client.post(
        f"/api/v1/admin/orders/{order}/notes",
        headers=auth,
        json={"body": "Private support draft", "operation_id": str(uuid4())},
    )
    assert denied.status_code == 403, denied.text
    assert await note_counts() == (0, 0)

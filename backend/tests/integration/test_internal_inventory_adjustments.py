"""T019/T020: immutable proposals and independent transactional decisions."""

import asyncio
import importlib.util
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.inventory.adjustment_schemas import AdjustmentCreate
from app.modules.inventory.adjustment_service import propose_adjustment
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import async_session, engine
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from . import test_internal_inventory_order_races as order_fixtures
from .test_access_control import assign_role
from .test_internal_inventory_ledger import posting_identity
from .test_internal_inventory_movements import RECEIPTS, bins, post_ok, receipt, state

buyer_headers = order_fixtures.buyer_headers
ready_checkout = order_fixtures.ready_checkout
staff_headers = order_fixtures.staff_headers
pytestmark = pytest.mark.integration
REASON = "Documented synthetic adjustment proposal"


@pytest.fixture
async def proposal_context(api_client, ready_checkout, staff_headers):
    product, _ = ready_checkout
    await assign_role(["inventory.read", "inventory.adjust"])
    first, second, _ = await bins()
    await post_ok(api_client, RECEIPTS, staff_headers["admin"], receipt(product, first, quantity=8))
    await post_ok(
        api_client,
        RECEIPTS,
        staff_headers["admin"],
        receipt(product, first, quantity=2, non_sellable=True, version=1),
    )
    await order_fixtures.submitted_order(api_client, ready_checkout, quantity=6)
    return product, first, second


def body(context, **updates):
    product, first, _ = context
    return {
        "operation_id": str(uuid4()),
        "reason_code": "audit_correction",
        "reason": REASON,
        "lines": [
            {
                "product_id": str(product),
                "location_id": str(first),
                "delta_on_hand": -1,
                "delta_non_sellable": 0,
                "expected_balance_version": 3,
            }
        ],
        **updates,
    }


async def propose(value, *, subject="integration-admin", support=False, request_id=None):
    parsed = AdjustmentCreate.model_validate(value)
    async with async_session() as db:
        try:
            posting_identity(db, subject)
            if support:
                db.info["request_identity"]["support_session_id"] = "synthetic-support"
            identity = await db.scalar(
                text("SELECT id FROM portal_users WHERE auth_user_id=:subject"),
                {"subject": subject},
            )
            result = await propose_adjustment(
                db,
                AuthenticatedUser(id=identity, business_name="", contact_name=""),
                parsed,
                request_id=request_id,
            )

            await db.commit()
            return result
        except BaseException:
            await db.rollback()
            raise


async def stock_facts():
    current = await state()
    del current["audit"]
    async with engine.connect() as db:
        current["legacy_adjustments"] = (
            await db.execute(text("SELECT * FROM stock_adjustments ORDER BY id"))
        ).all()
    return current


async def proposal_counts():
    async with engine.connect() as db:
        return tuple(
            (
                await db.execute(
                    text(
                        "SELECT (SELECT count(*) FROM stock_adjustment_requests),(SELECT count(*) FROM stock_adjustment_request_lines),(SELECT count(*) FROM audit_events WHERE event_type='inventory_adjustment_proposed')"
                    )
                )
            ).one()
        )


async def test_adjustment_proposal_does_not_change_stock(proposal_context):
    before = await stock_facts()
    result = await propose(body(proposal_context))
    assert result.status == "submitted" and result.version == 1 and not result.replayed
    assert result.created_at.tzinfo is not None and result.created_by
    line = result.lines[0]
    assert (
        line.baseline_on_hand,
        line.baseline_reserved,
        line.baseline_non_sellable,
        line.baseline_picked,
    ) == (10, 6, 2, 0)
    assert (line.preview_on_hand, line.preview_non_sellable, line.preview_available) == (9, 2, 1)
    assert (
        line.price_unit,
        line.pieces_per_unit,
        line.expected_unit_version,
        line.expected_balance_version,
    ) == ("each", 1, 1, 3)
    assert await stock_facts() == before
    assert await proposal_counts() == (1, 1, 1)
    assert not {"email", "phone", "creation_transaction_id"} & result.model_dump().keys()


@pytest.mark.parametrize(
    "changes,code",
    [
        ({"delta_on_hand": -3}, "INVENTORY_CONSERVATION_VIOLATION"),
        ({"delta_on_hand": 0}, "INPUT_INVALID"),
        ({"expected_balance_version": 2}, "VERSION_CONFLICT"),
        ({"delta_on_hand": 2147483647}, "INVENTORY_CONSERVATION_VIOLATION"),
        ({"delta_non_sellable": -3}, "INVENTORY_CONSERVATION_VIOLATION"),
    ],
)
async def test_adjustment_rejects_reserved_consumption_and_zero_lines(
    proposal_context, changes, code
):
    value = body(proposal_context)
    value["lines"][0].update(changes)
    before = await stock_facts()
    with pytest.raises(HTTPException) as error:
        await propose(value)
    assert error.value.detail["code"] == code
    assert error.value.detail["row"] == 1
    assert await stock_facts() == before and await proposal_counts() == (0, 0, 0)


@pytest.mark.parametrize(
    "reason,hand,non_sellable,valid",
    [
        ("restock", 0, -1, True),
        ("restock", 1, 0, False),
        ("restock", 0, 1, False),
        ("write_off", -1, -1, True),
        ("write_off", 1, 0, False),
        ("write_off", -1, 0, False),
    ],
)
async def test_reason_specific_restock_and_writeoff_preview(
    proposal_context, reason, hand, non_sellable, valid
):
    value = body(proposal_context, reason_code=reason)
    value["lines"][0].update(delta_on_hand=hand, delta_non_sellable=non_sellable)
    before = await stock_facts()
    if valid:
        result = await propose(value)
        assert result.lines[0].preview_on_hand == 10 + hand
        assert result.lines[0].preview_non_sellable == 2 + non_sellable
        assert await proposal_counts() == (1, 1, 1)
    else:
        with pytest.raises(HTTPException) as error:
            await propose(value)
        assert error.value.status_code == 422 and await proposal_counts() == (0, 0, 0)
    assert await stock_facts() == before


async def test_adjustment_replay_preserves_identical_proposal(proposal_context):
    product, _, second = proposal_context
    value = body(proposal_context)
    value["lines"].append(
        {
            "product_id": str(product),
            "location_id": str(second),
            "delta_on_hand": 1,
            "delta_non_sellable": 0,
            "expected_balance_version": 0,
        }
    )
    result = await propose(value, request_id="first-transport")
    before = await stock_facts()
    repeated = await propose(
        {**value, "reason": "  " + REASON + "  ", "lines": list(reversed(value["lines"]))},
        request_id="different-transport",
    )
    assert (
        repeated.model_dump(exclude={"replayed"}) == result.model_dump(exclude={"replayed"})
        and repeated.replayed
    )
    assert await proposal_counts() == (1, 2, 1) and await stock_facts() == before
    with pytest.raises(HTTPException) as error:
        await propose({**value, "reason": "A different immutable proposal reason"})
    assert error.value.detail["code"] == "OPERATION_CONFLICT" and await proposal_counts() == (
        1,
        2,
        1,
    )


async def test_concurrent_identical_proposals_commit_one_intent(proposal_context):
    value = body(proposal_context)
    results = await asyncio.gather(propose(value), propose(value))
    assert len({result.id for result in results}) == 1 and {
        result.replayed for result in results
    } == {False, True}
    assert await proposal_counts() == (1, 1, 1)


@pytest.mark.parametrize(
    "field,value",
    [
        ("delta_reserved", 0),
        ("delta_picked", 0),
        ("product_id", True),
        ("product_id", "01"),
        ("delta_on_hand", False),
        ("expected_balance_version", 1.5),
    ],
)
async def test_adjustment_request_is_strict(proposal_context, field, value):
    request = body(proposal_context)
    request["lines"][0][field] = value
    with pytest.raises(ValidationError):
        await propose(request)
    assert await proposal_counts() == (0, 0, 0)


@pytest.mark.parametrize("reason", ["short", " " * 20, "nul\x00reject this reason", "x" * 501])
async def test_adjustment_other_requires_bounded_meaningful_reason(proposal_context, reason):
    with pytest.raises(ValidationError):
        await propose(body(proposal_context, reason_code="other", reason=reason))
    assert await proposal_counts() == (0, 0, 0)


@pytest.mark.parametrize("duplicate_changed", [False, True])
async def test_duplicate_proposal_lines_are_rejected(proposal_context, duplicate_changed):
    value = body(proposal_context)
    value["lines"].append(
        {**value["lines"][0], **({"delta_on_hand": 1} if duplicate_changed else {})}
    )
    with pytest.raises(HTTPException) as error:
        await propose(value)
    assert error.value.status_code == 422 and error.value.detail["code"] == "DUPLICATE_LINE"
    assert error.value.detail["row"] == 2
    assert await proposal_counts() == (0, 0, 0)


@pytest.mark.parametrize("failure", ["audit", "commit"])
async def test_proposal_failure_rolls_back_its_intent_and_audit(
    proposal_context, monkeypatch, failure
):
    before = await stock_facts()
    if failure == "audit":

        async def fail(*args, **kwargs):
            raise RuntimeError("Synthetic proposal audit failure")

        monkeypatch.setattr("app.modules.inventory.adjustment_service.record_event", fail)
    else:
        from sqlalchemy.ext.asyncio import AsyncSession

        async def fail_commit(db):
            raise RuntimeError("Synthetic proposal commit failure")

        monkeypatch.setattr(AsyncSession, "commit", fail_commit)
    with pytest.raises(RuntimeError, match="Synthetic proposal"):
        await propose(body(proposal_context))
    assert await stock_facts() == before and await proposal_counts() == (0, 0, 0)


@pytest.mark.parametrize("denial", ["permission", "session", "support"])
async def test_replay_requires_current_authority(proposal_context, denial):
    value = body(proposal_context)
    await propose(value)
    if denial == "permission":
        await assign_role([])
    if denial == "session":
        async with engine.begin() as db:
            await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    with pytest.raises(HTTPException) as error:
        await propose(value, support=denial == "support")
    assert error.value.status_code in (401, 403) and await proposal_counts() == (1, 1, 1)


async def test_proposal_intent_cannot_be_edited_deleted_or_extended(proposal_context):
    result = await propose(body(proposal_context))
    for statement in [
        "UPDATE stock_adjustment_requests SET reason='Changed reason after submission' WHERE id=:id",
        "DELETE FROM stock_adjustment_requests WHERE id=:id",
        "UPDATE stock_adjustment_request_lines SET delta_on_hand=1 WHERE request_id=:id",
        "DELETE FROM stock_adjustment_request_lines WHERE request_id=:id",
        "INSERT INTO stock_adjustment_request_lines SELECT request_id,product_id,:other,delta_on_hand,delta_non_sellable,expected_balance_version,expected_unit_version,baseline_on_hand,baseline_reserved,baseline_non_sellable,baseline_picked,price_unit,pieces_per_unit,custom_unit_label FROM stock_adjustment_request_lines WHERE request_id=:id",
    ]:
        with pytest.raises(IntegrityError, match="ADJUSTMENT_INTENT_IMMUTABLE"):
            async with engine.begin() as db:
                await db.execute(
                    text(statement), {"id": int(result.id), "other": proposal_context[2]}
                )
    assert await proposal_counts() == (1, 1, 1)


def migration():
    path = Path(__file__).parents[2] / "app/migrations/versions/064_inventory_workflows.py"
    spec = importlib.util.spec_from_file_location("adjustment_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def upgrade(connection):
    with Operations.context(MigrationContext.configure(connection)):
        migration().upgrade()


def downgrade(connection):
    with Operations.context(MigrationContext.configure(connection)):
        migration().downgrade()


async def test_legacy_stock_adjustment_rows_survive_064():
    # Roll back this temporary pre-064 schema probe, even on assertion failure.
    async with engine.begin() as db:
        probe = await db.begin_nested()
        try:
            await db.execute(text("DROP TABLE inventory_count_lines"))
            await db.execute(text("DROP TABLE inventory_counts"))
            await db.execute(text("DROP TABLE stock_adjustment_request_lines"))
            await db.execute(text("DROP TABLE stock_adjustment_requests"))
            await db.execute(
                text(
                    "ALTER TABLE stock_adjustments DROP COLUMN location_id, DROP COLUMN command_id, DROP COLUMN delta_non_sellable"
                )
            )
            legacy = await db.scalar(
                text(
                    "INSERT INTO stock_adjustments(product_id,delta,reason_code,actor_id,notes) SELECT p.id,2,'legacy',u.id,'Preserved synthetic legacy adjustment' FROM products p CROSS JOIN portal_users u WHERE p.sku='INT-TEA' AND u.auth_user_id='integration-admin' RETURNING id"
                )
            )
            original = (
                await db.execute(
                    text(
                        "SELECT product_id,delta,reason_code,actor_id,notes,created_at FROM stock_adjustments WHERE id=:id"
                    ),
                    {"id": legacy},
                )
            ).one()
            await db.run_sync(upgrade)
            assert (
                await db.execute(
                    text(
                        "SELECT product_id,delta,reason_code,actor_id,notes,created_at FROM stock_adjustments WHERE id=:id"
                    ),
                    {"id": legacy},
                )
            ).one() == original
            assert (
                await db.execute(
                    text(
                        "SELECT location_id,command_id,delta_non_sellable FROM stock_adjustments WHERE id=:id"
                    ),
                    {"id": legacy},
                )
            ).one() == (None, None, None)
            await db.run_sync(downgrade)
            await db.run_sync(upgrade)
            assert (
                await db.execute(
                    text(
                        "SELECT product_id,delta,reason_code,actor_id,notes,created_at FROM stock_adjustments WHERE id=:id"
                    ),
                    {"id": legacy},
                )
            ).one() == original
        finally:
            await probe.rollback()


async def test_application_rollback_retains_populated_proposal(proposal_context):
    value = body(proposal_context)
    original = await propose(value)
    async with engine.begin() as db:
        await db.run_sync(downgrade)
        await db.run_sync(upgrade)
    replay = await propose(value)
    assert replay.model_dump(exclude={"replayed"}) == original.model_dump(exclude={"replayed"})


@pytest.mark.parametrize("changed", ["duplicate", "zero", "reason"])
async def test_reused_uuid_conflicts_before_new_request_semantics(proposal_context, changed):
    value = body(proposal_context)
    await propose(value)
    replacement = {**value, "lines": [dict(value["lines"][0])]}
    if changed == "duplicate":
        replacement["lines"].append(dict(replacement["lines"][0]))
    elif changed == "zero":
        replacement["lines"][0].update(delta_on_hand=0, delta_non_sellable=0)
    else:
        replacement["reason_code"] = "restock"
    with pytest.raises(HTTPException) as error:
        await propose(replacement)
    assert error.value.status_code == 409 and error.value.detail["code"] == "OPERATION_CONFLICT"
    assert await proposal_counts() == (1, 1, 1)


async def test_another_authorized_actor_cannot_replay_a_proposal(proposal_context):
    value = body(proposal_context)
    await propose(value)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status) VALUES ('Other operator','Other','other@example.test','integration-other','admin','active')"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES ('integration-other','Other','other@example.test',true)"
            )
        )
        await db.execute(
            text(
                "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,\"mfaVerifiedAt\") VALUES ('integration-other-session','integration-other','synthetic-other-session',NOW()+INTERVAL '1 day',NOW(),NOW())"
            )
        )
    await assign_role(["inventory.read", "inventory.adjust"], subject="integration-other")
    with pytest.raises(HTTPException) as error:
        await propose(value, subject="integration-other")
    assert error.value.detail["code"] == "OPERATION_CONFLICT" and await proposal_counts() == (
        1,
        1,
        1,
    )


async def test_replay_preserves_creation_preview_after_balances_change(
    proposal_context, api_client, staff_headers
):
    value = body(proposal_context)
    original = await propose(value)
    product, first, _ = proposal_context
    await post_ok(
        api_client, RECEIPTS, staff_headers["admin"], receipt(product, first, quantity=1, version=3)
    )
    before_replay = await stock_facts()
    repeated = await propose(value)
    assert repeated.model_dump(exclude={"replayed"}) == original.model_dump(exclude={"replayed"})
    assert await stock_facts() == before_replay and await proposal_counts() == (1, 1, 1)


async def test_creation_replay_is_not_relabelled_as_a_later_terminal_state(proposal_context):
    value = body(proposal_context)
    original = await propose(value)
    # Persistence-only terminal metadata probe; no T020 decision API is asserted.
    async with engine.begin() as db:
        await db.execute(
            text(
                "UPDATE stock_adjustment_requests SET status='cancelled',version=2,decided_by=created_by,decided_at=NOW(),decision_operation_id=gen_random_uuid(),decision_request_hash=repeat('b',64) WHERE id=:id"
            ),
            {"id": int(original.id)},
        )
    repeated = await propose(value)
    assert repeated.model_dump(exclude={"replayed"}) == original.model_dump(exclude={"replayed"})


@pytest.mark.parametrize(
    "invalid", ["inactive_product", "inactive_bin", "non_bin", "missing_product"]
)
async def test_new_proposal_revalidates_active_scope(proposal_context, invalid):
    value = body(proposal_context)
    product, first, second = proposal_context
    async with engine.begin() as db:
        if invalid == "inactive_product":
            await db.execute(text("UPDATE products SET active=false WHERE id=:id"), {"id": product})
        elif invalid == "inactive_bin":
            await db.execute(
                text("UPDATE inventory_locations SET active=false,version=version+1 WHERE id=:id"),
                {"id": second},
            )
            value["lines"][0].update(
                location_id=str(second), expected_balance_version=0, delta_on_hand=1
            )
        elif invalid == "non_bin":
            value["lines"][0]["location_id"] = str(
                await db.scalar(
                    text("SELECT parent_id FROM inventory_locations WHERE id=:id"), {"id": first}
                )
            )
        else:
            value["lines"][0]["product_id"] = "9223372036854775807"
    with pytest.raises(HTTPException):
        await propose(value)
    assert await proposal_counts() == (0, 0, 0)


async def test_uninitialized_product_is_not_initialized_by_proposal(buyer_headers):
    await assign_role(["inventory.read", "inventory.adjust"])
    first, second, _ = await bins()
    async with engine.connect() as db:
        product = await db.scalar(text("SELECT id FROM products WHERE sku='INT-TEA'"))
    value = body((product, first, second))
    value["lines"][0].update(expected_balance_version=0, delta_on_hand=1)
    before = await stock_facts()
    with pytest.raises(HTTPException) as error:
        await propose(value)
    assert error.value.detail["code"] == "INVENTORY_NOT_INITIALIZED"
    assert await stock_facts() == before and await proposal_counts() == (0, 0, 0)


@pytest.mark.parametrize("ready_checkout", [2147483646], indirect=True)
async def test_product_projection_range_is_checked_across_lines(ready_checkout):
    await assign_role(["inventory.read", "inventory.adjust"])
    product, _ = ready_checkout
    first, second, _ = await bins()
    value = body(
        (product, first, second),
        lines=[
            {
                "product_id": str(product),
                "location_id": str(where),
                "delta_on_hand": 1,
                "delta_non_sellable": 0,
                "expected_balance_version": 0,
            }
            for where in (first, second)
        ],
    )
    before = await stock_facts()
    with pytest.raises(HTTPException) as error:
        await propose(value)
    assert error.value.detail["code"] == "INVENTORY_TOTAL_RANGE"
    assert await stock_facts() == before and await proposal_counts() == (0, 0, 0)


async def test_empty_proposal_cannot_be_committed_by_a_direct_writer():
    with pytest.raises(IntegrityError, match="ADJUSTMENT_LINES_REQUIRED"):
        async with engine.begin() as db:
            await db.execute(
                text(
                    "INSERT INTO stock_adjustment_requests(reason_code,reason,created_by,creation_operation_id,creation_request_hash) SELECT 'other','Synthetic empty proposal',id,gen_random_uuid(),repeat('a',64) FROM portal_users WHERE auth_user_id='integration-admin'"
                )
            )
    assert await proposal_counts() == (0, 0, 0)


async def test_proposal_limit_is_100_lines(proposal_context):
    value = body(proposal_context)
    value["lines"] = value["lines"] * 101
    with pytest.raises(ValidationError):
        await propose(value)
    assert await proposal_counts() == (0, 0, 0)


async def test_disabled_tracking_blocks_new_proposals_but_not_original_receipts(proposal_context):
    value = body(proposal_context)
    original = await propose(value)
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    repeated = await propose(value)
    assert repeated.model_dump(exclude={"replayed"}) == original.model_dump(exclude={"replayed"})
    with pytest.raises(HTTPException) as error:
        await propose({**value, "operation_id": str(uuid4())})
    assert error.value.detail["code"] == "INVENTORY_DISABLED" and await proposal_counts() == (
        1,
        1,
        1,
    )


ADJUSTMENTS = "/api/v1/admin/inventory/adjustments"


@pytest.fixture
async def approvers(buyer_headers):
    result = []
    for name in ("reviewer-one", "reviewer-two"):
        async with engine.begin() as db:
            identity = await db.scalar(
                text(
                    "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status) VALUES (:name,:name,:email,:name,'admin','active') RETURNING id"
                ),
                {"name": name, "email": name + "@example.test"},
            )
            await db.execute(
                text(
                    "INSERT INTO auth_users(id,name,email,email_verified) VALUES (:name,:name,:email,true)"
                ),
                {"name": name, "email": name + "@example.test"},
            )
            await db.execute(
                text(
                    "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,\"mfaVerifiedAt\") VALUES (:session,:name,:token,NOW()+INTERVAL '1 day',NOW(),NOW())"
                ),
                {"session": name + "-session", "name": name, "token": "synthetic-" + name},
            )
        await assign_role(["inventory.read", "inventory.approve"], subject=name)
        result.append(
            (
                identity,
                {
                    "Authorization": "Bearer "
                    + buyer_headers[1](
                        name, name + "-session", role="admin", mfa=True, access_version=1
                    )
                },
            )
        )
    return result


def decision(action="apply", **updates):
    return {
        "operation_id": str(uuid4()),
        "expected_version": 1,
        "decision": action,
        "reason": "Independently reviewed synthetic correction",
        **updates,
    }


async def http_proposal(api_client, context, headers, **updates):
    response = await api_client.post(ADJUSTMENTS, headers=headers, json=body(context, **updates))
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    return response.json()


async def adjustment_state():
    async with engine.connect() as db:
        return (
            await db.execute(
                text(
                    "SELECT id,status,version,decided_by,command_id,decision_operation_id,decision_request_hash FROM stock_adjustment_requests ORDER BY id"
                )
            )
        ).all()


async def test_adjustment_validation_identifies_fields_without_echoing_input(
    api_client, proposal_context, staff_headers, approvers
):
    value = body(proposal_context, reason="private-reason\x00", reason_code="private-type")
    value["lines"][0].update(location_id="private-location", delta_on_hand="private-quantity")
    before = await stock_facts()
    response = await api_client.post(ADJUSTMENTS, headers=staff_headers["admin"], json=value)
    assert response.status_code == 422, response.text
    error = response.json()
    assert error["code"] == "INPUT_INVALID"
    assert error["data"]["errors"] == [
        {"field": "reason", "code": "INVALID_CHARACTERS"},
        {"field": "reason_code"},
        {"field": "location_id", "row": 1},
        {"field": "delta_on_hand", "row": 1},
    ]
    assert "private-" not in response.text
    assert await proposal_counts() == (0, 0, 0)

    request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
    response = await api_client.post(
        f"{ADJUSTMENTS}/{request['id']}/decision",
        headers=approvers[0][1],
        json=decision(reason="short", expected_version=0),
    )
    assert response.status_code == 422, response.text
    assert response.json()["data"]["errors"] == [{"field": "reason"}, {"field": "expected_version"}]
    assert await stock_facts() == before
    assert (await adjustment_state())[0][1:3] == ("submitted", 1)


async def test_adjustment_apply_response_loss_replays_one_committed_effect(
    api_client, proposal_context, staff_headers, approvers
):
    from app.main import app
    from httpx import ASGITransport, AsyncBaseTransport, AsyncClient, ReadTimeout

    class LoseResponse(AsyncBaseTransport):
        def __init__(self):
            self.transport = ASGITransport(app=app, raise_app_exceptions=False)
            self.lost = False

        async def handle_async_request(self, request):
            response = await self.transport.handle_async_request(request)
            if not self.lost and response.status_code == 200:
                await response.aread()
                self.lost = True
                raise ReadTimeout(
                    "Synthetic committed adjustment response timeout", request=request
                )
            return response

        async def aclose(self):
            await self.transport.aclose()

    request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
    url = f"{ADJUSTMENTS}/{request['id']}/decision"
    value = decision()
    before = await stock_facts()
    async with AsyncClient(
        transport=LoseResponse(), base_url="http://integration.test", headers=approvers[0][1]
    ) as client:
        with pytest.raises(ReadTimeout):
            await client.post(url, json=value)
        applied = await stock_facts()
        terminal = await adjustment_state()
        assert terminal[0][1:3] == ("applied", 2)
        assert len(applied["commands"]) == len(before["commands"]) + 1
        assert len(applied["movements"]) == len(before["movements"]) + 1
        assert len(applied["legacy_adjustments"]) == len(before["legacy_adjustments"]) + 1
        assert applied["orders"] == before["orders"]
        assert applied["allocations"] == before["allocations"]
        replay = await client.post(url, json=value)
        assert replay.status_code == 200, replay.text
        assert (
            replay.json()["replayed"]
            and replay.json()["decision_operation_id"] == value["operation_id"]
        )
        assert await stock_facts() == applied
        assert await adjustment_state() == terminal


@pytest.mark.parametrize("action", ["apply", "reject"])
async def test_self_approval_denied_even_super_admin(
    api_client, proposal_context, staff_headers, action
):
    await assign_role(["inventory.read", "inventory.adjust", "inventory.approve"])
    for headers in (staff_headers["admin"], staff_headers["super"]):
        request = await http_proposal(api_client, proposal_context, headers)
        before = await stock_facts()
        async with engine.connect() as db:
            audit_before = (
                await db.execute(text("SELECT id,event_type FROM audit_events ORDER BY id"))
            ).all()
        response = await api_client.post(
            f"{ADJUSTMENTS}/{request['id']}/decision", headers=headers, json=decision(action)
        )
        assert (
            response.status_code == 409 and response.json()["code"] == "SELF_APPROVAL_FORBIDDEN"
        ), response.text
        assert await stock_facts() == before
        async with engine.connect() as db:
            assert (
                await db.execute(text("SELECT id,event_type FROM audit_events ORDER BY id"))
            ).all() == audit_before
        assert (await api_client.get(f"{ADJUSTMENTS}/{request['id']}", headers=headers)).json()[
            "status"
        ] == "submitted"


async def test_negative_adjustment_never_releases_customer_reservation(
    api_client, proposal_context, staff_headers, approvers
):
    value = body(proposal_context)
    value["lines"][0]["delta_on_hand"] = -2
    response = await api_client.post(ADJUSTMENTS, headers=staff_headers["admin"], json=value)
    assert response.status_code == 200, response.text
    request = response.json()
    before = await stock_facts()
    result = await api_client.post(
        f"{ADJUSTMENTS}/{request['id']}/decision", headers=approvers[0][1], json=decision()
    )
    assert result.status_code == 200, result.text
    applied = result.json()
    assert (
        applied["status"] == "applied"
        and applied["version"] == 2
        and applied["decided_by"] == str(approvers[0][0])
    )
    assert applied["command_id"] and applied["decision_operation_id"] and applied["decided_at"]
    after = await stock_facts()
    assert after["allocations"] == before["allocations"] and after["orders"] == before["orders"]
    product, first, _ = proposal_context
    async with engine.connect() as db:
        assert (
            await db.execute(
                text(
                    "SELECT on_hand,reserved,non_sellable,picked FROM inventory_balances WHERE product_id=:p AND location_id=:l"
                ),
                {"p": product, "l": first},
            )
        ).one() == (8, 6, 2, 0)
        assert (
            await db.execute(
                text(
                    "SELECT delta,delta_non_sellable,actor_id,location_id,command_id FROM stock_adjustments"
                )
            )
        ).one() == (-2, 0, approvers[0][0], first, int(applied["command_id"]))
        assert (
            await db.execute(
                text(
                    "SELECT kind,source_type,source_id,source_version FROM inventory_commands WHERE id=:id"
                ),
                {"id": int(applied["command_id"])},
            )
        ).one() == ("adjustment", "adjustment", int(request["id"]), 1)
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='inventory_adjustment_applied'"
                )
            )
            == 1
        )


async def test_sale_after_proposal_requires_new_proposal(
    api_client, proposal_context, ready_checkout, staff_headers, approvers
):
    request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
    await order_fixtures.submitted_order(
        api_client, ready_checkout, quantity=1, key="after-adjustment-proposal"
    )
    before = await stock_facts()
    response = await api_client.post(
        f"{ADJUSTMENTS}/{request['id']}/decision", headers=approvers[0][1], json=decision()
    )
    assert (
        response.status_code == 409 and response.json()["code"] == "ADJUSTMENT_BASELINE_CHANGED"
    ), response.text
    assert response.json()["data"]["row"] == 1
    assert await stock_facts() == before
    assert (
        await api_client.get(f"{ADJUSTMENTS}/{request['id']}", headers=staff_headers["admin"])
    ).json()["status"] == "submitted"


async def test_two_approvers_apply_once(api_client, proposal_context, staff_headers, approvers):
    request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
    responses = await asyncio.gather(
        *(
            api_client.post(
                f"{ADJUSTMENTS}/{request['id']}/decision", headers=headers, json=decision()
            )
            for _, headers in approvers
        )
    )
    assert sorted(response.status_code for response in responses) == [200, 409], [
        response.text for response in responses
    ]
    failed = next(response for response in responses if response.status_code == 409)
    assert failed.json()["code"] == "ADJUSTMENT_TERMINAL"
    async with engine.connect() as db:
        assert (
            await db.scalar(text("SELECT count(*) FROM inventory_commands WHERE kind='adjustment'"))
            == 1
        )
        assert await db.scalar(text("SELECT count(*) FROM stock_adjustments")) == 1


@pytest.mark.parametrize("action", ["apply", "reject", "cancel"])
async def test_terminal_command_exact_retry_and_changed_body_conflict(
    api_client, proposal_context, staff_headers, approvers, action
):
    request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
    payload = decision(action)
    headers = staff_headers["admin"] if action == "cancel" else approvers[0][1]
    suffix = "cancel" if action == "cancel" else "decision"
    if action == "cancel":
        payload.pop("decision")
    url = f"{ADJUSTMENTS}/{request['id']}/{suffix}"
    original = await api_client.post(url, headers=headers, json=payload)
    assert original.status_code == 200, original.text
    before = await stock_facts()
    replay = await api_client.post(url, headers=headers, json=payload)
    assert replay.status_code == 200 and replay.json()["replayed"] is True, replay.text
    assert {k: v for k, v in replay.json().items() if k != "replayed"} == {
        k: v for k, v in original.json().items() if k != "replayed"
    }
    assert await stock_facts() == before
    changed = await api_client.post(
        url, headers=headers, json={**payload, "reason": "Different semantic decision reason"}
    )
    assert changed.status_code == 409 and changed.json()["code"] == "OPERATION_CONFLICT", (
        changed.text
    )
    terminal = await api_client.post(
        url, headers=headers, json={**payload, "operation_id": str(uuid4())}
    )
    assert terminal.status_code == 409 and terminal.json()["code"] == "ADJUSTMENT_TERMINAL"
    current = await api_client.get(f"{ADJUSTMENTS}/{request['id']}", headers=staff_headers["admin"])
    assert (
        current.status_code == 200
        and current.json()["status"]
        == {"apply": "applied", "reject": "rejected", "cancel": "cancelled"}[action]
    )
    assert current.json()["decision_operation_id"] == payload["operation_id"]


async def test_adjustment_audit_failure_rolls_back_legacy_and_ledger(
    api_client, proposal_context, staff_headers, approvers, monkeypatch
):
    request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
    before = await stock_facts()
    header_before = await adjustment_state()

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic adjustment final audit failure")

    monkeypatch.setattr("app.modules.inventory.adjustment_service.record_event", fail)
    response = await api_client.post(
        f"{ADJUSTMENTS}/{request['id']}/decision", headers=approvers[0][1], json=decision()
    )
    assert response.status_code == 500, response.text
    assert await stock_facts() == before and await adjustment_state() == header_before


async def test_mutation_commit_failure_never_returns_success(
    api_client, proposal_context, staff_headers, approvers, monkeypatch
):
    from sqlalchemy.ext.asyncio import AsyncSession

    request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
    before = await stock_facts()
    header_before = await adjustment_state()

    async def fail_commit(db):
        raise RuntimeError("Synthetic decision commit failure")

    monkeypatch.setattr(AsyncSession, "commit", fail_commit)
    response = await api_client.post(
        f"{ADJUSTMENTS}/{request['id']}/decision", headers=approvers[0][1], json=decision()
    )
    assert response.status_code == 500, response.text
    assert await stock_facts() == before and await adjustment_state() == header_before


async def test_reject_and_cancel_have_no_stock_or_legacy_effect(
    api_client, proposal_context, staff_headers, approvers
):
    for action, headers in (("reject", approvers[0][1]), ("cancel", staff_headers["admin"])):
        request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
        before = await stock_facts()
        payload = decision(action)
        suffix = "decision"
        if action == "cancel":
            payload.pop("decision")
            suffix = "cancel"
        response = await api_client.post(
            f"{ADJUSTMENTS}/{request['id']}/{suffix}", headers=headers, json=payload
        )
        assert response.status_code == 200, response.text
        assert response.json()["command_id"] is None
        assert await stock_facts() == before


async def test_current_permissions_and_cancellation_ownership(
    api_client, proposal_context, staff_headers, approvers
):
    request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
    payload = decision()
    assert (
        await api_client.post(
            f"{ADJUSTMENTS}/{request['id']}/decision", headers=staff_headers["admin"], json=payload
        )
    ).status_code == 403
    await assign_role(
        ["inventory.read", "inventory.approve", "inventory.adjust"], subject="reviewer-one"
    )
    cancel = decision()
    cancel.pop("decision")
    response = await api_client.post(
        f"{ADJUSTMENTS}/{request['id']}/cancel", headers=approvers[0][1], json=cancel
    )
    assert response.status_code == 403
    result = await api_client.post(
        f"{ADJUSTMENTS}/{request['id']}/decision", headers=approvers[0][1], json=payload
    )
    assert result.status_code == 200, result.text
    await assign_role(["inventory.read"], subject="reviewer-one")
    assert (
        await api_client.post(
            f"{ADJUSTMENTS}/{request['id']}/decision", headers=approvers[0][1], json=payload
        )
    ).status_code == 403


async def test_adjustment_read_pages_and_validation(
    api_client, proposal_context, staff_headers, approvers
):
    for _ in range(3):
        await http_proposal(api_client, proposal_context, staff_headers["admin"])
    first = await api_client.get(ADJUSTMENTS, headers=approvers[0][1], params={"limit": 1})
    assert (
        first.status_code == 200
        and first.json()["total_count"] == 3
        and len(first.json()["rows"]) == 1
    )
    assert (
        first.headers["cache-control"] == "private, no-store"
        and first.json()["rows"][0]["line_count"] == 1
    )
    second = await api_client.get(
        ADJUSTMENTS, headers=approvers[0][1], params={"limit": 1, "page": 2}
    )
    assert second.json()["rows"][0]["id"] != first.json()["rows"][0]["id"]
    for filters in ({"limit": 101}, {"page": 0}, {"status": "unknown"}):
        assert (
            await api_client.get(ADJUSTMENTS, headers=staff_headers["admin"], params=filters)
        ).status_code == 422
    assert (await api_client.get(ADJUSTMENTS)).status_code == 401
    assert (
        await api_client.get(f"{ADJUSTMENTS}/9223372036854775807", headers=staff_headers["admin"])
    ).status_code == 404
    assert (
        await api_client.get(f"{ADJUSTMENTS}/01", headers=staff_headers["admin"])
    ).status_code == 422


async def test_decision_retry_cannot_change_actor_or_survive_session_revocation(
    api_client, proposal_context, staff_headers, approvers
):
    request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
    payload = decision()
    url = f"{ADJUSTMENTS}/{request['id']}/decision"
    assert (await api_client.post(url, headers=approvers[0][1], json=payload)).status_code == 200
    before = await stock_facts(), await adjustment_state()
    other = await api_client.post(url, headers=approvers[1][1], json=payload)
    assert other.status_code == 409 and other.json()["code"] == "OPERATION_CONFLICT"
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='reviewer-one-session'"))
    revoked = await api_client.post(url, headers=approvers[0][1], json=payload)
    assert revoked.status_code in {401, 403}, revoked.text
    assert (await stock_facts(), await adjustment_state()) == before


@pytest.mark.parametrize("action", ["proposal", "reject", "apply"])
async def test_adjustment_identity_cannot_be_reused_for_physical_command(
    api_client, proposal_context, staff_headers, approvers, action
):
    value = body(proposal_context)
    request = await http_proposal(api_client, proposal_context, staff_headers["admin"], **value)
    operation_id = value["operation_id"]
    if action != "proposal":
        payload = decision(action)
        result = await api_client.post(
            f"{ADJUSTMENTS}/{request['id']}/decision", headers=approvers[0][1], json=payload
        )
        assert result.status_code == 200, result.text
        operation_id = payload["operation_id"]
    before = await stock_facts(), await adjustment_state()
    product, _, second = proposal_context
    payload = receipt(product, second, quantity=1)
    payload["operation_id"] = operation_id
    response = await api_client.post(RECEIPTS, headers=staff_headers["admin"], json=payload)
    assert response.status_code == 409 and response.json()["code"] == "OPERATION_CONFLICT"
    assert (await stock_facts(), await adjustment_state()) == before


@pytest.mark.parametrize("extra", [{"delta_on_hand": 5}, {"lines": []}, {"expected_version": True}])
async def test_decision_cannot_replace_reviewed_deltas_or_coerce_version(
    api_client, proposal_context, staff_headers, approvers, extra
):
    request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
    before = await stock_facts(), await adjustment_state()
    response = await api_client.post(
        f"{ADJUSTMENTS}/{request['id']}/decision", headers=approvers[0][1], json=decision(**extra)
    )
    assert response.status_code == 422, response.text
    assert (await stock_facts(), await adjustment_state()) == before


@pytest.mark.parametrize(
    "reason_code,hand,non_sellable", [("restock", 0, -1), ("write_off", -1, -1)]
)
async def test_independent_damage_disposition_preserves_reservations(
    api_client, proposal_context, staff_headers, approvers, reason_code, hand, non_sellable
):
    value = body(proposal_context)
    value["reason_code"] = reason_code
    value["lines"][0].update(delta_on_hand=hand, delta_non_sellable=non_sellable)
    request = await http_proposal(api_client, proposal_context, staff_headers["admin"], **value)
    before = await stock_facts()
    result = await api_client.post(
        f"{ADJUSTMENTS}/{request['id']}/decision", headers=approvers[0][1], json=decision()
    )
    assert result.status_code == 200, result.text
    after = await stock_facts()
    assert after["allocations"] == before["allocations"] and after["orders"] == before["orders"]
    product, first, _ = proposal_context
    row = next(row for row in after["balances"] if row[:2] == (product, first))
    assert row[2:6] == (10 + hand, 6, 2 + non_sellable, 0)


async def test_tracking_disabled_blocks_apply_but_allows_rejection(
    api_client, proposal_context, staff_headers, approvers
):
    request = await http_proposal(api_client, proposal_context, staff_headers["admin"])
    async with engine.begin() as db:
        await db.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    before = await stock_facts(), await adjustment_state()
    url = f"{ADJUSTMENTS}/{request['id']}/decision"
    result = await api_client.post(url, headers=approvers[0][1], json=decision())
    assert result.status_code == 409 and result.json()["code"] == "INVENTORY_DISABLED", result.text
    assert (await stock_facts(), await adjustment_state()) == before
    result = await api_client.post(url, headers=approvers[0][1], json=decision("reject"))
    assert result.status_code == 200 and result.json()["status"] == "rejected", result.text
    assert await stock_facts() == before[0]


@pytest.mark.parametrize("change", ["unit", "archive"])
@pytest.mark.parametrize("ready_checkout", [0], indirect=True)
async def test_empty_proposal_requires_same_unit_and_active_location_at_decision(
    api_client, ready_checkout, staff_headers, approvers, change
):
    from .test_internal_catalog_inventory_boundary import existing, payload, write

    product, _ = ready_checkout
    await assign_role(
        [
            "inventory.read",
            "inventory.adjust",
            "catalog.read",
            "catalog.write",
            "catalog.prices.write",
        ]
    )
    first, second, _ = await bins()
    value = body((product, first, second))
    value["lines"][0].update(delta_on_hand=2, expected_balance_version=0)
    request = await http_proposal(
        api_client, (product, first, second), staff_headers["admin"], **value
    )
    if change == "unit":
        row = await existing(api_client, product, staff_headers["admin"])
        updated = await write(
            api_client,
            "patch",
            staff_headers["admin"],
            product,
            {
                **payload(stock=0, expected=row["updatedAt"]),
                "price_unit": "12pc",
                "pieces_per_unit": 12,
            },
        )
        assert updated.status_code == 200, updated.text
    else:
        async with engine.begin() as db:
            await db.execute(
                text("UPDATE inventory_locations SET active=false,version=version+1 WHERE id=:id"),
                {"id": first},
            )
    before = await stock_facts(), await adjustment_state()
    response = await api_client.post(
        f"{ADJUSTMENTS}/{request['id']}/decision", headers=approvers[0][1], json=decision()
    )
    assert (
        response.status_code == 409 and response.json()["code"] == "ADJUSTMENT_BASELINE_CHANGED"
    ), response.text
    assert (await stock_facts(), await adjustment_state()) == before

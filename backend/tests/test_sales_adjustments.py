"""Pure/service regressions; actual transaction races live in integration suite."""

from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from app.modules.orders import sales_adjustments as service
from app.modules.orders.models import Order, OrderItem, SalesPerformanceAdjustment
from app.modules.orders.sales_schemas import SalesAdjustmentCreate, SalesAdjustmentReversal
from app.platform.observability.audit import AuditEvent
from fastapi import HTTPException
from pydantic import ValidationError

from .conftest import FakeResult, FakeSession


def command(**overrides):
    return SalesAdjustmentCreate.model_validate(
        {
            "operation_id": str(uuid4()),
            "order_item_id": 2,
            "kind": "return",
            "selling_units_reduction": 1,
            "value_reduction": "10.00",
            "currency": "LKR",
            "reason_code": "return_confirmed",
            "reason": "Confirmed returned damaged unit",
            **overrides,
        }
    )


def order(**overrides):
    return Order(
        id=1, status="delivered", currency="LKR", total_amount=Decimal("200.00"), **overrides
    )


def line(**overrides):
    return OrderItem(
        id=2,
        order_id=1,
        unit_price=Decimal("100.00"),
        quantity=2,
        fulfilled_quantity=2,
        fulfilled_quantity_explicit=True,
        price_unit="12pc",
        pieces_per_unit=12,
        **overrides,
    )


def adjustment(**overrides):
    return SalesPerformanceAdjustment(
        id=9,
        order_id=1,
        order_item_id=2,
        kind="return",
        selling_units_reduction=1,
        value_reduction=Decimal("50.00"),
        currency="LKR",
        reason_code="return_confirmed",
        reason="Confirmed returned damaged unit",
        **overrides,
    )


@pytest.fixture(autouse=True)
def authorize(monkeypatch):
    # Service behavior only; API/PG tests use the real policy/session evaluator.
    mock = AsyncMock()
    monkeypatch.setattr(service, "authorize_sales_write", mock)
    return mock


@pytest.mark.parametrize(
    "payload",
    [
        {"value_reduction": "NaN"},
        {"value_reduction": "Infinity"},
        {"value_reduction": "-1"},
        {"value_reduction": "1.001"},
        {"value_reduction": 1.5},
        {"value_reduction": "1000000000000"},
        {"order_item_id": True},
        {"selling_units_reduction": True},
        {"claim_id": True},
        {"kind": "value_credit", "selling_units_reduction": 1},
        {"selling_units_reduction": 0},
        {"reason": "          "},
        {"pieces_per_unit": 12},
        {"operation_id": "arbitrary"},
    ],
)
def test_strict_adjustment_validation(payload):
    with pytest.raises(ValidationError):
        command(**payload)


def test_command_hash_canonicalizes_semantically_identical_money():
    first = command(value_reduction="10")
    second = command(operation_id=first.operation_id, value_reduction="10.0")
    assert service.command_hash(1, first) == service.command_hash(1, second)
    assert service.command_hash(2, first) != service.command_hash(1, first)


async def test_post_adjustment_preserves_original_business_facts_and_appends_audit():
    original_order, original_line = order(), line()
    db = FakeSession(
        [
            FakeResult(original_order),
            FakeResult(),
            FakeResult(original_line),
            FakeResult(rows=[]),
        ]
    )
    row = await service.post_sales_adjustment(db, 1, command(), SimpleNamespace(id=4))
    assert row.value_reduction == Decimal("10.00")
    assert row.currency == "LKR"
    assert original_order.total_amount == Decimal("200.00")
    assert original_line.fulfilled_quantity == 2
    assert len([event for event in db.added if isinstance(event, AuditEvent)]) == 1


@pytest.mark.parametrize("prior_units,prior_value", [(2, "0"), (0, "195")])
async def test_cumulative_unit_and_value_caps_fail_atomically(prior_units, prior_value):
    prior = SimpleNamespace(
        selling_units_reduction=prior_units, value_reduction=Decimal(prior_value)
    )
    db = FakeSession(
        [
            FakeResult(order()),
            FakeResult(),
            FakeResult(line()),
            FakeResult(rows=[prior]),
        ]
    )
    with pytest.raises(HTTPException) as exc:
        await service.post_sales_adjustment(db, 1, command(), SimpleNamespace(id=4))
    assert exc.value.detail == "SALES_ADJUSTMENT_LIMIT_EXCEEDED"
    assert not db.added


async def test_replay_returns_original_without_extra_audit_and_reauthorizes(authorize):
    body = command()
    original = adjustment(request_hash=service.command_hash(1, body), actor_id=4)
    db = FakeSession([FakeResult(order()), FakeResult(original)])
    assert await service.post_sales_adjustment(db, 1, body, SimpleNamespace(id=4)) is original
    authorize.assert_awaited_once()
    assert not db.added


async def test_operation_id_payload_conflict():
    db = FakeSession([FakeResult(order()), FakeResult(adjustment(request_hash="different"))])
    with pytest.raises(HTTPException) as exc:
        await service.post_sales_adjustment(db, 1, command(), SimpleNamespace(id=4))
    assert exc.value.detail == "SALES_OPERATION_CONFLICT"
    assert not db.added


async def test_exact_reversal_keeps_original_and_appends_inverse():
    original = adjustment()
    db = FakeSession([FakeResult(order()), FakeResult(), FakeResult(rows=[original])])
    row = await service.reverse_adjustment(
        db,
        1,
        9,
        SalesAdjustmentReversal(operation_id=str(uuid4()), reason="Reversing incorrect adjustment"),
        SimpleNamespace(id=4),
    )
    assert row.selling_units_reduction == -1
    assert row.value_reduction == Decimal("-50.00")
    assert row.reverses_adjustment_id == original.id
    assert original.value_reduction == Decimal("50.00")
    assert len(db.added) == 2


@pytest.mark.parametrize("reversed_already", [False, True])
async def test_reject_reversal_of_reversal_or_double_reversal(reversed_already):
    original = adjustment()
    if reversed_already:
        rows = [original, SimpleNamespace(id=10, reverses_adjustment_id=9)]
    else:
        original.kind = "reversal"
        rows = [original]
    db = FakeSession([FakeResult(order()), FakeResult(), FakeResult(rows=rows)])
    with pytest.raises(HTTPException) as exc:
        await service.reverse_adjustment(
            db,
            1,
            9,
            SalesAdjustmentReversal(
                operation_id=str(uuid4()), reason="Reversing incorrect adjustment"
            ),
            SimpleNamespace(id=4),
        )
    assert exc.value.status_code == 409
    assert not db.added


def test_unknown_and_explicit_zero_fulfillment_are_distinct():
    item = line()
    item.fulfilled_quantity = 0
    item.fulfilled_quantity_explicit = False
    context = service.line_context(item, 0, Decimal("0"))
    assert context.remaining_value is None
    item.fulfilled_quantity_explicit = True
    context = service.line_context(item, 0, Decimal("0"))
    assert context.remaining_value == "0.00"


@pytest.mark.parametrize(
    "unit,pieces", [("each", 1), ("12pc", 12), ("24pc", 24), ("custom", None), (None, None)]
)
def test_historical_composition_uses_fixed_snapshots_only(unit, pieces):
    item = line()
    item.pieces_per_unit = None
    item.price_unit = unit
    assert service.historical_pieces(item) == pieces


@pytest.mark.parametrize(
    "field,value,code",
    [("currency", "USD", "CURRENCY_MISMATCH"), ("claim_id", 88, "CLAIM_NOT_APPROVED_FOR_ORDER")],
)
async def test_invalid_currency_or_claim_is_atomic(field, value, code):
    results = [FakeResult(order()), FakeResult(), FakeResult(line())]
    if field == "claim_id":
        results.append(FakeResult(SimpleNamespace(order_id=99, status="approved")))
    db = FakeSession(results)
    with pytest.raises(HTTPException) as exc:
        await service.post_sales_adjustment(db, 1, command(**{field: value}), SimpleNamespace(id=4))
    assert exc.value.detail == code
    assert not db.added


async def test_unknown_shipped_quantity_prevents_adjustment_without_fabricated_cap():
    item = line()
    item.fulfilled_quantity = 0
    item.fulfilled_quantity_explicit = False
    db = FakeSession([FakeResult(order()), FakeResult(), FakeResult(item), FakeResult(rows=[])])
    with pytest.raises(HTTPException) as exc:
        await service.post_sales_adjustment(db, 1, command(), SimpleNamespace(id=4))
    assert exc.value.detail == "FULFILLMENT_UNKNOWN"
    assert not db.added


async def test_value_credit_with_unknown_custom_composition_is_valid():
    item = line()
    item.price_unit = "custom"
    item.pieces_per_unit = None
    db = FakeSession([FakeResult(order()), FakeResult(), FakeResult(item), FakeResult(rows=[])])
    row = await service.post_sales_adjustment(
        db, 1, command(kind="value_credit", selling_units_reduction=0), SimpleNamespace(id=4)
    )
    assert row.value_reduction == Decimal("10.00")
    assert row.selling_units_reduction == 0
    context = service.line_context(item, 0, Decimal("10.00"))
    assert context.value_complete
    assert not context.quantity_complete


@pytest.mark.parametrize("command_kind", ["post", "reverse"])
async def test_adjustment_operation_id_cannot_be_replayed_by_another_actor(command_kind):
    if command_kind == "post":
        body = command()
        original = adjustment(request_hash=service.command_hash(1, body), actor_id=8)
    else:
        body = SalesAdjustmentReversal(
            operation_id=str(uuid4()), reason="Reverse previously confirmed reduction"
        )
        original = adjustment(request_hash=service.command_hash(1, body, 9), actor_id=8)
    db = FakeSession([FakeResult(order()), FakeResult(original)])
    with pytest.raises(HTTPException) as exc:
        if command_kind == "post":
            await service.post_sales_adjustment(db, 1, body, SimpleNamespace(id=4))
        else:
            await service.reverse_adjustment(db, 1, 9, body, SimpleNamespace(id=4))
    assert exc.value.status_code == 409
    assert exc.value.detail == "SALES_OPERATION_CONFLICT"
    assert not db.added

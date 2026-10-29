from datetime import date, datetime, timezone

import pytest
from app.modules.orders.admin_router import list_orders_admin
from fastapi import HTTPException

from .conftest import FakeResult, FakeSession, make_user


async def test_order_list_end_date_is_next_day_exclusive_utc():
    db = FakeSession([FakeResult(0), FakeResult(rows=[])])
    await list_orders_admin(
        db,
        make_user(role="admin"),
        page=1,
        limit=10,
        status=None,
        buyer_id=None,
        order_number=None,
        search=None,
        date_from=date(2026, 10, 29),
        date_to=date(2026, 10, 29),
        sort="-created_at",
    )
    query = db.statements[-1]
    params = query.compile().params
    assert params["created_at_1"] == datetime(2026, 10, 29, tzinfo=timezone.utc)
    assert params["created_at_2"] == datetime(2026, 10, 30, tzinfo=timezone.utc)
    assert "orders.created_at < " in str(query)


async def test_order_list_rejects_reversed_dates():
    with pytest.raises(HTTPException) as exc:
        await list_orders_admin(
            FakeSession([]),
            make_user(role="admin"),
            page=1,
            limit=10,
            status=None,
            buyer_id=None,
            order_number=None,
            search=None,
            date_from=date(2026, 10, 30),
            date_to=date(2026, 10, 29),
            sort="-created_at",
        )
    assert exc.value.status_code == 422


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("  ＲＥＴＡＩＬ  ", ("ＲＥＴＡＩＬ", "retail")),
        (" Tamil தமிழ் ", ("Tamil தமிழ்", "tamil தமிழ்")),
        ("සිංහල", ("සිංහල", "සිංහල")),
        ("   ", (None, None)),
        (None, (None, None)),
    ],
)
def test_business_type_normalization(raw, expected):
    from app.modules.buyers.sales_assignment import normalize_business_type

    assert normalize_business_type(raw) == expected


async def test_buyer_assignment_versions_audit_and_current_version_noop(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.modules.buyers import sales_assignment as service
    from app.modules.buyers.models import User
    from app.platform.observability.audit import AuditEvent

    monkeypatch.setattr(service, "authorize_sales_write", AsyncMock())
    buyer = User(id=1, role="buyer", sales_owner_id=None, sales_assignment_version=1)
    owner = User(id=2, role="catalog_staff", status="active", auth_user_id="linked")
    db = FakeSession([FakeResult(owner)], users=[buyer])
    body = service.SalesOwnerUpdate(
        sales_owner_id=2, expected_version=1, reason="Assign buyer future orders"
    )
    await service.change_buyer_sales_owner(db, 1, body, SimpleNamespace(id=3))
    assert buyer.sales_owner_id == 2
    assert buyer.sales_assignment_version == 2
    assert len([row for row in db.added if isinstance(row, AuditEvent)]) == 1
    with pytest.raises(HTTPException) as exc:
        await service.change_buyer_sales_owner(db, 1, body, SimpleNamespace(id=3))
    assert exc.value.status_code == 409
    db.results.append(FakeResult(owner))
    await service.change_buyer_sales_owner(
        db, 1, body.model_copy(update={"expected_version": 2}), SimpleNamespace(id=3)
    )
    assert len(db.added) == 1


@pytest.mark.parametrize(
    "status",
    ["submitted", "approved", "processing", "dispatched", "delivered", "cancelled", "rejected"],
)
async def test_order_attribution_freeze_by_state(monkeypatch, status):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.modules.orders import sales_attribution as service
    from app.modules.orders.models import Order
    from app.modules.orders.sales_schemas import SalesAttributionUpdate

    monkeypatch.setattr(service, "authorize_sales_write", AsyncMock())
    monkeypatch.setattr(service, "require_sales_owner", AsyncMock())
    order = Order(
        id=1,
        status=status,
        sales_owner_id=2,
        sales_attribution_version=1,
        sales_attribution_source="buyer_default",
    )
    db = FakeSession([FakeResult(order)])
    body = SalesAttributionUpdate(
        sales_owner_id=None, expected_version=1, reason="Clear mistakenly assigned owner"
    )
    if status in {"delivered", "cancelled", "rejected"}:
        with pytest.raises(HTTPException) as exc:
            await service.change_order_sales_attribution(db, 1, body, SimpleNamespace(id=3))
        assert exc.value.detail == "SALES_ATTRIBUTION_LOCKED"
        assert order.sales_owner_id == 2
        assert not db.added
    else:
        await service.change_order_sales_attribution(db, 1, body, SimpleNamespace(id=3))
        assert order.sales_owner_id is None
        assert order.sales_attribution_source == "unassigned"
        assert order.sales_attribution_version == 2
        assert len(db.added) == 1


async def test_inactive_owner_yields_unassigned_snapshot_without_losing_segment():
    from app.modules.buyers.models import User
    from app.modules.buyers.sales_assignment import capture_sales_snapshot

    buyer = User(
        id=1, role="buyer", sales_owner_id=2, sales_assignment_version=1, business_type="  Retail  "
    )
    owner = User(id=2, role="admin", status="suspended", auth_user_id="linked")
    db = FakeSession([FakeResult(owner)], users=[buyer])
    snapshot = await capture_sales_snapshot(db, 1)
    assert snapshot == {
        "sales_owner_id": None,
        "sales_attribution_source": "unassigned",
        "sales_attribution_version": 1,
        "business_type_snapshot": "Retail",
        "business_type_key": "retail",
    }
    assert buyer.sales_owner_id == 2


async def test_support_sales_write_is_explicitly_denied_before_domain_access():
    from types import SimpleNamespace

    from app.modules.buyers.sales_assignment import authorize_sales_write

    db = FakeSession([])
    db.info["request_identity"] = {"support_session_id": "test-support-session"}
    with pytest.raises(HTTPException) as exc:
        await authorize_sales_write(db, SimpleNamespace(id=1), "sales.attribution.manage")
    assert exc.value.status_code == 403
    assert exc.value.detail == "SUPPORT_REPORTING_ACTION_FORBIDDEN"
    assert not db.statements

"""Opt-in low-stock threshold validation and transactional crossing projection."""

from types import SimpleNamespace

import pytest
from app.modules.inventory.low_stock_models import LowStockAlertDelivery, LowStockEpisode
from app.modules.inventory.low_stock_router import (
    LowStockSettingsUpdate,
    get_low_stock_alert_settings,
    update_low_stock_alert_settings,
)
from app.modules.inventory.low_stock_service import record_low_stock_crossings
from fastapi import HTTPException
from pydantic import ValidationError


class ScalarRows:
    def __init__(self, values):
        self.values = values

    def all(self):
        return self.values


class CrossingSession:
    def __init__(self, *, config=SimpleNamespace(id=1), recipient_ids=(11, 12)):
        self.config = config
        self.recipient_ids = list(recipient_ids)
        self.added = []
        self.next_episode_id = 1
        self.scalar_calls = 0
        self.scalars_calls = 0

    async def scalar(self, _statement):
        self.scalar_calls += 1
        return self.config

    async def scalars(self, _statement):
        self.scalars_calls += 1
        return ScalarRows(self.recipient_ids)

    def add(self, value):
        self.added.append(value)

    def add_all(self, values):
        self.added.extend(values)

    async def flush(self):
        for value in self.added:
            if isinstance(value, LowStockEpisode) and value.id is None:
                value.id = self.next_episode_id
                self.next_episode_id += 1


class SettingsSession:
    def __init__(self, *, config, execute_rows=(), scalar_rows=()):
        self.config = config
        self.execute_rows = list(execute_rows)
        self.scalar_rows = list(scalar_rows)
        self.statements = []
        self.scalar_calls = 0
        self.scalars_calls = 0

    async def get(self, _model, _key):
        return self.config

    async def execute(self, statement):
        self.statements.append(statement)
        return ScalarRows(self.execute_rows.pop(0))

    async def scalar(self, _statement):
        self.scalar_calls += 1
        return self.config

    async def scalars(self, _statement):
        self.scalars_calls += 1
        return ScalarRows(self.scalar_rows.pop(0))


def product(
    product_id,
    *,
    threshold,
    available_after,
    active=True,
    initialized=True,
    unit="each",
    unit_version=1,
):
    return SimpleNamespace(
        id=product_id,
        low_stock_threshold=threshold,
        available_stock=available_after,
        active=active,
        inventory_initialized=initialized,
        inventory_unit_version=unit_version,
        name=f"Product {product_id}",
        custom_unit_label=None,
        price_unit=unit,
    )


@pytest.mark.parametrize(
    "payload",
    [
        {"expectedVersion": 1, "recipientIds": []},
        {"expectedVersion": 1, "recipientIds": ["1", "9223372036854775807"]},
    ],
)
def test_low_stock_settings_accept_empty_or_canonical_bigint_recipient_ids(payload):
    update = LowStockSettingsUpdate.model_validate(payload)
    assert update.expected_version == 1


@pytest.mark.parametrize(
    "payload",
    [
        {"expectedVersion": True, "recipientIds": []},
        {"expectedVersion": 0, "recipientIds": []},
        {"expectedVersion": 1, "recipientIds": [1]},
        {"expectedVersion": 1, "recipientIds": ["0"]},
        {"expectedVersion": 1, "recipientIds": ["01"]},
        {"expectedVersion": 1, "recipientIds": ["9223372036854775808"]},
        {"expectedVersion": 1, "recipientIds": ["12", "12"]},
        {"expectedVersion": 1, "recipientIds": [], "unexpected": True},
    ],
)
def test_low_stock_settings_reject_invalid_recipient_ids_and_versions(payload):
    with pytest.raises(ValidationError):
        LowStockSettingsUpdate.model_validate(payload)


def test_low_stock_settings_openapi_documents_capability_and_domain_responses():
    from app.main import app

    operations = app.openapi()["paths"]["/api/v1/admin/inventory/low-stock-alerts"]
    for method in ("get", "put"):
        description = operations[method]["description"]
        assert "inventory.alerts.manage" in description
        assert "catalog.read" in description
        assert "support sessions are denied" in description

    assert {"403", "503"} <= set(operations["get"]["responses"])
    assert {"403", "409", "422", "503"} <= set(operations["put"]["responses"])


@pytest.mark.asyncio
async def test_settings_read_is_bounded_and_escapes_literal_search():
    config = SimpleNamespace(version=7)
    selected = SimpleNamespace(
        id=11, contact_name=None, role="admin", status="active", eligible=True
    )
    eligible = [
        SimpleNamespace(
            id=20 + index,
            contact_name=f"Staff {index}",
            role="catalog_staff",
            status="active",
            eligible=True,
        )
        for index in range(101)
    ]
    db = SettingsSession(config=config, execute_rows=[[selected], eligible])

    result = await get_low_stock_alert_settings(db, object(), search="  Staff%_  ")

    assert result.version == 7
    assert result.selected_recipients[0].display_name == "Staff account 11"
    assert len(result.eligible_recipients) == 100
    assert result.eligible_truncated is True
    compiled = db.statements[1].compile()
    assert "%Staff\\%\\_%" in compiled.params.values()


@pytest.mark.asyncio
async def test_settings_update_noop_reuses_current_snapshot_and_stale_version_conflicts():
    config = SimpleNamespace(version=4)
    current = SimpleNamespace(recipient_id=11)
    selected = SimpleNamespace(
        id=11, contact_name="Ada", role="admin", status="active", eligible=True
    )
    db = SettingsSession(
        config=config,
        execute_rows=[[selected], [selected]],
        scalar_rows=[[11], [current]],
    )

    result = await update_low_stock_alert_settings(
        LowStockSettingsUpdate.model_validate({"expectedVersion": 4, "recipientIds": ["11"]}),
        None,
        db,
        SimpleNamespace(id=8),
    )

    assert result.version == 4
    assert db.scalar_calls == 1
    assert db.scalars_calls == 2

    stale_db = SettingsSession(config=SimpleNamespace(version=5))
    with pytest.raises(HTTPException) as error:
        await update_low_stock_alert_settings(
            LowStockSettingsUpdate.model_validate({"expectedVersion": 4, "recipientIds": []}),
            None,
            stale_db,
            SimpleNamespace(id=8),
        )
    assert error.value.status_code == 409
    assert stale_db.scalars_calls == 0


@pytest.mark.asyncio
async def test_crossing_projection_records_only_new_downward_crossings_and_snapshots_recipients():
    products = {
        1: product(1, threshold=4, available_after=4, unit="10pc"),
        2: product(2, threshold=0, available_after=0),
        3: product(3, threshold=4, available_after=3),
        4: product(4, threshold=None, available_after=0),
        5: product(5, threshold=4, available_after=4, active=False),
        6: product(6, threshold=4, available_after=4, initialized=False),
    }
    before = {1: 5, 2: 1, 3: 4, 4: 10, 5: 10, 6: 10}
    session = CrossingSession(recipient_ids=(11, 12))

    count = await record_low_stock_crossings(
        session,
        command_id=81,
        products=products,
        available_before=before,
        tracking_enabled=True,
        command_kind="adjustment",
    )

    episodes = [row for row in session.added if isinstance(row, LowStockEpisode)]
    deliveries = [row for row in session.added if isinstance(row, LowStockAlertDelivery)]
    assert count == 2
    assert [(row.product_id, row.available_before, row.available_after) for row in episodes] == [
        (1, 5, 4),
        (2, 1, 0),
    ]
    assert episodes[0].threshold == 4
    assert episodes[0].unit_label_snapshot == "10pc"
    assert {row.episode_id for row in deliveries} == {1, 2}
    assert {row.recipient_id for row in deliveries} == {11, 12}
    assert session.scalar_calls == 1
    assert session.scalars_calls == 1


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "tracking_enabled,command_kind",
    [(False, "adjustment"), (True, "opening")],
)
async def test_disabled_inventory_and_initial_opening_do_not_create_alerts(
    tracking_enabled, command_kind
):
    session = CrossingSession()
    count = await record_low_stock_crossings(
        session,
        command_id=81,
        products={1: product(1, threshold=0, available_after=0)},
        available_before={1: 1},
        tracking_enabled=tracking_enabled,
        command_kind=command_kind,
    )
    assert count == 0
    assert session.added == []
    assert session.scalar_calls == session.scalars_calls == 0


@pytest.mark.asyncio
async def test_crossing_without_selected_recipients_retains_episode_but_stages_no_delivery():
    session = CrossingSession(recipient_ids=())
    count = await record_low_stock_crossings(
        session,
        command_id=81,
        products={1: product(1, threshold=2, available_after=2)},
        available_before={1: 3},
        tracking_enabled=True,
        command_kind="adjustment",
    )
    assert count == 1
    assert len([row for row in session.added if isinstance(row, LowStockEpisode)]) == 1
    assert not [row for row in session.added if isinstance(row, LowStockAlertDelivery)]


@pytest.mark.asyncio
async def test_crossing_fails_the_enclosing_inventory_transaction_if_settings_row_is_missing():
    session = CrossingSession(config=None)
    with pytest.raises(RuntimeError, match="configuration is missing"):
        await record_low_stock_crossings(
            session,
            command_id=81,
            products={1: product(1, threshold=2, available_after=2)},
            available_before={1: 3},
            tracking_enabled=True,
            command_kind="adjustment",
        )

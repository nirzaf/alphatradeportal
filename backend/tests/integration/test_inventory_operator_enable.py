"""Real PostgreSQL checks for enable/audit atomicity, without claiming a host fence."""

import asyncio
import json

import pytest
from app.platform.database.database import engine
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests import test_recovery_controlled_release as operator_fixture

pytestmark = pytest.mark.integration


@pytest.mark.asyncio
@pytest.mark.parametrize("audit_failure", [False, True])
async def test_enable_sql_is_atomic_and_replays_without_duplicate_audit(
    monkeypatch, tmp_path, audit_failure
):
    operator = operator_fixture.operator.__wrapped__(monkeypatch)
    stage = tmp_path / "stage"
    stage.mkdir(mode=0o700)
    manifest = {"opening_plan_sha256": "b" * 64, "deployed_sha": "a" * 40}
    operation = operator.canonical(manifest)
    for phase in ("fenced", "opened", "reconciled"):
        path = stage / f"inventory-{phase}.json"
        path.write_text(json.dumps({"operation_sha256": operation, "phase": phase, "evidence": {}}))
        path.chmod(0o600)
    monkeypatch.setattr(operator, "protected", lambda path, **_kwargs: path)
    monkeypatch.setattr(operator, "assert_inventory_fence", lambda *_args: None)
    monkeypatch.setattr(
        operator,
        "inventory_run_opening",
        lambda *_args: {"status": "reconciled", "plan_hash": manifest["opening_plan_sha256"]},
    )
    async with engine.begin() as connection:
        await connection.execute(
            text("UPDATE system_settings SET value='false'::json WHERE key='enable_inventory'")
        )
        if audit_failure:
            await connection.execute(
                text(
                    "ALTER TABLE audit_events ADD CONSTRAINT test_inventory_audit_failure "
                    "CHECK (event_type <> 'inventory_activation_enabled') NOT VALID"
                )
            )
    loop = asyncio.get_running_loop()

    async def execute(statement):
        async with engine.begin() as connection:
            return (await connection.exec_driver_sql(statement)).scalar()

    def sql(_db, statement):
        return asyncio.run_coroutine_threadsafe(execute(statement), loop).result(timeout=15)

    monkeypatch.setattr(operator, "sql", sql)
    if audit_failure:
        try:
            with pytest.raises(IntegrityError):
                await asyncio.to_thread(operator.inventory_enable, manifest, stage, "isolated")
            async with engine.connect() as connection:
                assert (
                    await connection.scalar(
                        text("SELECT value::text FROM system_settings WHERE key='enable_inventory'")
                    )
                    == "false"
                )
                assert (
                    await connection.scalar(
                        text(
                            "SELECT count(*) FROM audit_events WHERE event_type='inventory_activation_enabled'"
                        )
                    )
                    == 0
                )
        finally:
            async with engine.begin() as connection:
                await connection.execute(
                    text("ALTER TABLE audit_events DROP CONSTRAINT test_inventory_audit_failure")
                )
        return
    first = await asyncio.to_thread(operator.inventory_enable, manifest, stage, "isolated")
    second = await asyncio.to_thread(operator.inventory_enable, manifest, stage, "isolated")
    assert first["replayed"] is False
    assert second["replayed"] is True
    async with engine.connect() as connection:
        assert (
            await connection.scalar(
                text("SELECT value::text FROM system_settings WHERE key='enable_inventory'")
            )
            == "true"
        )
        assert (
            await connection.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='inventory_activation_enabled'"
                )
            )
            == 1
        )
    async with engine.begin() as connection:
        await connection.execute(
            text("UPDATE system_settings SET value='false'::json WHERE key='enable_inventory'")
        )
    with pytest.raises(ValueError, match="enable conflict"):
        await asyncio.to_thread(operator.inventory_enable, manifest, stage, "isolated")
    async with engine.connect() as connection:
        assert (
            await connection.scalar(
                text("SELECT value::text FROM system_settings WHERE key='enable_inventory'")
            )
            == "false"
        )
        assert (
            await connection.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='inventory_activation_enabled'"
                )
            )
            == 1
        )

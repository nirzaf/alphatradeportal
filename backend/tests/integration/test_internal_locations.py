"""T006: real migrated PostgreSQL hierarchy, protected legacy provenance and bounds."""

import importlib.util
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.inventory.location_models import InventoryLocation
from app.modules.inventory.location_schemas import LocationCreate, LocationPatch
from app.platform.database.database import engine
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from .test_access_control import assign_role, install_real_verifier

pytestmark = pytest.mark.integration


def migration():
    path = Path(__file__).parents[2] / "app/migrations/versions/063_inventory_ledger.py"
    spec = importlib.util.spec_from_file_location("location_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def upgrade(connection):
    with Operations.context(MigrationContext.configure(connection)):
        migration().upgrade()


@pytest.fixture(autouse=True)
async def reseed_virtual_locations(reset_database):
    # The integration suite explicitly truncates disposable tables between cases.
    # Restore only migration-owned virtual provenance, never real business bins.
    async with engine.begin() as db:
        await db.run_sync(upgrade)


async def location(db, kind="warehouse", parent=None, code="WAREHOUSE_A", **extra):
    return await db.scalar(
        text("""
        INSERT INTO inventory_locations(kind,parent_id,code,name,active)
        VALUES (:kind,:parent,:code,:name,:active) RETURNING id
        """),
        {
            "kind": kind,
            "parent": parent,
            "code": code,
            "name": "Synthetic location",
            "active": True,
            **extra,
        },
    )


async def chain(db, suffix="A"):
    warehouse = await location(db, code=f"WAREHOUSE_{suffix}")
    zone = await location(db, "zone", warehouse, "ZONE")
    floor = await location(db, "floor", zone, "FLOOR")
    bin_id = await location(db, "bin", floor, "BIN")
    return warehouse, zone, floor, bin_id


async def rejects(db, statement, parameters, code):
    with pytest.raises(DBAPIError) as failure:
        async with db.begin_nested():
            await db.execute(text(statement), parameters)
    assert code in str(failure.value.orig)


async def test_location_schema_rejects_wrong_parent_kind():
    async with engine.begin() as db:
        warehouse, zone, floor, bin_id = await chain(db)
        for kind, parent in [
            ("floor", warehouse),
            ("warehouse", bin_id),
            ("bin", zone),
            ("zone", floor),
            ("zone", None),
            ("bin", 999999),
        ]:
            await rejects(
                db,
                "INSERT INTO inventory_locations(kind,parent_id,code,name) VALUES (:kind,:parent,'INVALID','Synthetic')",
                {"kind": kind, "parent": parent},
                "LOCATION_PARENT_INVALID",
            )
        assert (
            await db.scalar(
                text("SELECT count(*) FROM inventory_locations WHERE NOT is_system_unallocated")
            )
            == 4
        )


async def test_location_code_uniqueness_including_roots():
    async with engine.begin() as db:
        warehouse = await location(db)
        # The wire normalizer uppercases the supplied code before persistence.
        duplicate = LocationCreate(
            operation_id=str(uuid4()), kind="warehouse", code=" warehouse_a ", name="Duplicate"
        )
        assert duplicate.code == "WAREHOUSE_A"
        with pytest.raises(IntegrityError):
            async with db.begin_nested():
                await location(db, code=duplicate.code)
        other = await location(db, code="WAREHOUSE_B")
        await location(db, "zone", warehouse, "REPEATED")
        await location(db, "zone", other, "REPEATED")
        with pytest.raises(IntegrityError):
            async with db.begin_nested():
                await location(db, "zone", warehouse, "REPEATED")
        # Direct SQL cannot bypass the uppercase syntax even though indexes are case-insensitive.
        with pytest.raises(IntegrityError):
            async with db.begin_nested():
                await location(db, code="warehouse_a")


async def test_system_unallocated_chain_is_unique_and_not_physical():
    async with engine.begin() as db:
        rows = (
            (await db.execute(select(InventoryLocation.__table__).order_by(InventoryLocation.id)))
            .mappings()
            .all()
        )
        assert len(rows) == 4
        assert [row["kind"] for row in rows] == ["warehouse", "zone", "floor", "bin"]
        assert rows[0]["parent_id"] is None
        assert [row["parent_id"] for row in rows[1:]] == [row["id"] for row in rows[:-1]]
        assert all(
            row["is_system_unallocated"]
            and row["code"] == "UNALLOCATED"
            and "virtual/legacy" in row["name"]
            for row in rows
        )
        for row in rows:
            await rejects(
                db,
                "UPDATE inventory_locations SET name='Renamed',version=version+1 WHERE id=:id",
                {"id": row["id"]},
                "LOCATION_SYSTEM_PROTECTED",
            )
            await rejects(
                db,
                "DELETE FROM inventory_locations WHERE id=:id",
                {"id": row["id"]},
                "LOCATION_SYSTEM_PROTECTED",
            )
        await rejects(
            db,
            "INSERT INTO inventory_locations(parent_id,kind,code,name) VALUES (:parent,'bin','NEW','Synthetic')",
            {"parent": rows[2]["id"]},
            "LOCATION_SYSTEM_PROTECTED",
        )
        with pytest.raises(IntegrityError):
            async with db.begin_nested():
                await db.execute(
                    text(
                        "INSERT INTO inventory_locations(kind,code,name,is_system_unallocated) VALUES ('warehouse','UNALLOCATED','Virtual duplicate',true)"
                    )
                )


async def test_location_ancestry_code_and_provenance_are_immutable():
    async with engine.begin() as db:
        warehouse, zone, floor, bin_id = await chain(db)
        for assignment in [
            "parent_id=:id",
            "kind='floor'",
            "code='NEW'",
            "is_system_unallocated=true",
            "created_by=999",
            "creation_operation_id=gen_random_uuid()",
        ]:
            await rejects(
                db,
                f"UPDATE inventory_locations SET {assignment},version=version+1 WHERE id=:id",
                {"id": bin_id},
                "LOCATION_IDENTITY_IMMUTABLE",
            )
        await rejects(
            db,
            "UPDATE inventory_locations SET parent_id=:parent,version=version+1 WHERE id=:id",
            {"parent": bin_id, "id": warehouse},
            "LOCATION_IDENTITY_IMMUTABLE",
        )
        assert (
            await db.scalar(
                text("SELECT parent_id FROM inventory_locations WHERE id=:id"), {"id": floor}
            )
            == zone
        )


async def test_location_names_labels_active_and_version_are_bounded():
    async with engine.begin() as db:
        warehouse, _, _, bin_id = await chain(db)
        await db.execute(
            text(
                "UPDATE inventory_locations SET name='Updated bin',localized='{"
                + '"ta":"சோதனை","si":"පරීක්ෂණය"'
                + "}',version=2 WHERE id=:id"
            ),
            {"id": bin_id},
        )
        row = (
            (
                await db.execute(
                    select(InventoryLocation.__table__).where(InventoryLocation.id == bin_id)
                )
            )
            .mappings()
            .one()
        )
        assert row["version"] == 2 and row["localized"]["ta"] == "சோதனை"
        assert row["created_at"].tzinfo and row["updated_at"].tzinfo
        await rejects(
            db,
            "UPDATE inventory_locations SET name='Stale' WHERE id=:id",
            {"id": bin_id},
            "VERSION_CONFLICT",
        )
        for bad in [
            '{"en":"Not allowed"}',
            '{"ta":null}',
            '{"ta":""}',
            "[]",
            '{"si":5}',
            '{"ta":"' + "x" * 121 + '"}',
        ]:
            await rejects(
                db,
                "UPDATE inventory_locations SET localized=CAST(:labels AS jsonb),version=3 WHERE id=:id",
                {"id": bin_id, "labels": bad},
                "INPUT_INVALID",
            )
        await rejects(
            db,
            "UPDATE inventory_locations SET active=false,version=version+1 WHERE id=:id",
            {"id": warehouse},
            "LOCATION_IN_USE",
        )
        lone = await location(db, code="INACTIVE")
        await db.execute(
            text("UPDATE inventory_locations SET active=false,version=2 WHERE id=:id"), {"id": lone}
        )
        await rejects(
            db,
            "INSERT INTO inventory_locations(parent_id,kind,code,name) VALUES (:parent,'zone','CHILD','Synthetic')",
            {"parent": lone},
            "LOCATION_PARENT_INACTIVE",
        )
        await rejects(
            db,
            "UPDATE inventory_locations SET name=E' \\t\\n',version=3 WHERE id=:id",
            {"id": bin_id},
            "location_name",
        )


async def test_location_migration_preserves_counters_and_reupgrade_data():
    async with engine.connect() as db:
        transaction = await db.begin()
        try:
            before = (
                await db.execute(text("SELECT id,stock,reserved_stock FROM products ORDER BY id"))
            ).all()
            await db.run_sync(upgrade)
            assert (
                await db.execute(text("SELECT id,stock,reserved_stock FROM products ORDER BY id"))
            ).all() == before
            warehouse = await location(db, code="PRESERVED")

            def downgrade(connection):
                with Operations.context(MigrationContext.configure(connection)):
                    migration().downgrade()

            # Once T009 adds the complete cutover schema, older counter-only
            # applications are incompatible. Refusal must preserve every fact.
            with pytest.raises(RuntimeError, match="recovery-controlled forward-only"):
                await db.run_sync(downgrade)
            await db.run_sync(upgrade)
            assert (
                await db.scalar(
                    text("SELECT code FROM inventory_locations WHERE id=:id"), {"id": warehouse}
                )
                == "PRESERVED"
            )
            assert (
                await db.scalar(
                    text("SELECT count(*) FROM inventory_locations WHERE is_system_unallocated")
                )
                == 4
            )
        finally:
            await transaction.rollback()


@pytest.mark.parametrize(
    "changes",
    [
        {"parent_id": True},
        {"parent_id": 1},
        {"parent_id": "01"},
        {"parent_id": "0"},
        {"parent_id": "9223372036854775808"},
        {"parent_id": "1.0"},
        {"kind": "shelf"},
        {"name": " \n"},
        {"name": "a\x00b"},
        {"name": "x" * 121},
        {"localized": {"ta": None}},
        {"localized": {"en": "Wrong"}},
        {"localized": {"si": ""}},
        {"is_system_unallocated": True},
        {"operation_id": "BAD"},
    ],
)
async def test_location_create_rejects_invalid_wire_input(changes):
    values = {
        "operation_id": str(uuid4()),
        "kind": "zone",
        "parent_id": "1",
        "code": "ZONE",
        "name": "Synthetic",
    } | changes
    with pytest.raises(ValidationError):
        LocationCreate(**values)


@pytest.mark.parametrize(
    "changes",
    [
        {},
        {"active": None},
        {"active": 1},
        {"name": None},
        {"localized": None},
        {"parent_id": "1"},
        {"code": "NEW"},
        {"kind": "bin"},
        {"expected_version": True},
        {"expected_version": 0},
    ],
)
async def test_location_patch_rejects_empty_immutable_or_unversioned_input(changes):
    with pytest.raises(ValidationError):
        LocationPatch(**({"expected_version": 1} | changes))


LOCATION_URL = "/api/v1/admin/inventory/locations"
ADMIN_AUTH = {"Authorization": "Bearer admin-token"}
MANAGE = ["inventory.read", "inventory.locations.manage"]


def command(**changes):
    return {
        "operation_id": str(uuid4()),
        "kind": "warehouse",
        "code": "HTTP_WAREHOUSE",
        "name": "Synthetic warehouse",
        **changes,
    }


async def test_location_validation_reports_only_allowed_fields(api_client):
    await assign_role(MANAGE)
    for body, fields in [
        (
            command(name="private\x00name", code="invalid code", localized={"ta": "", "si": 12}),
            {"name", "code", "ta", "si"},
        ),
        (command(kind="zone"), {"hierarchy"}),
        (command(kind="section", parent_id="00"), {"hierarchy"}),
    ]:
        response = await api_client.post(LOCATION_URL, headers=ADMIN_AUTH, json=body)
        assert response.status_code == 422, response.text
        payload = response.json()
        assert payload["code"] == "INPUT_INVALID"
        assert {item["field"] for item in payload["data"]["errors"]} == fields
        assert all(set(item) == {"field"} for item in payload["data"]["errors"])
        assert "private" not in response.text and "invalid code" not in response.text


async def test_location_hierarchy_conflicts_preserve_the_existing_tree(api_client):
    await assign_role(MANAGE)
    async with engine.begin() as db:
        warehouse, zone, _, _ = await chain(db)
        archived = await location(db, code="ARCHIVED", active=False)
        system = await db.scalar(
            text(
                "SELECT id FROM inventory_locations WHERE kind='warehouse' AND is_system_unallocated"
            )
        )
    for parent, code in [
        (zone, "LOCATION_PARENT_INVALID"),
        (archived, "LOCATION_PARENT_INACTIVE"),
        (system, "LOCATION_SYSTEM_PROTECTED"),
    ]:
        response = await api_client.post(
            LOCATION_URL,
            headers=ADMIN_AUTH,
            json=command(kind="zone", parent_id=str(parent)),
        )
        assert response.status_code == 409 and response.json()["code"] == code, response.text
    in_use = await api_client.patch(
        f"{LOCATION_URL}/{warehouse}",
        headers=ADMIN_AUTH,
        json={"expected_version": 1, "active": False},
    )
    assert in_use.status_code == 409 and in_use.json()["code"] == "LOCATION_IN_USE", in_use.text
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM inventory_locations WHERE NOT is_system_unallocated")
            )
            == 5
        )
        assert await db.scalar(
            text("SELECT active FROM inventory_locations WHERE id=:id"), {"id": warehouse}
        )


async def test_location_reader_cannot_mutate(api_client):
    await assign_role(["inventory.read"])
    async with engine.begin() as db:
        target = await location(db)
    assert (await api_client.get(LOCATION_URL, headers=ADMIN_AUTH)).status_code == 200
    assert (
        await api_client.post(LOCATION_URL, headers=ADMIN_AUTH, json=command())
    ).status_code == 403
    assert (
        await api_client.patch(
            f"{LOCATION_URL}/{target}",
            headers=ADMIN_AUTH,
            json={"expected_version": 1, "name": "Forbidden"},
        )
    ).status_code == 403
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM inventory_locations WHERE NOT is_system_unallocated")
            )
            == 1
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type LIKE 'inventory_location_%'"
                )
            )
            == 0
        )


async def test_concurrent_same_parent_location_create_one_winner(api_client):
    import asyncio

    await assign_role(MANAGE)
    async with engine.begin() as db:
        parent = await location(db)
    first, second = await asyncio.gather(
        *[
            api_client.post(
                LOCATION_URL,
                headers=ADMIN_AUTH,
                json=command(kind="zone", parent_id=str(parent), code="SAME_CODE"),
            )
            for _ in range(2)
        ]
    )
    assert sorted([first.status_code, second.status_code]) == [200, 409], [first.text, second.text]
    conflict = first if first.status_code == 409 else second
    assert conflict.json()["code"] == "LOCATION_CODE_EXISTS"
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM inventory_locations WHERE parent_id=:parent"),
                {"parent": parent},
            )
            == 1
        )
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='inventory_location_created'"
                )
            )
            == 1
        )


async def test_location_create_replay_is_actor_bound_and_immutable_after_patch(api_client):
    import asyncio

    await assign_role(MANAGE)
    body = command(localized={"ta": "கிடங்கு"})
    first, same = await asyncio.gather(
        *[api_client.post(LOCATION_URL, headers=ADMIN_AUTH, json=body) for _ in range(2)]
    )
    assert first.status_code == same.status_code == 200, [first.text, same.text]
    assert first.json()["id"] == same.json()["id"]
    assert {first.json()["replayed"], same.json()["replayed"]} == {True, False}
    target = first.json()["id"]
    patched = await api_client.patch(
        f"{LOCATION_URL}/{target}",
        headers=ADMIN_AUTH,
        json={"expected_version": 1, "name": "Updated warehouse"},
    )
    assert patched.status_code == 200 and patched.json()["version"] == 2, patched.text
    replay = await api_client.post(LOCATION_URL, headers=ADMIN_AUTH, json=body)
    assert replay.json() == {**first.json(), "replayed": True}, replay.text
    for changed, auth in [
        (dict(body, name="Different semantic request"), ADMIN_AUTH),
        (body, {"Authorization": "Bearer super-token"}),
    ]:
        conflict = await api_client.post(LOCATION_URL, headers=auth, json=changed)
        assert conflict.status_code == 409 and conflict.json()["code"] == "OPERATION_CONFLICT", (
            conflict.text
        )
    await assign_role(["inventory.read"])
    assert (await api_client.post(LOCATION_URL, headers=ADMIN_AUTH, json=body)).status_code == 403
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='inventory_location_created'"
                )
            )
            == 1
        )


async def test_location_stale_patch_and_system_patch_have_no_effect(api_client):
    await assign_role(MANAGE)
    created = await api_client.post(LOCATION_URL, headers=ADMIN_AUTH, json=command())
    assert created.status_code == 200, created.text
    target = created.json()["id"]
    async with engine.connect() as db:
        system = await db.scalar(
            text("SELECT id FROM inventory_locations WHERE kind='bin' AND is_system_unallocated")
        )
    assert (
        await api_client.patch(
            f"{LOCATION_URL}/{target}",
            headers=ADMIN_AUTH,
            json={"expected_version": 1, "name": "New label"},
        )
    ).status_code == 200
    stale = await api_client.patch(
        f"{LOCATION_URL}/{target}",
        headers=ADMIN_AUTH,
        json={"expected_version": 1, "active": False},
    )
    assert stale.status_code == 409 and stale.json()["code"] == "VERSION_CONFLICT", stale.text
    protected = await api_client.patch(
        f"{LOCATION_URL}/{system}",
        headers=ADMIN_AUTH,
        json={"expected_version": 1, "active": False},
    )
    assert (
        protected.status_code == 409 and protected.json()["code"] == "LOCATION_SYSTEM_PROTECTED"
    ), protected.text
    invalid = await api_client.patch(
        f"{LOCATION_URL}/{target}",
        headers=ADMIN_AUTH,
        json={"expected_version": 2, "parent_id": "1", "name": "Private invalid label"},
    )
    assert invalid.status_code == 422 and "Private invalid label" not in invalid.text
    assert "errors" not in (invalid.json().get("data") or {})
    invalid_label = await api_client.patch(
        f"{LOCATION_URL}/{target}",
        headers=ADMIN_AUTH,
        json={"expected_version": 2, "localized": {"si": " "}},
    )
    assert invalid_label.status_code == 422, invalid_label.text
    assert invalid_label.json()["data"]["errors"] == [{"field": "si"}]
    async with engine.connect() as db:
        row = (
            await db.execute(
                text("SELECT name,version,active FROM inventory_locations WHERE id=:id"),
                {"id": int(target)},
            )
        ).one()
        assert tuple(row) == ("New label", 2, True)


async def test_location_lists_are_scoped_paginated_literal_and_batched(api_client):
    from sqlalchemy import event

    await assign_role(MANAGE)
    async with engine.begin() as db:
        warehouse, zone, floor, bin_id = await chain(db)
        for i in range(25):
            await location(db, "bin", floor, f"BIN_{i:02}")
        await location(db, "bin", floor, "PERCENT", name="A literal %_ label")
    statements = []

    def observe(_conn, _cursor, statement, _params, _context, _many):
        statements.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", observe)
    try:
        query_counts = []
        for limit in (1, 25):
            statements.clear()
            response = await api_client.get(
                LOCATION_URL, headers=ADMIN_AUTH, params={"parent_id": str(floor), "limit": limit}
            )
            assert response.status_code == 200, response.text
            result = response.json()
            assert result["total_count"] == 27 and len(result["rows"]) == limit
            assert all(
                row["parent_id"] == str(floor) and row["path"] == ["Synthetic location"] * 4
                for row in result["rows"]
            )
            assert "no-store" in response.headers["cache-control"]
            query_counts.append(len(statements))
        assert query_counts[0] == query_counts[1]
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", observe)
    result = await api_client.get(
        LOCATION_URL, headers=ADMIN_AUTH, params={"parent_id": str(floor), "search": "%_"}
    )
    assert result.json()["total_count"] == 1, result.text
    roots = await api_client.get(LOCATION_URL, headers=ADMIN_AUTH)
    assert all(row["parent_id"] is None for row in roots.json()["rows"])
    for params in [{"parent_id": "01"}, {"page": "0"}, {"limit": "101"}, {"search": "x" * 121}]:
        invalid = await api_client.get(LOCATION_URL, headers=ADMIN_AUTH, params=params)
        assert invalid.status_code == 422 and invalid.json()["code"] == "INPUT_INVALID", (
            invalid.text
        )
    archived = await api_client.patch(
        f"{LOCATION_URL}/{bin_id}",
        headers=ADMIN_AUTH,
        json={"expected_version": 1, "active": False},
    )
    assert archived.status_code == 200, archived.text
    normal = await api_client.get(
        LOCATION_URL, headers=ADMIN_AUTH, params={"parent_id": str(floor)}
    )
    inclusive = await api_client.get(
        LOCATION_URL,
        headers=ADMIN_AUTH,
        params={"parent_id": str(floor), "include_inactive": "true"},
    )
    assert normal.json()["total_count"] == 26 and inclusive.json()["total_count"] == 27


async def test_location_audit_failure_rolls_back_create(api_client, monkeypatch):
    from app.modules.inventory import location_service

    await assign_role(MANAGE)
    body = command()

    async def fail(*args, **kwargs):
        raise RuntimeError("Synthetic audit failure")

    with monkeypatch.context() as patch:
        patch.setattr(location_service, "record_event", fail)
        result = await api_client.post(LOCATION_URL, headers=ADMIN_AUTH, json=body)
        assert result.status_code == 500
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text("SELECT count(*) FROM inventory_locations WHERE NOT is_system_unallocated")
            )
            == 0
        )
    retry = await api_client.post(LOCATION_URL, headers=ADMIN_AUTH, json=body)
    assert retry.status_code == 200 and retry.json()["replayed"] is False, retry.text


async def test_deliberately_granted_catalog_staff_can_manage_locations(api_client, monkeypatch):
    token = install_real_verifier(monkeypatch)
    async with engine.begin() as db:
        # Match persona/template atomically rather than constructing invalid policy.
        await db.execute(
            text(
                "UPDATE portal_users SET role='catalog_staff',access_role_id=(SELECT id FROM access_roles WHERE key='system_catalog_staff') WHERE auth_user_id='integration-admin'"
            )
        )
    await assign_role(MANAGE, base="catalog_staff")
    auth = {
        "Authorization": "Bearer "
        + token("integration-admin", "integration-admin-session", role="catalog_staff", mfa=True)
    }
    result = await api_client.post(LOCATION_URL, headers=auth, json=command())
    assert result.status_code == 200, result.text
    assert (await api_client.get(LOCATION_URL, headers=auth)).status_code == 200
    async with engine.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='integration-admin-session'"))
    denied = await api_client.post(LOCATION_URL, headers=auth, json=command(code="AFTER_LOGOUT"))
    assert denied.status_code == 401, denied.text


async def test_location_support_can_read_but_cannot_create_or_patch(api_client, monkeypatch):
    import json

    await assign_role(MANAGE)
    token = install_real_verifier(monkeypatch)
    grant = str(uuid4())
    async with engine.begin() as db:
        target = await location(db)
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
    assert (await api_client.get(LOCATION_URL, headers=auth)).status_code == 200
    assert (await api_client.post(LOCATION_URL, headers=auth, json=command())).status_code == 403
    assert (
        await api_client.patch(
            f"{LOCATION_URL}/{target}", headers=auth, json={"expected_version": 1, "active": False}
        )
    ).status_code == 403


async def test_location_archive_serializes_with_descendant_create(api_client):
    import asyncio

    await assign_role(MANAGE)
    async with engine.begin() as db:
        parent = await location(db)
    create, archive = await asyncio.gather(
        api_client.post(
            LOCATION_URL,
            headers=ADMIN_AUTH,
            json=command(kind="zone", parent_id=str(parent), code="RACING_ZONE"),
        ),
        api_client.patch(
            f"{LOCATION_URL}/{parent}",
            headers=ADMIN_AUTH,
            json={"expected_version": 1, "active": False},
        ),
    )
    assert sorted([create.status_code, archive.status_code]) == [200, 409], [
        create.text,
        archive.text,
    ]
    async with engine.connect() as db:
        children = await db.scalar(
            text("SELECT count(*) FROM inventory_locations WHERE parent_id=:parent"),
            {"parent": parent},
        )
        active = await db.scalar(
            text("SELECT active FROM inventory_locations WHERE id=:parent"), {"parent": parent}
        )
        assert not children or active


async def test_location_lost_response_retries_the_committed_creation_once():
    from app.main import app
    from httpx import ASGITransport, AsyncBaseTransport, AsyncClient, ReadError

    await assign_role(MANAGE)

    class LoseResponse(AsyncBaseTransport):
        def __init__(self):
            self.transport = ASGITransport(app=app, raise_app_exceptions=False)
            self.lost = False

        async def handle_async_request(self, request):
            response = await self.transport.handle_async_request(request)
            if not self.lost and request.method == "POST" and response.status_code == 200:
                await response.aread()
                self.lost = True
                raise ReadError("Synthetic response lost after server commit")
            return response

    body = command()
    async with AsyncClient(
        transport=LoseResponse(), base_url="http://integration.test", headers=ADMIN_AUTH
    ) as client:
        with pytest.raises(ReadError):
            await client.post(LOCATION_URL, json=body)
        async with engine.connect() as db:
            committed = await db.scalar(
                text("SELECT id FROM inventory_locations WHERE creation_operation_id=:operation"),
                {"operation": UUID(body["operation_id"])},
            )
            assert committed is not None
        retried = await client.post(LOCATION_URL, json=body)
        assert (
            retried.status_code == 200
            and retried.json()["id"] == str(committed)
            and retried.json()["replayed"] is True
        ), retried.text
    async with engine.connect() as db:
        assert (
            await db.scalar(
                text(
                    "SELECT count(*) FROM audit_events WHERE event_type='inventory_location_created'"
                )
            )
            == 1
        )


async def test_empty_location_deep_link_retains_bounded_parent_context(api_client):
    await assign_role(["inventory.read"])
    async with engine.begin() as db:
        warehouse, zone, floor, bin_id = await chain(db)
    result = await api_client.get(
        LOCATION_URL, headers=ADMIN_AUTH, params={"parent_id": str(bin_id)}
    )
    assert result.status_code == 200, result.text
    body = result.json()
    assert body["rows"] == [] and body["total_count"] == 0
    assert body["parent"]["kind"] == "bin"
    assert body["parent"]["path_ids"] == [str(i) for i in (warehouse, zone, floor, bin_id)]
    assert len(body["parent"]["path"]) == 4
    missing = await api_client.get(LOCATION_URL, headers=ADMIN_AUTH, params={"parent_id": "999999"})
    assert missing.status_code == 404 and missing.json()["code"] == "RESOURCE_NOT_FOUND"

"""Catalog contracts and races on disposable PostgreSQL; no timing sleeps."""

import asyncio
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from app.modules.catalog import products_router as products
from app.modules.catalog.models import Product, StagedProductUpload
from app.modules.catalog.uploads import claim_uploads, release_pending_uploads
from app.platform.database.database import async_session
from sqlalchemy import select, text

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("ledger_virtual_locations")]
ADMIN = {"Authorization": "Bearer admin-token"}
BUYER = {"Authorization": "Bearer buyer-token"}
BASE = "/api/v1/admin/products"


@pytest.fixture
async def empty_ledger_product(ledger_virtual_locations):
    from app.modules.inventory.bootstrap import initialize_product_inventory, read_opening_products

    async with async_session.begin() as session:
        await session.execute(text("UPDATE products SET stock=0 WHERE id=1"))
    async with async_session.begin() as session:
        opening = (await read_opening_products(session, product_id=1))[0]
        await initialize_product_inventory(session, opening)
    return ledger_virtual_locations


@pytest.fixture
async def sixty_unit_buyer(ledger_virtual_locations, legacy_buyer_session):
    from app.modules.inventory.bootstrap import initialize_product_inventory, read_opening_products

    async with async_session.begin() as session:
        await session.execute(
            text("UPDATE products SET price_unit='60pc', pieces_per_unit=60 WHERE id=1")
        )
    async with async_session.begin() as session:
        opening = (await read_opening_products(session, product_id=1))[0]
        await initialize_product_inventory(session, opening)


async def detail(client):
    response = await client.get(f"{BASE}/1", headers=ADMIN)
    assert response.status_code == 200, response.text
    return response.json()


async def test_patch_product_sku_is_audited_unique_and_available_for_edit(api_client):
    original = await detail(api_client)
    same_sku = await api_client.get(
        f"{BASE}/sku-availability",
        headers=ADMIN,
        params={"sku": original["sku"], "exclude_product_id": original["id"]},
    )
    assert same_sku.status_code == 200 and same_sku.json() == {"available": True}

    changed_sku = f"EDIT-{uuid4().hex[:12].upper()}"
    updated = await api_client.patch(
        f"{BASE}/{original['id']}",
        headers=ADMIN,
        json={"sku": f"  {changed_sku}  ", "expected_updated_at": original["updatedAt"]},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["product"]["sku"] == changed_sku
    async with async_session() as session:
        audit = (
            await session.execute(
                text(
                    "SELECT previous_values, new_values FROM audit_events "
                    "WHERE event_type='product_updated' AND new_values->>'sku'=:sku "
                    "ORDER BY id DESC LIMIT 1"
                ),
                {"sku": changed_sku},
            )
        ).one()
        assert audit.previous_values["sku"] == original["sku"]
        assert audit.new_values["sku"] == changed_sku

    competing = f"OTHER-{uuid4().hex[:12].upper()}"
    created = await api_client.post(
        BASE,
        headers=ADMIN,
        json={
            "sku": competing,
            "name": "Competing product",
            "category": original["category"],
            "price": "1.00",
        },
    )
    assert created.status_code == 201, created.text
    conflict = await api_client.patch(
        f"{BASE}/{original['id']}",
        headers=ADMIN,
        json={"sku": competing, "expected_updated_at": updated.json()["product"]["updatedAt"]},
    )
    assert conflict.status_code == 409 and conflict.json()["code"] == "SKU_ALREADY_EXISTS"
    assert (await detail(api_client))["sku"] == changed_sku

    for invalid_sku in (None, "   "):
        invalid = await api_client.patch(
            f"{BASE}/{original['id']}",
            headers=ADMIN,
            json={
                "sku": invalid_sku,
                "expected_updated_at": updated.json()["product"]["updatedAt"],
            },
        )
        assert invalid.status_code == 422


async def test_patch_sku_unique_index_race_returns_conflict(api_client, monkeypatch):
    original = await detail(api_client)
    raced_sku = f"RACE-{uuid4().hex[:12].upper()}"
    record_event = products.record_audit_event

    async def insert_competing_sku(db, **kwargs):
        if kwargs.get("event_type") == "product_updated":
            async with async_session.begin() as competitor:
                await competitor.execute(
                    text(
                        "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,"
                        "order_increment,minimum_order,active) VALUES "
                        "(:sku,'External winner',:category,'','',1,0,0,1,1,true)"
                    ),
                    {"sku": raced_sku, "category": original["category"]},
                )
        await record_event(db, **kwargs)

    monkeypatch.setattr(products, "record_audit_event", insert_competing_sku)
    response = await api_client.patch(
        f"{BASE}/{original['id']}",
        headers=ADMIN,
        json={"sku": raced_sku, "expected_updated_at": original["updatedAt"]},
    )
    assert response.status_code == 409 and response.json()["code"] == "SKU_ALREADY_EXISTS"
    assert (await detail(api_client))["sku"] == original["sku"]


async def test_edit_contract_precision_nulls_and_image_only_version(api_client):
    original = await detail(api_client)
    missing = await api_client.patch(f"{BASE}/1", headers=ADMIN, json={"name": "Missing token"})
    assert missing.status_code == 428
    for token in ["not-a-date", "2026-10-13T00:00:00", 1791859200]:
        response = await api_client.patch(
            f"{BASE}/1", headers=ADMIN, json={"name": "Invalid token", "expected_updated_at": token}
        )
        assert response.status_code == 422
        assert response.json()["errors"][0]["field"] == "expected_updated_at"
    null = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={"name": None, "expected_updated_at": original["updatedAt"]},
    )
    assert null.status_code == 422 and null.json()["errors"][0]["field"] == "name"
    gallery = [*original["images"], "https://cdn.example.test/new-secondary.jpg"]
    saved = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={"image_urls": gallery, "expected_updated_at": original["updatedAt"]},
    )
    assert saved.status_code == 200, saved.text
    latest = saved.json()["product"]
    assert latest["updatedAt"] != original["updatedAt"]
    assert latest["images"] == gallery
    stale = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={"name": "Overwrite", "expected_updated_at": original["updatedAt"]},
    )
    assert stale.status_code == 409
    assert (await detail(api_client))["name"] == original["name"]
    token_only = await api_client.patch(
        f"{BASE}/1", headers=ADMIN, json={"expected_updated_at": latest["updatedAt"]}
    )
    assert token_only.status_code == 422


async def test_two_editors_with_same_token_have_one_committed_winner(api_client, monkeypatch):
    original = await detail(api_client)
    first_snapshot = asyncio.Event()
    resume = asyncio.Event()
    read = products._get_product_or_404

    async def barrier(db, product_id, *, for_update=False):
        result = await read(db, product_id, for_update=for_update)
        if not for_update and not first_snapshot.is_set():
            first_snapshot.set()
            await asyncio.wait_for(resume.wait(), 10)
        return result

    monkeypatch.setattr(products, "_get_product_or_404", barrier)

    async def edit(name):
        return await api_client.patch(
            f"{BASE}/1",
            headers=ADMIN,
            json={"name": name, "expected_updated_at": original["updatedAt"]},
        )

    first = asyncio.create_task(edit("Editor A"))
    await asyncio.wait_for(first_snapshot.wait(), 10)
    second = asyncio.create_task(edit("Editor B"))
    try:
        async with async_session() as observer:
            for _ in range(200):
                waiting = await observer.scalar(
                    text(
                        "SELECT count(*) FROM pg_locks WHERE database=(SELECT oid FROM pg_database "
                        "WHERE datname=current_database()) AND pid<>pg_backend_pid() "
                        "AND locktype='advisory' AND NOT granted"
                    )
                )
                if waiting:
                    break
                await asyncio.sleep(0.01)
            assert waiting and not second.done()
    finally:
        resume.set()
    responses = await asyncio.wait_for(asyncio.gather(first, second), 20)
    assert sorted(r.status_code for r in responses) == [200, 409], [r.text for r in responses]
    winner = next(r.json()["product"] for r in responses if r.status_code == 200)
    assert (await detail(api_client))["name"] == winner["name"]
    async with async_session() as session:
        assert (
            await session.execute(
                text("SELECT count(*) FROM audit_events WHERE event_type='product_updated'")
            )
        ).scalar_one() == 1


@pytest.mark.usefixtures("ledger_buyer_session")
async def test_catalog_stock_write_cannot_consume_a_live_order_reservation(api_client):
    original = await detail(api_client)
    reserved = await api_client.post(
        "/api/v1/orders",
        headers=BUYER,
        json={"items": [{"product_id": 1, "quantity": 8}]},
    )
    assert reserved.status_code == 200, reserved.text
    original = await detail(api_client)
    response = await api_client.put(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "sku": original["sku"],
            "name": original["name"],
            "category": original["category"],
            "price": "100.00",
            "stock": 5,
            "expected_updated_at": original["updatedAt"],
        },
    )
    assert response.status_code == 409, response.text
    assert response.json()["code"] == "USE_INVENTORY_ADJUSTMENT"
    assert (await detail(api_client))["stock"] == 10
    async with async_session() as session:
        assert await session.scalar(text("SELECT reserved_stock FROM products WHERE id=1")) == 8
        assert (
            await session.scalar(
                text("SELECT sum(quantity) FROM reservation_allocations WHERE product_id=1")
            )
            == 8
        )


async def test_legacy_feed_preserves_commercial_content_and_canonical_bulk_rolls_back(api_client):
    original = await detail(api_client)
    patch = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "old_price": "140.00",
            "badge": "Wholesale",
            "minimum_order": 2,
            "order_increment": 2,
            "max_quantity": 8,
            "featured_rank": 7,
            "localized": {"ta": {"name": "தேநீர்"}},
            "expected_updated_at": original["updatedAt"],
        },
    )
    assert patch.status_code == 200, patch.text
    response = await api_client.put(
        "/api/v1/admin/catalog",
        headers=ADMIN,
        json={
            "products": [
                {
                    "sku": original["sku"],
                    "name": "Feed name",
                    "category": original["category"],
                    "price": "90.00",
                    "description": "",
                    "image_urls": [],
                    "localized": {},
                }
            ]
        },
    )
    assert response.status_code == 200, response.text
    after = await detail(api_client)
    for field in [
        "oldPrice",
        "badge",
        "min",
        "increment",
        "maxQuantity",
        "featuredRank",
        "localized",
        "description",
        "images",
    ]:
        assert after[field] == patch.json()["product"][field], field
    invalid = await api_client.post(
        f"{BASE}/bulk-upsert",
        headers=ADMIN,
        json={
            "products": [
                {
                    "sku": original["sku"],
                    "name": "Must roll back",
                    "category": original["category"],
                    "price": "80.00",
                },
                {"sku": "BAD-CATEGORY", "name": "Invalid", "category": "Missing", "price": "80.00"},
            ]
        },
    )
    assert invalid.status_code == 422, invalid.text
    assert invalid.json()["data"]["errors"][0]["field"] == "products.1.category"
    assert (await detail(api_client))["name"] == "Feed name"


async def test_case_insensitive_category_constraint_maps_concurrent_creates(api_client):
    responses = await asyncio.gather(
        *[
            api_client.post("/api/v1/admin/categories", headers=ADMIN, json={"name": name})
            for name in ["CaseRace", "caserace"]
        ]
    )
    assert sorted(r.status_code for r in responses) == [201, 409], [r.text for r in responses]


async def test_stage_claim_serializes_release_and_retains_original():
    async with async_session.begin() as session:
        session.add(
            StagedProductUpload(
                id="race-upload",
                actor_user_id=2,
                object_key="products/staged/2/race.png",
                public_url="https://cdn.example.test/products/staged/2/race.png",
                mime_type="image/png",
                detected_format="png",
                size_bytes=1,
                status="pending",
                expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
            )
        )
    release_started = asyncio.Event()
    async with async_session() as claimant:
        product = (await claimant.execute(select(Product).where(Product.id == 1))).scalar_one()
        assert await claim_uploads(
            claimant, actor_user_id=2, product=product, upload_ids=["race-upload"]
        )

        async def release():
            async with async_session.begin() as releaser:
                release_started.set()
                return await release_pending_uploads(releaser, 2, ["race-upload"])

        task = asyncio.create_task(release())
        await release_started.wait()
        await claimant.commit()
        assert await asyncio.wait_for(task, 10) == 0
    async with async_session() as session:
        record = await session.get(StagedProductUpload, "race-upload")
        assert record.status == "claimed" and record.product_id == 1


async def test_admin_stock_filter_uses_effective_inventory_and_reservations(api_client):
    async with async_session.begin() as session:
        await session.execute(text("UPDATE products SET reserved_stock=stock WHERE id=1"))
    response = await api_client.get(BASE, headers=ADMIN, params={"in_stock": "true", "limit": "10"})
    assert response.status_code == 200 and response.json()["items"] == []
    async with async_session.begin() as session:
        await session.execute(
            text("UPDATE system_settings SET value='false'::jsonb WHERE key='enable_inventory'")
        )
    response = await api_client.get(BASE, headers=ADMIN, params={"in_stock": "true", "limit": "10"})
    assert response.status_code == 200 and len(response.json()["items"]) == 1
    assert (await api_client.get(BASE, headers=ADMIN, params={"limit": 11})).status_code == 422
    assert (
        await api_client.patch(f"{BASE}/1", headers=BUYER, json={"name": "Denied"})
    ).status_code == 403


@pytest.mark.parametrize("count", [1, 100, 1000, 5000])
async def test_bulk_size_measurement_and_committed_count(
    api_client, count, record_testsuite_property
):
    import json
    import time

    rows = [
        {
            "sku": f"PERF-{index}",
            "name": f"Measured {index}",
            "category": "GENERAL HOUSEHOLDS",
            "price": "12.34",
            "stock": 10,
        }
        for index in range(count)
    ]
    from app.platform.database.database import engine
    from sqlalchemy import event

    metrics = {"statement_count": 0, "lock_statement_ms": 0.0, "peak_pool_checked_out": 0}

    def before_cursor(conn, cursor, statement, parameters, context, executemany):
        context.catalog_started = time.perf_counter()

    def after_cursor(conn, cursor, statement, parameters, context, executemany):
        metrics["statement_count"] += 1
        metrics["peak_pool_checked_out"] = max(
            metrics["peak_pool_checked_out"], engine.pool.checkedout()
        )
        if "FOR UPDATE" in statement.upper():
            metrics["lock_statement_ms"] += (time.perf_counter() - context.catalog_started) * 1000

    event.listen(engine.sync_engine, "before_cursor_execute", before_cursor)
    event.listen(engine.sync_engine, "after_cursor_execute", after_cursor)
    started = time.perf_counter()
    try:
        response = await api_client.post(
            f"{BASE}/bulk-upsert", headers=ADMIN, json={"products": rows}
        )
    finally:
        duration_ms = round((time.perf_counter() - started) * 1000, 2)
        event.remove(engine.sync_engine, "before_cursor_execute", before_cursor)
        event.remove(engine.sync_engine, "after_cursor_execute", after_cursor)
    assert response.status_code == 200, response.text
    assert response.json()["created"] == count
    async with async_session() as session:
        assert (
            await session.execute(text("SELECT count(*) FROM products WHERE sku LIKE 'PERF-%'"))
        ).scalar_one() == count
    # Measured evidence, no arbitrary performance threshold. Visible with pytest -rP.
    record_testsuite_property(f"bulk_{count}_rows", count)
    record_testsuite_property(f"bulk_{count}_duration_ms", duration_ms)
    for metric, value in metrics.items():
        record_testsuite_property(f"bulk_{count}_{metric}", round(value, 2))
    print(
        json.dumps({"catalog_bulk_rows": count, "duration_ms": duration_ms, "outcome": "committed"})
    )


async def test_original_cleanup_is_durable_fenced_and_reference_aware(monkeypatch):
    from app.modules.catalog import image_variants
    from app.modules.catalog.service import sync_product_images
    from app.modules.catalog.uploads import cleanup_expired_uploads
    from app.platform.settings.config import settings
    from fastapi import HTTPException

    key = "products/staged/2/cleanup-proof.png"
    url = f"{settings.rustfs_public_url.rstrip('/')}/{key}"
    async with async_session.begin() as session:
        session.add(
            StagedProductUpload(
                id="cleanup-proof",
                actor_user_id=2,
                object_key=key,
                public_url=url,
                mime_type="image/png",
                detected_format="png",
                size_bytes=1,
                status="claimed",
                product_id=1,
                expires_at=datetime.now(timezone.utc) - timedelta(hours=1),
            )
        )
        await session.execute(text("UPDATE products SET image_url=:url WHERE id=1"), {"url": url})
    async with async_session.begin() as session:
        assert await cleanup_expired_uploads(session) == 0  # legacy primary URL is a live reference
    async with async_session.begin() as session:
        await session.execute(text("UPDATE products SET image_url=NULL WHERE id=1"))
    async with async_session.begin() as session:
        assert await cleanup_expired_uploads(session) == 1
    deletes = []

    async def storage_delete(_function, **kwargs):
        async with async_session() as observer:
            assert (
                await observer.execute(
                    text("SELECT status FROM derived_asset_cleanup_jobs WHERE object_key=:key"),
                    {"key": key},
                )
            ).scalar_one() == "deleting"
            product = (await observer.execute(select(Product).where(Product.id == 1))).scalar_one()
            with pytest.raises(HTTPException, match="INVALID_PRODUCT_UPLOAD"):
                await sync_product_images(observer, product, [url])
        deletes.append(kwargs["Key"])

    monkeypatch.setattr(image_variants, "run_in_threadpool", storage_delete)
    monkeypatch.setattr(
        image_variants, "get_s3_client", lambda: type("Storage", (), {"delete_object": None})()
    )
    assert await image_variants.cleanup_variant_batch() == 1
    assert deletes == [key]
    async with async_session() as session:
        assert (await session.get(StagedProductUpload, "cleanup-proof")).status == "deleted"


@pytest.mark.parametrize("invalid", ["duplicate", "whitespace", "orphan"])
async def test_category_migration_downgrade_and_fail_closed_preflight(monkeypatch, invalid):
    import importlib

    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from app.platform.database.database import engine

    migration = importlib.import_module("app.migrations.versions.049_category_name_case_unique")
    monkeypatch.setattr(migration.context, "is_offline_mode", lambda: False)
    async with engine.connect() as connection:
        transaction = await connection.begin()

        def downgrade(sync):
            monkeypatch.setattr(migration, "op", Operations(MigrationContext.configure(sync)))
            migration.downgrade()

        await connection.run_sync(downgrade)
        if invalid == "duplicate":
            await connection.execute(
                text(
                    "INSERT INTO product_categories (name,sort_order,active) VALUES ('general households',8,true)"
                )
            )
        elif invalid == "whitespace":
            await connection.execute(
                text(
                    "INSERT INTO product_categories (name,sort_order,active) VALUES (' Untidy ',8,true)"
                )
            )
        else:
            await connection.execute(text("UPDATE products SET category='Orphan' WHERE id=1"))

        def upgrade(sync):
            monkeypatch.setattr(migration, "op", Operations(MigrationContext.configure(sync)))
            migration.upgrade()

        with pytest.raises(RuntimeError, match="Resolve"):
            await connection.run_sync(upgrade)
        assert (
            await connection.execute(
                text(
                    "SELECT count(*) FROM pg_indexes WHERE indexname='uq_product_categories_name_lower'"
                )
            )
        ).scalar_one() == 0
        await (
            transaction.rollback()
        )  # PostgreSQL restores original index and fixture data atomically
    async with engine.connect() as connection:
        assert (
            await connection.execute(
                text(
                    "SELECT count(*) FROM pg_indexes WHERE indexname='uq_product_categories_name_lower'"
                )
            )
        ).scalar_one() == 1


@pytest.mark.parametrize("operation", ["rename", "deactivate"])
async def test_bulk_rechecks_category_changed_after_snapshot(api_client, monkeypatch, operation):
    # Prime the normal last-active write before pausing either catalog request.
    # Otherwise the fixture's same actor row serializes authentication itself.
    await detail(api_client)
    if operation == "deactivate":
        archived = await api_client.patch(
            f"{BASE}/1/status",
            headers=ADMIN,
            json={"active": False, "reason": "Category race fixture"},
        )
        assert archived.status_code == 200
    snapshot_read = asyncio.Event()
    resume = asyncio.Event()
    lock = products.lock_product_categories

    async def barrier(db, names):
        snapshot_read.set()
        await asyncio.wait_for(resume.wait(), 10)
        return await lock(db, names)

    monkeypatch.setattr(products, "lock_product_categories", barrier)
    importing = asyncio.create_task(
        api_client.post(
            f"{BASE}/bulk-upsert",
            headers=ADMIN,
            json={
                "products": [
                    {
                        "sku": "CATEGORY-RACE",
                        "name": "Race",
                        "category": "GENERAL HOUSEHOLDS",
                        "price": "1.00",
                    }
                ]
            },
        )
    )
    await asyncio.wait_for(snapshot_read.wait(), 10)
    changed = await api_client.patch(
        "/api/v1/admin/categories/1",
        headers=ADMIN,
        json={"name": "Renamed"} if operation == "rename" else {"active": False},
    )
    assert changed.status_code == 200, changed.text
    resume.set()
    response = await asyncio.wait_for(importing, 10)
    assert response.status_code == 422, response.text
    async with async_session() as session:
        assert (
            await session.execute(text("SELECT count(*) FROM products WHERE sku='CATEGORY-RACE'"))
        ).scalar_one() == 0


async def test_restore_and_category_rename_follow_same_lock_order(api_client, monkeypatch):
    from sqlalchemy.ext.asyncio import AsyncSession

    archived = await api_client.patch(
        f"{BASE}/1/status", headers=ADMIN, json={"active": False, "reason": "Restore race fixture"}
    )
    assert archived.status_code == 200
    category_held = asyncio.Event()
    rename_attempted = asyncio.Event()
    lock = products.lock_product_categories
    execute = AsyncSession.execute

    async def held_category(db, names):
        result = await lock(db, names)
        category_held.set()
        await asyncio.wait_for(rename_attempted.wait(), 10)
        return result

    async def observe_rename(self, statement, *args, **kwargs):
        sql = str(statement)
        if "LOCK TABLE product_categories IN SHARE ROW EXCLUSIVE MODE" in sql:
            rename_attempted.set()
        return await execute(self, statement, *args, **kwargs)

    monkeypatch.setattr(products, "lock_product_categories", held_category)
    monkeypatch.setattr(AsyncSession, "execute", observe_rename)
    restoring = asyncio.create_task(
        api_client.patch(
            f"{BASE}/1/status",
            headers=ADMIN,
            json={"active": True, "expected_updated_at": archived.json()["product"]["updatedAt"]},
        )
    )
    await asyncio.wait_for(category_held.wait(), 10)
    renaming = asyncio.create_task(
        api_client.patch(
            "/api/v1/admin/categories/1", headers=ADMIN, json={"name": "Renamed safely"}
        )
    )
    restored, renamed = await asyncio.wait_for(asyncio.gather(restoring, renaming), 20)
    assert restored.status_code == renamed.status_code == 200, [restored.text, renamed.text]
    result = await detail(api_client)
    assert result["active"] is True and result["category"] == "Renamed safely"


async def test_bulk_new_sku_unique_race_returns_row_conflict_and_rolls_back(
    api_client, monkeypatch
):
    prepared = asyncio.Event()
    resume = asyncio.Event()
    inspect = products.inspect_uploads

    async def barrier(db, **kwargs):
        result = await inspect(db, **kwargs)
        prepared.set()
        await asyncio.wait_for(resume.wait(), 10)
        return result

    monkeypatch.setattr(products, "inspect_uploads", barrier)
    pending = asyncio.create_task(
        api_client.post(
            f"{BASE}/bulk-upsert",
            headers=ADMIN,
            json={
                "products": [
                    {
                        "sku": "BEFORE-RACE",
                        "name": "Earlier row",
                        "category": "GENERAL HOUSEHOLDS",
                        "price": "1.00",
                    },
                    {
                        "sku": "UNIQUE-RACE",
                        "name": "Same SKU",
                        "category": "GENERAL HOUSEHOLDS",
                        "price": "1.00",
                    },
                ]
            },
        )
    )
    await asyncio.wait_for(prepared.wait(), 10)
    try:
        # A non-cooperating external database writer wins after the preflight.
        # The database uniqueness constraint must still roll back the whole batch.
        async with async_session.begin() as session:
            await session.execute(
                text(
                    "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,"
                    "order_increment,minimum_order,active) VALUES "
                    "('UNIQUE-RACE','External winner','GENERAL HOUSEHOLDS','','',1,0,0,1,1,true)"
                )
            )
    finally:
        resume.set()
    failed = await asyncio.wait_for(pending, 20)
    assert failed.status_code == 409, failed.text
    assert failed.json()["code"] == "SKU_ALREADY_EXISTS"
    assert failed.json()["data"]["errors"][0]["row"] == 1
    async with async_session() as session:
        assert (
            await session.execute(text("SELECT count(*) FROM products WHERE sku LIKE 'BEFORE-%'"))
        ).scalar_one() == 0
        assert (
            await session.execute(
                text("SELECT count(*) FROM audit_events WHERE event_type='product_bulk_import'")
            )
        ).scalar_one() == 0


async def test_failed_commit_rolls_back_product_gallery_claim_and_audit(api_client, monkeypatch):
    from app.modules.catalog import transactions
    from sqlalchemy.ext.asyncio import AsyncSession

    original = await detail(api_client)
    async with async_session.begin() as session:
        session.add(
            StagedProductUpload(
                id="commit-failure",
                actor_user_id=2,
                object_key="products/staged/2/commit.png",
                public_url="https://cdn.example.test/products/staged/2/commit.png",
                mime_type="image/png",
                detected_format="png",
                size_bytes=1,
                status="pending",
                expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
            )
        )
    commit = AsyncSession.commit
    events = []

    async def fail_write_commit(self):
        if self.info.get("catalog_completion_events"):
            raise RuntimeError("Forced commit failure")
        return await commit(self)

    monkeypatch.setattr(AsyncSession, "commit", fail_write_commit)
    monkeypatch.setattr(transactions, "log_event", lambda **event: events.append(event))
    response = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "name": "Must not commit",
            "staged_upload_ids": ["commit-failure"],
            "expected_updated_at": original["updatedAt"],
        },
    )
    assert response.status_code == 500
    after = await detail(api_client)
    assert after["name"] == original["name"] and after["images"] == original["images"]
    async with async_session() as session:
        assert (await session.get(StagedProductUpload, "commit-failure")).status == "pending"
        assert (
            await session.execute(
                text("SELECT count(*) FROM audit_events WHERE event_type='product_updated'")
            )
        ).scalar_one() == 0
    assert events == []


async def test_equivalent_offset_full_precision_and_rapid_writes(api_client):
    async with async_session.begin() as session:
        await session.execute(
            text(
                "UPDATE products SET updated_at='2026-10-13T12:00:00.123456Z'::timestamptz WHERE id=1"
            )
        )
    original = await detail(api_client)
    assert ".123456" in original["updatedAt"]
    first = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "name": "Offset equivalent",
            "expected_updated_at": "2026-10-13T15:00:00.123456+03:00",
        },
    )
    assert first.status_code == 200, first.text
    token = first.json()["product"]["updatedAt"]
    second = await api_client.patch(
        f"{BASE}/1", headers=ADMIN, json={"name": "Rapid next write", "expected_updated_at": token}
    )
    assert second.status_code == 200 and second.json()["product"]["updatedAt"] != token
    for rejected in ["2026-10-13T12:00:00.123Z", "2099-10-13T12:00:00Z", token]:
        conflict = await api_client.patch(
            f"{BASE}/1",
            headers=ADMIN,
            json={"name": "Must not overwrite", "expected_updated_at": rejected},
        )
        assert conflict.status_code == 409
    assert (await detail(api_client))["name"] == "Rapid next write"


@pytest.mark.parametrize("invalid", ["thirteenth", "owner", "expired", "claimed"])
async def test_stage_preflight_failure_does_not_mutate_product_or_claim(api_client, invalid):
    original = await detail(api_client)
    async with async_session.begin() as session:
        session.add(
            StagedProductUpload(
                id="preflight-stage",
                actor_user_id=1 if invalid == "owner" else 2,
                object_key="products/staged/2/preflight.png",
                public_url="https://cdn.example.test/products/staged/2/preflight.png",
                mime_type="image/png",
                detected_format="png",
                size_bytes=1,
                status="claimed" if invalid == "claimed" else "pending",
                expires_at=datetime.now(timezone.utc)
                + timedelta(hours=-1 if invalid == "expired" else 1),
            )
        )
    response = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "name": "Must not apply",
            "image_urls": [f"https://cdn.example.test/{index}.png" for index in range(12)]
            if invalid == "thirteenth"
            else original["images"],
            "staged_upload_ids": ["preflight-stage"],
            "expected_updated_at": original["updatedAt"],
        },
    )
    assert response.status_code == 422, response.text
    after = await detail(api_client)
    assert after["name"] == original["name"] and after["images"] == original["images"]
    async with async_session() as session:
        staged = await session.get(StagedProductUpload, "preflight-stage")
        assert staged.status == ("claimed" if invalid == "claimed" else "pending")
        assert (
            await session.execute(
                text("SELECT count(*) FROM audit_events WHERE event_type='product_updated'")
            )
        ).scalar_one() == 0


async def test_tombstoned_responsive_metadata_does_not_protect_unreferenced_bytes(monkeypatch):
    import json

    from app.modules.catalog import image_variants

    key = "products/variants/999/history/320.webp"
    async with async_session.begin() as session:
        await session.execute(
            text(
                "INSERT INTO product_images (product_id,url,position,deleted_at,responsive_sources) VALUES (1,'https://cdn.example.test/history.png',2,now(),CAST(:sources AS jsonb))"
            ),
            {"sources": json.dumps([{"objectKey": key}])},
        )
        await session.execute(
            text(
                "INSERT INTO derived_asset_cleanup_jobs (object_key,object_kind,status,attempts,available_at) VALUES (:key,'derived','pending',0,now())"
            ),
            {"key": key},
        )
    deleted = []

    async def delete(_function, **kwargs):
        deleted.append(kwargs["Key"])

    monkeypatch.setattr(image_variants, "run_in_threadpool", delete)
    monkeypatch.setattr(
        image_variants, "get_s3_client", lambda: type("Storage", (), {"delete_object": None})()
    )
    assert await image_variants.cleanup_variant_batch() == 1
    assert deleted == [key]
    async with async_session() as session:
        assert (
            await session.execute(
                text("SELECT count(*) FROM product_images WHERE deleted_at IS NOT NULL")
            )
        ).scalar_one() == 1


async def test_enqueue_rechecks_archival_after_an_unlocked_route_snapshot(api_client, monkeypatch):
    from app.modules.catalog import image_enhancement

    await detail(api_client)
    snapshot_read = asyncio.Event()
    resume = asyncio.Event()
    enqueue = products.enqueue_product_images

    async def paused_enqueue(*args, **kwargs):
        snapshot_read.set()
        await asyncio.wait_for(resume.wait(), 10)
        return await enqueue(*args, **kwargs)

    async def forbidden_provider(*args, **kwargs):
        raise AssertionError("archived product must not resolve a paid provider")

    monkeypatch.setattr(products, "enqueue_product_images", paused_enqueue)
    monkeypatch.setattr(image_enhancement, "get_values", forbidden_provider)
    request = asyncio.create_task(
        api_client.post(f"{BASE}/1/image-enhancements", headers=ADMIN, json={})
    )
    await asyncio.wait_for(snapshot_read.wait(), 10)
    archived = await api_client.patch(
        f"{BASE}/1/status",
        headers=ADMIN,
        json={"active": False, "reason": "Archive wins the queue race"},
    )
    assert archived.status_code == 200
    resume.set()
    response = await asyncio.wait_for(request, 10)
    assert response.status_code == 200 and response.json()["queued"] == 0, response.text
    async with async_session() as session:
        assert (
            await session.execute(text("SELECT count(*) FROM product_image_jobs"))
        ).scalar_one() == 0


async def test_generated_skus_persist_and_bulk_preserves_explicit_values(api_client):
    payload = {"name": "Generated", "category": "GENERAL HOUSEHOLDS", "price": "15.00"}
    responses = await asyncio.gather(
        *[
            api_client.post(BASE, headers=ADMIN, json={**payload, **variant})
            for variant in [{}, {"sku": ""}, {"sku": "   "}]
        ]
    )
    skus = []
    for response in responses:
        assert response.status_code == 201, response.text
        product = response.json()["product"]
        skus.append(product["sku"])
        persisted = await api_client.get(f"{BASE}/{product['id']}", headers=ADMIN)
        assert persisted.json()["sku"] == product["sku"]
        availability = await api_client.get(
            f"{BASE}/sku-availability", headers=ADMIN, params={"sku": product["sku"]}
        )
        assert availability.json()["available"] is False
    assert len(set(skus)) == 3
    async with async_session() as session:
        targets = (
            (
                await session.execute(
                    text("SELECT target_id FROM audit_events WHERE event_type='product_created'")
                )
            )
            .scalars()
            .all()
        )
        assert set(skus).issubset(set(targets))
    null = await api_client.post(BASE, headers=ADMIN, json={**payload, "sku": None})
    assert null.status_code == 422
    for endpoint in [f"{BASE}/bulk-upsert", "/api/v1/admin/catalog"]:
        response = await api_client.request(
            "PUT" if endpoint.endswith("catalog") else "POST",
            endpoint,
            headers=ADMIN,
            json={"products": [payload, {**payload, "sku": "  AUTO-EXPLICIT  "}]},
        )
        assert response.status_code == 200, response.text


async def test_generated_insert_collision_retains_transaction_and_retries(api_client, monkeypatch):
    from app.modules.catalog import sku as sku_module

    candidates = iter(["FORCED-COLLISION", "FORCED-COLLISION", "ATC-GH-261014-ABCDEF"])
    monkeypatch.setattr(sku_module, "build_sku_candidate", lambda category: next(candidates))
    payload = {"name": "Collision", "category": "GENERAL HOUSEHOLDS", "price": "15.00"}
    initial = await api_client.post(
        BASE, headers=ADMIN, json={**payload, "sku": "FORCED-COLLISION"}
    )
    assert initial.status_code == 201
    # Insert a known colliding candidate; use the real allocator and savepoint.
    async with async_session() as session:
        original = (
            await session.execute(select(Product).where(Product.sku == "FORCED-COLLISION"))
        ).scalar_one()
        product = Product(sku=original.sku, name="Retry", category=original.category, price=15)
        await products._insert_generated_product(session, product, request_id="collision-test")
        await session.commit()
        assert product.sku == "ATC-GH-261014-ABCDEF"


async def test_sixty_character_sku_survives_audited_product_writes(api_client):
    from app.platform.observability.audit import AuditEvent

    sku = "LONG-" + "X" * 55
    payload = {"sku": sku, "name": "Long SKU", "category": "GENERAL HOUSEHOLDS", "price": "15.00"}
    created = await api_client.post(BASE, headers=ADMIN, json=payload)
    assert created.status_code == 201, created.text
    product = created.json()["product"]
    assert product["sku"] == sku
    path = f"{BASE}/{product['id']}"
    updated = await api_client.patch(
        path,
        headers=ADMIN,
        json={"name": "Long SKU updated", "expected_updated_at": product["updatedAt"]},
    )
    assert updated.status_code == 200, updated.text
    replaced = await api_client.put(
        path,
        headers=ADMIN,
        json={**payload, "sku": "", "expected_updated_at": updated.json()["product"]["updatedAt"]},
    )
    assert replaced.status_code == 200, replaced.text
    assert replaced.json()["product"]["sku"] == sku
    archived = await api_client.patch(
        f"{path}/status",
        headers=ADMIN,
        json={"active": False, "reason": "Long SKU audit verification"},
    )
    assert archived.status_code == 200, archived.text
    async with async_session() as session:
        events = (
            (
                await session.execute(
                    select(AuditEvent).where(
                        AuditEvent.target_type == "product",
                        AuditEvent.target_id == str(product["id"]),
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(events) == 4
        assert all(event.new_values["sku"] == sku for event in events)
    too_long = await api_client.post(BASE, headers=ADMIN, json={**payload, "sku": sku + "X"})
    assert too_long.status_code == 422


@pytest.mark.usefixtures("legacy_buyer_session")
async def test_price_unit_edit_requires_review_and_legacy_bulk_preserves_existing_unit(
    api_client, empty_ledger_product
):
    original = await detail(api_client)
    assert original["priceUnit"] == "each"
    changed = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "price_unit": "12pc",
            "price": original["price"],
            "stock": original["stock"],
            "expected_updated_at": original["updatedAt"],
        },
    )
    assert changed.status_code == 200, changed.text
    changed_product = changed.json()["product"]
    assert changed_product["priceUnit"] == "12pc"
    assert changed_product["price"] == original["price"]

    legacy_bulk = await api_client.put(
        "/api/v1/admin/catalog",
        headers=ADMIN,
        json={
            "products": [
                {
                    "sku": changed_product["sku"],
                    "name": "Legacy bulk preserves unit",
                    "category": changed_product["category"],
                    "pack": changed_product["pack"],
                    "price": changed_product["price"],
                    "stock": changed_product["stock"],
                }
            ]
        },
    )
    assert legacy_bulk.status_code == 200, legacy_bulk.text
    assert (await detail(api_client))["priceUnit"] == "12pc"

    receipt = await api_client.post(
        "/api/v1/admin/inventory/receipts",
        headers=ADMIN,
        json={
            "operation_id": str(uuid4()),
            "product_id": "1",
            "location_id": str(empty_ledger_product),
            "quantity": 2,
            "non_sellable": False,
            "expected_balance_version": 0,
            "reason": "Receive stock for unit reservation test",
            "reference": "QA-UNIT-RECEIPT",
        },
    )
    assert receipt.status_code == 200, receipt.text
    reserved = await api_client.post(
        "/api/v1/orders", headers=BUYER, json={"items": [{"product_id": 1, "quantity": 1}]}
    )
    assert reserved.status_code == 200, reserved.text
    latest = await detail(api_client)
    reserved_change = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "price_unit": "24pc",
            "price": latest["price"],
            "stock": latest["stock"],
            "expected_updated_at": latest["updatedAt"],
        },
    )
    assert reserved_change.status_code == 409, reserved_change.text
    assert reserved_change.json()["code"] == "PRICE_UNIT_RESERVED_STOCK"
    assert (await detail(api_client))["priceUnit"] == "12pc"


@pytest.mark.usefixtures("empty_ledger_product")
async def test_extended_price_units_round_trip_and_older_bulk_omissions_preserve_them(api_client):
    original = await detail(api_client)
    changed = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "price_unit": "40pc",
            "price": original["price"],
            "stock": original["stock"],
            "expected_updated_at": original["updatedAt"],
        },
    )
    assert changed.status_code == 200, changed.text
    forty = changed.json()["product"]
    assert forty["priceUnit"] == "40pc"
    assert forty["price"] == original["price"]
    assert forty["stock"] == original["stock"]

    canonical_bulk = await api_client.post(
        f"{BASE}/bulk-upsert",
        headers=ADMIN,
        json={
            "products": [
                {
                    "sku": forty["sku"],
                    "name": "Canonical bulk keeps selected unit",
                    "category": forty["category"],
                    "pack": forty["pack"],
                    "price": forty["price"],
                    "stock": forty["stock"],
                }
            ]
        },
    )
    assert canonical_bulk.status_code == 200, canonical_bulk.text
    assert (await detail(api_client))["priceUnit"] == "40pc"

    legacy_bulk = await api_client.put(
        "/api/v1/admin/catalog",
        headers=ADMIN,
        json={
            "products": [
                {
                    "sku": forty["sku"],
                    "name": "Legacy bulk keeps selected unit",
                    "category": forty["category"],
                    "pack": forty["pack"],
                    "price": forty["price"],
                    "stock": forty["stock"],
                }
            ]
        },
    )
    assert legacy_bulk.status_code == 200, legacy_bulk.text
    latest = await detail(api_client)
    assert latest["priceUnit"] == "40pc"

    for invalid_unit in ("30pc", None):
        invalid = await api_client.patch(
            f"{BASE}/1",
            headers=ADMIN,
            json={
                "price_unit": invalid_unit,
                "price": latest["price"],
                "stock": latest["stock"],
                "expected_updated_at": latest["updatedAt"],
            },
        )
        assert invalid.status_code == 422, invalid.text
        assert (await detail(api_client))["priceUnit"] == "40pc"

    changed_to_sixty = await api_client.patch(
        f"{BASE}/1",
        headers=ADMIN,
        json={
            "price_unit": "60pc",
            "price": latest["price"],
            "stock": latest["stock"],
            "expected_updated_at": latest["updatedAt"],
        },
    )
    assert changed_to_sixty.status_code == 200, changed_to_sixty.text
    sixty = changed_to_sixty.json()["product"]
    assert sixty["priceUnit"] == "60pc"
    assert sixty["price"] == latest["price"]
    assert sixty["stock"] == latest["stock"]


@pytest.mark.usefixtures("sixty_unit_buyer")
async def test_price_unit_checkout_conflict_and_order_snapshot(api_client):
    stale_unit = await api_client.post(
        "/api/v1/orders",
        headers=BUYER,
        json={
            "items": [
                {
                    "product_id": 1,
                    "quantity": 2,
                    "expected_unit_price": "100.00",
                    "expected_price_unit": "40pc",
                }
            ]
        },
    )
    assert stale_unit.status_code == 409
    price_change_error = stale_unit.json()
    assert price_change_error["detail"] == "PRICE_CHANGED"
    assert price_change_error["code"] == "PRICE_CHANGED"
    price_warning = price_change_error["data"]["priceWarnings"][0]
    assert price_warning["expected_price_unit"] == "40pc"
    assert price_warning["current_price_unit"] == "60pc"

    accepted = await api_client.post(
        "/api/v1/orders",
        headers=BUYER,
        json={
            "items": [
                {
                    "product_id": 1,
                    "quantity": 2,
                    "expected_unit_price": "100.00",
                    "expected_price_unit": "60pc",
                }
            ]
        },
    )
    assert accepted.status_code == 200, accepted.text
    body = accepted.json()
    assert body["total"] == "200.00"
    async with async_session() as session:
        item = (
            await session.execute(
                text(
                    "SELECT quantity,unit_price,line_total,price_unit FROM order_items ORDER BY id DESC LIMIT 1"
                )
            )
        ).one()
        reserved = (
            await session.execute(text("SELECT reserved_stock FROM products WHERE id=1"))
        ).scalar_one()
    assert tuple(item) == (2, 100, 200, "60pc")
    assert reserved == 2

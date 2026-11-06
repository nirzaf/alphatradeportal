"""Synthetic restored-copy privacy checks; this is not a production operator."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import importlib
import os
import time
from pathlib import Path
from uuid import UUID, uuid4

import asyncpg
import jwt
import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.analytics import promotion_intents
from app.modules.analytics.promotion_attribution import (
    issue_consent_state_proof,
    observe,
    prepare_consent_intent,
    prepare_observation_intent,
    set_consent,
)
from app.modules.analytics.promotion_intents import (
    InvalidPromotionIntent,
    PromotionIntentUnavailable,
)
from app.platform.database.database import async_session, engine
from app.platform.settings.config import settings
from fastapi import HTTPException
from scripts import recovery_catalog_probe_058_to_074 as catalog
from sqlalchemy import text
from sqlalchemy.engine import make_url

pytestmark = pytest.mark.integration
ATTRIBUTION_TABLES = (
    "promotion_attribution_conversions",
    "promotion_attribution_observations",
    "promotion_attribution_discards",
    "promotion_attribution_consents",
    "promotion_consent_withdrawal_fences",
)


def _parameters():
    if not os.environ.get("REHEARSAL_MARKER"):
        pytest.skip("requires a self-created, isolated synthetic PostgreSQL rehearsal")
    if not Path("/.dockerenv").exists():
        raise RuntimeError("synthetic privacy rehearsal must run inside its isolated container")
    params = catalog.connection_parameters(dict(os.environ))
    url = make_url(os.environ.get("TEST_DATABASE_URL", ""))
    if (
        url.drivername != "postgresql+asyncpg"
        or url.host != params["host"]
        or url.port != params["port"]
        or url.username != params["user"]
        or url.database != params["database"]
        or url.password != params["password"]
        or url.query
        or engine.url != url
    ):
        raise RuntimeError("synthetic privacy rehearsal database identity mismatch")
    return params


async def _guard(db, marker: str):
    params = _parameters()
    identity = (
        await db.execute(
            text("SELECT current_database(),current_user,marker FROM public.rehearsal_074_guard")
        )
    ).one_or_none()
    if (
        identity is None
        or identity[0] != params["database"]
        or identity[1] != params["user"]
        or marker != os.environ["REHEARSAL_MARKER"]
        or identity[2] != marker
    ):
        raise RuntimeError("synthetic privacy rehearsal target was not verified")


async def _simulate_reset(marker: str, *, fail_after: int | None = None):
    """Test-only transaction; never exposed as a restored-copy operator."""
    async with async_session.begin() as db:
        await _guard(db, marker)
        await db.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended('promotion-proof-generation', 0))")
        )
        await db.execute(
            text(
                "LOCK TABLE public.promotion_proof_generation, "
                + ", ".join("public." + table for table in ATTRIBUTION_TABLES)
                + " IN ACCESS EXCLUSIVE MODE"
            )
        )
        generation = await db.scalar(
            text(
                "UPDATE public.promotion_proof_generation SET generation=gen_random_uuid() WHERE id=1 RETURNING generation"
            )
        )
        if not isinstance(generation, UUID):
            raise RuntimeError("promotion proof generation is unavailable")
        for index, table in enumerate(ATTRIBUTION_TABLES, start=1):
            await db.execute(text("DELETE FROM public." + table))
            if fail_after == index:
                raise RuntimeError("synthetic partial failure")
        for table in ATTRIBUTION_TABLES:
            if await db.scalar(text("SELECT count(*) FROM public." + table)) != 0:
                raise RuntimeError("synthetic attribution cleanup was incomplete")
        return generation


async def _snapshot(*, attribution: bool):
    async with async_session() as db:
        await _guard(db, os.environ["REHEARSAL_MARKER"])
        if attribution:
            tables = list(ATTRIBUTION_TABLES)
        else:
            tables = list(
                (
                    await db.execute(
                        text(
                            "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename"
                        )
                    )
                ).scalars()
            )
            tables = [
                table
                for table in tables
                if table not in {*ATTRIBUTION_TABLES, "promotion_proof_generation"}
            ]
        result = {}
        for table in tables:
            if not table.replace("_", "").isalnum():
                raise RuntimeError("unexpected synthetic table name")
            rows = await db.execute(text(f'SELECT row_to_json(t)::text FROM public."{table}" t'))
            result[table] = sorted(rows.scalars().all())
        return result


async def _seed(params):
    connection = await asyncpg.connect(**params)
    try:
        identity = await connection.fetchrow(
            "SELECT current_database(),current_user,marker FROM public.rehearsal_074_guard"
        )
        if (
            identity is None
            or identity[0] != params["database"]
            or identity[1] != params["user"]
            or identity[2] != os.environ["REHEARSAL_MARKER"]
        ):
            raise RuntimeError("synthetic seed target was not verified")
        await catalog.seed(connection)
        await connection.execute(
            "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status) VALUES "
            "('Synthetic fresh buyer','Synthetic','fresh-074@example.test','recovery-074-fresh','buyer','active'),"
            "('Synthetic admin','Synthetic','admin-074@example.test','recovery-074-admin','admin','active')"
        )
        await connection.execute(
            "INSERT INTO auth_users(id,name,email,email_verified) VALUES "
            "('recovery-074-buyer','Synthetic buyer','recovery-074@example.test',true),"
            "('recovery-074-fresh','Synthetic fresh','fresh-074@example.test',true)"
        )
        await connection.execute(
            "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES "
            "('recovery-074-session','recovery-074-buyer','synthetic-session',now()+interval '1 day',now()),"
            "('recovery-074-fresh-session','recovery-074-fresh','synthetic-fresh-session',now()+interval '1 day',now())"
        )
        admin = await connection.fetchval(
            "SELECT id FROM portal_users WHERE auth_user_id='recovery-074-admin'"
        )
        product = await connection.fetchval("SELECT id FROM products WHERE sku='SYNTH-074-A'")
        draft, revision, observation = str(uuid4()), str(uuid4()), uuid4()
        await connection.execute(
            "INSERT INTO promotion_drafts(id,created_by) VALUES($1,$2)", draft, admin
        )
        await connection.execute(
            "INSERT INTO promotion_revisions(id,draft_id,version,operation_id,request_hash,created_by,product_id,"
            "product_name_snapshot,asset_url_snapshot,destination_url,captions_json,campaign_type,audience_criteria,content_hash) "
            "VALUES($1,$2,1,$3,$4,$5,$6,'Synthetic product','/synthetic/image','/synthetic/link','{}'::jsonb,'new_products','{}'::jsonb,$7)",
            revision,
            draft,
            uuid4(),
            "a" * 64,
            admin,
            product,
            "b" * 64,
        )
        await connection.execute(
            "INSERT INTO promotion_decisions(operation_id,request_hash,draft_id,revision_id,actor_id,action,reason) "
            "VALUES($1,$2,$3,$4,$5,'approved','Synthetic approval')",
            uuid4(),
            "c" * 64,
            draft,
            revision,
            admin,
        )
        epoch = await connection.fetchval(
            "INSERT INTO promotion_attribution_consents(subject) VALUES('recovery-074-buyer') RETURNING consent_epoch"
        )
        await connection.execute(
            "INSERT INTO promotion_consent_withdrawal_fences(subject) VALUES('synthetic-withdrawn-subject')"
        )
        await connection.execute(
            "INSERT INTO promotion_attribution_observations(observation_id,subject,revision_id) VALUES($1,'recovery-074-buyer',$2)",
            observation,
            revision,
        )
        await connection.execute(
            "INSERT INTO promotion_attribution_discards(subject,observation_id) VALUES('recovery-074-buyer',$1)",
            uuid4(),
        )
        order_id = await connection.fetchval(
            "SELECT id FROM orders WHERE order_number='SYNTHETIC-074'"
        )
        await connection.execute(
            "INSERT INTO promotion_attribution_conversions(subject,observation_id,revision_id,kind,source_id) "
            "VALUES('recovery-074-buyer',$1,$2,'order',$3)",
            observation,
            revision,
            order_id,
        )
        return revision, epoch
    finally:
        await connection.close()


async def _generation():
    async with async_session() as db:
        await _guard(db, os.environ["REHEARSAL_MARKER"])
        return await db.scalar(
            text("SELECT generation FROM public.promotion_proof_generation WHERE id=1")
        )


async def _restored_fixture_state():
    async with async_session() as db:
        await _guard(db, os.environ["REHEARSAL_MARKER"])
        revision = await db.scalar(
            text(
                "SELECT id FROM promotion_revisions WHERE product_name_snapshot='Synthetic product'"
            )
        )
        epoch = await db.scalar(
            text(
                "SELECT consent_epoch FROM promotion_attribution_consents WHERE subject='recovery-074-buyer'"
            )
        )
        seeded_tables = (*ATTRIBUTION_TABLES, "auth_sessions")
        counts = {
            table: await db.scalar(text(f'SELECT count(*) FROM public."{table}"'))
            for table in seeded_tables
        }
        if (
            revision is None
            or epoch is None
            or any(counts[table] != 1 for table in ATTRIBUTION_TABLES)
        ):
            raise RuntimeError("restored synthetic attribution fixture is incomplete")
        if counts["auth_sessions"] != 2:
            raise RuntimeError("restored synthetic auth-session fixture is incomplete")
        return revision, epoch


async def _wait_for_lock(task, needle: str):
    async with async_session() as db:
        async with asyncio.timeout(5):
            while True:
                waiting = await db.scalar(
                    text("""
                        SELECT EXISTS(SELECT 1 FROM pg_stat_activity
                        WHERE datname=current_database() AND pid<>pg_backend_pid()
                          AND wait_event_type='Lock'
                          AND position(:needle in query)>0)
                    """),
                    {"needle": needle},
                )
                await db.commit()
                if waiting:
                    return
                if task.done():
                    await task
                    pytest.fail("operation completed before the expected advisory lock wait")
                await asyncio.sleep(0.03)


async def test_restored_copy_reset_fences_proofs_and_preserves_business_data():
    params = _parameters()
    marker = os.environ["REHEARSAL_MARKER"]
    if os.environ.get("REHEARSAL_PRESEEDED") == "1":
        revision, epoch = await _restored_fixture_state()
    else:
        revision, epoch = await _seed(params)
    now = int(time.time())
    fresh = {
        "sub": "recovery-074-fresh",
        "session_id": "recovery-074-fresh-session",
        "iat": now,
        "exp": now + 600,
    }
    buyer = {
        "sub": "recovery-074-buyer",
        "session_id": "recovery-074-session",
        "iat": now,
        "exp": now + 600,
    }
    generation_before = await _generation()
    before_business, before_attribution = (
        await _snapshot(attribution=False),
        await _snapshot(attribution=True),
    )
    assert len(before_business["products"]) == 3
    assert all(len(before_attribution[table]) == 1 for table in ATTRIBUTION_TABLES)

    # The GET path remains legal in an actual read-only transaction and does
    # not create Buyer-linked state before a choice.
    async with async_session() as db:
        await db.execute(text("SET TRANSACTION READ ONLY"))
        epoch_before, version_before, state_proof, _ = await issue_consent_state_proof(
            db, fresh["sub"], fresh
        )
        assert epoch_before is None and version_before is None
        await db.commit()
    assert await _generation() == generation_before
    assert await _snapshot(attribution=True) == before_attribution
    async with async_session() as db:
        await db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"))
        with pytest.raises(PromotionIntentUnavailable, match="isolation"):
            await issue_consent_state_proof(db, fresh["sub"], fresh)
    async with async_session.begin() as db:
        grant = await prepare_consent_intent(db, fresh["sub"], True, None, None, state_proof, fresh)
    async with async_session.begin() as db:
        observation_id, observation_proof = await prepare_observation_intent(
            db, buyer["sub"], epoch, revision, 0, buyer
        )

    # The undeployed migration deliberately preserves its generation on its
    # no-op downgrade/re-upgrade path, rather than invalidating ordinary proofs.
    migration = importlib.import_module("app.migrations.versions.074_promotion_attribution")
    async with engine.begin() as connection:

        def reupgrade(sync_connection):
            with Operations.context(MigrationContext.configure(sync_connection)):
                migration.downgrade()
                migration.upgrade()

        await connection.run_sync(reupgrade)
    assert await _generation() == generation_before
    assert await _snapshot(attribution=True) == before_attribution

    legacy_key = hmac.new(
        settings.invoice_signing_secret.strip().encode(),
        b"alphatrade:promotion-intents:v1",
        hashlib.sha256,
    ).digest()
    legacy_proof = jwt.encode(
        {
            "sub": fresh["sub"],
            "session_id": fresh["session_id"],
            "purpose": "consent",
            "context": {"enabled": True, "epoch": None, "version": None},
            "nonce": str(uuid4()),
            "iat": now,
            "exp": now + 900,
        },
        legacy_key,
        algorithm="HS256",
    )
    async with async_session() as db:
        with pytest.raises(InvalidPromotionIntent):
            await promotion_intents.verify_intent(
                db, legacy_proof, fresh["sub"], fresh["session_id"], "consent"
            )

    # Missing metadata never falls back to the legacy key or a predictable version.
    async with async_session() as db:
        await db.execute(text("DELETE FROM public.promotion_proof_generation WHERE id=1"))
        with pytest.raises(PromotionIntentUnavailable):
            await promotion_intents.verify_intent(
                db, grant, fresh["sub"], fresh["session_id"], "consent"
            )
        await db.rollback()
    assert await _generation() == generation_before

    # A TRUNCATE changes the global generation; rolling it back restores it.
    async with async_session() as db:
        await db.execute(text("TRUNCATE public.promotion_proof_generation"))
        assert (
            await db.scalar(
                text("SELECT generation FROM public.promotion_proof_generation WHERE id=1")
            )
            != generation_before
        )
        await db.rollback()
    assert await _generation() == generation_before

    with pytest.raises(RuntimeError, match="target was not verified"):
        await _simulate_reset("wrong-marker")
    with pytest.raises(RuntimeError, match="synthetic partial failure"):
        await _simulate_reset(marker, fail_after=2)
    assert await _generation() == generation_before
    assert await _snapshot(attribution=True) == before_attribution
    assert await _snapshot(attribution=False) == before_business
    async with async_session() as db:
        assert await promotion_intents.verify_intent(
            db, grant, fresh["sub"], fresh["session_id"], "consent"
        )

    # A GET already in progress holds the shared fence until it finishes; reset
    # cannot rotate the generation between its state read and proof issuance.
    async with async_session() as stale_snapshot:
        await stale_snapshot.execute(
            text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        )
        assert await stale_snapshot.scalar(text("SELECT count(*) FROM public.products")) == 3
        async with async_session() as reader:
            await reader.execute(text("SET TRANSACTION READ ONLY"))
            _, _, concurrent_proof, _ = await issue_consent_state_proof(reader, fresh["sub"], fresh)
            pending = asyncio.create_task(_simulate_reset(marker))
            await _wait_for_lock(pending, "pg_advisory_xact_lock(hashtextextended")
            assert not pending.done()
            await reader.commit()
            generation_after = await asyncio.wait_for(pending, timeout=5)
        with pytest.raises(PromotionIntentUnavailable, match="isolation"):
            await promotion_intents.verify_intent(
                stale_snapshot, grant, fresh["sub"], fresh["session_id"], "consent"
            )
    assert generation_after != generation_before
    assert all(not rows for rows in (await _snapshot(attribution=True)).values())
    assert await _snapshot(attribution=False) == before_business

    # The reverse ordering also blocks a GET until the generation transaction
    # commits, so it signs only the post-reset consent state.
    async with async_session() as reset, async_session() as reader:
        await _guard(reset, marker)
        await reset.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended('promotion-proof-generation', 0))")
        )
        await reset.execute(
            text(
                "UPDATE public.promotion_proof_generation SET generation=gen_random_uuid() WHERE id=1"
            )
        )
        pending_read = asyncio.create_task(issue_consent_state_proof(reader, fresh["sub"], fresh))
        await _wait_for_lock(pending_read, "pg_advisory_xact_lock_shared(hashtextextended")
        assert not pending_read.done()
        await reset.commit()
        read_epoch, read_version, after_reset_proof, _ = await asyncio.wait_for(
            pending_read, timeout=5
        )
        assert read_epoch is None and read_version is None
        await reader.commit()
    async with async_session() as db:
        assert await promotion_intents.verify_intent(
            db, after_reset_proof, fresh["sub"], fresh["session_id"], "consent_state"
        ) == {"epoch": None, "version": None}

    refreshed_now = int(time.time())
    refreshed = {**fresh, "iat": refreshed_now, "exp": refreshed_now + 600}
    for old_state in (state_proof, concurrent_proof):
        async with async_session() as db:
            with pytest.raises(InvalidPromotionIntent):
                await prepare_consent_intent(
                    db, fresh["sub"], True, None, None, old_state, refreshed
                )
    async with async_session() as db:
        with pytest.raises(InvalidPromotionIntent):
            await set_consent(db, fresh["sub"], True, grant, refreshed)
    async with async_session() as db:
        with pytest.raises(InvalidPromotionIntent):
            await observe(
                db, buyer["sub"], revision, str(observation_id), 0, epoch, observation_proof, buyer
            )

    # A fresh state proof and explicit new choice work, without revoking the
    # existing session or changing any product/catalog rows.
    async with async_session() as db:
        new_epoch, new_version, new_state, _ = await issue_consent_state_proof(
            db, fresh["sub"], fresh
        )
        assert new_epoch is None and new_version is None
    async with async_session.begin() as db:
        new_grant = await prepare_consent_intent(
            db, fresh["sub"], True, None, None, new_state, fresh
        )
    async with async_session.begin() as db:
        consent_epoch, _ = await set_consent(db, fresh["sub"], True, new_grant, fresh)
        assert consent_epoch is not None
    assert await _snapshot(attribution=False) == before_business

    # Reset does not bypass normal session revocation or JWT expiry.
    async with async_session.begin() as db:
        await db.execute(text("DELETE FROM auth_sessions WHERE id='recovery-074-fresh-session'"))
    async with async_session() as db:
        with pytest.raises(HTTPException) as revoked:
            await issue_consent_state_proof(db, fresh["sub"], fresh)
        assert revoked.value.status_code == 401
    expired = {**buyer, "exp": now - 1}
    async with async_session() as db:
        with pytest.raises(HTTPException) as stale:
            await issue_consent_state_proof(db, buyer["sub"], expired)
        assert stale.value.status_code == 401

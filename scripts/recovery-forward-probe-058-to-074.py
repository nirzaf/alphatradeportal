"""Synthetic extension of the 069 rehearsal. Never accepts an external database."""

from __future__ import annotations

import asyncio
import hashlib
import importlib
import importlib.util
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import asyncpg

PROMOTION_TABLES = (
    "promotion_attribution_conversions",
    "promotion_attribution_observations",
    "promotion_attribution_discards",
    "promotion_attribution_consents",
    "promotion_consent_withdrawal_fences",
)
REVISIONS = (
    "070_task_comments_and_reminders",
    "071_order_update_prefs",
    "072_promotion_approvals",
    "073_order_webhook_outbox",
    "074_promotion_attribution",
)


def connection_parameters(environ):
    """Reject all targets except the runner-created synthetic database."""
    value = environ.get("DATABASE_URL", "")
    parsed = urlsplit(value.replace("postgresql+asyncpg:", "postgresql:", 1))
    marker = environ.get("REHEARSAL_MARKER", "")
    if (
        not Path("/.dockerenv").is_file()
        or parsed.scheme != "postgresql"
        or parsed.hostname != "test-db"
        or parsed.port != 5432
        or parsed.path != "/forward_test"
        or parsed.username != "rehearsal"
        or not re.fullmatch(r"[0-9a-f]{32}", parsed.password or "")
        or not re.fullmatch(r"[0-9a-f]{32}", marker)
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("invalid synthetic database target")
    return {
        "host": "test-db",
        "port": 5432,
        "user": "rehearsal",
        "password": parsed.password,
        "database": "forward_test",
    }


async def guarded_connection():
    params = connection_parameters(os.environ)
    db = await asyncpg.connect(**params)
    try:
        rows = await db.fetch(
            "SELECT current_database() AS db,current_user AS usr,marker FROM public.rehearsal_074_guard"
        )
        if (
            len(rows) != 1
            or rows[0]["db"] != "forward_test"
            or rows[0]["usr"] != "rehearsal"
            or rows[0]["marker"] != os.environ["REHEARSAL_MARKER"]
        ):
            raise RuntimeError("synthetic database ownership guard failed")
    except BaseException:
        await db.close()
        raise
    return db


def migrate(revision):
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "alembic",
            "-c",
            "/code/alembic.ini",
            "upgrade",
            revision,
        ],
        capture_output=True,
        timeout=180,
        check=False,
    )
    if result.returncode:
        raise RuntimeError("synthetic migration failed; output withheld")


async def json_rows(db, query):
    return [json.loads(row[0]) for row in await db.fetch(query)]


async def seed_legacy(db):
    admin = await db.fetchval(
        "SELECT id FROM portal_users WHERE auth_user_id='rehearsal-admin'"
    )
    buyer = await db.fetchval(
        "SELECT id FROM portal_users WHERE auth_user_id='rehearsal-buyer'"
    )
    order = await db.fetchval(
        "SELECT id FROM orders WHERE order_number='REHEARSAL-KEEP'"
    )
    if not admin or not buyer or not order:
        raise RuntimeError("069 synthetic fixture is missing")
    await db.execute(
        "INSERT INTO buyer_notification_preferences(buyer_id,promotional_email,stock_alert_email) VALUES($1,false,true)",
        buyer,
    )
    for key, value in {
        "promo_banner_url": "https://example.test/banner",
        "promo_banner_link_url": "https://example.test/shop",
        "promo_banner_active": True,
        "campaign_type": "new_products",
        "other_setting": {"keep": True},
    }.items():
        await db.execute(
            "INSERT INTO system_settings(key,value,updated_by) VALUES($1,$2::json,$3) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_by=EXCLUDED.updated_by",
            key,
            json.dumps(value),
            admin,
        )
    for state in ("queued", "processing", "completed"):
        await db.execute(
            "INSERT INTO campaign_jobs(id,idempotency_key,campaign_type,banner_url,link_url,status,locked_until,lock_token,last_error,created_by) VALUES($1,$2,'new_products','https://example.test/banner','https://example.test/shop',$3,now(),'legacy-lock','legacy-error',$4)",
            "synthetic-" + state,
            "synthetic-" + state,
            state,
            admin,
        )
    task = await db.fetchval(
        "INSERT INTO internal_tasks(title,assignee_id,created_by,due_at) VALUES('Synthetic existing task',$1,$1,now()+interval '1 day') RETURNING id",
        admin,
    )
    history = await db.fetchval(
        "INSERT INTO order_status_history(order_id,from_status,to_status,actor_id,actor_role) VALUES($1,'submitted','approved',$2,'admin') RETURNING id",
        order,
        admin,
    )
    return admin, buyer, task, history


def preservation_measurement(
    old, revision, columns, before, after, seq_before, seq_after
):
    """Hash synthetic pre-existing rows without emitting their contents."""
    excluded = ["rehearsal_074_guard"]
    if revision == "072_promotion_approvals":
        excluded = ["campaign_jobs", "rehearsal_074_guard", "system_settings"]
    if not set(excluded) <= set(columns):
        raise RuntimeError("expected preservation exclusions are missing")
    compared_columns = {
        key: value for key, value in columns.items() if key not in excluded
    }
    before_compared = {key: before[key] for key in compared_columns}
    after_compared = {key: after[key] for key in compared_columns}
    before_ids = sorted(row["id"] for row in before["products"])
    after_ids = sorted(row["id"] for row in after["products"])
    before_refs = sorted(
        (row["order_id"], row["product_id"])
        for row in before["order_items"]
        if row["product_id"] is not None
    )
    after_refs = sorted(
        (row["order_id"], row["product_id"])
        for row in after["order_items"]
        if row["product_id"] is not None
    )
    return {
        "excluded_tables": excluded,
        "preexisting_table_count": len(columns),
        "compared_table_count": len(compared_columns),
        "preexisting_row_count": sum(map(len, before.values())),
        "compared_row_count": sum(map(len, before_compared.values())),
        "preexisting_sequence_count": len(seq_before),
        "sequence_count_after": len(seq_after),
        "sequences_nonregressing": old.sequences_nonregressing(seq_before, seq_after),
        "before_rows_sha256": old.sha(before_compared),
        "after_rows_sha256": old.sha(after_compared),
        "before_manifest_sha256": old.sha(
            old.table_manifest(compared_columns, before_compared)
        ),
        "after_manifest_sha256": old.sha(
            old.table_manifest(compared_columns, after_compared)
        ),
        "before_sequence_sha256": old.sha(seq_before),
        "after_sequence_sha256": old.sha({key: seq_after[key] for key in seq_before}),
        "sequence_values_before": seq_before,
        "sequence_values_after": {key: seq_after[key] for key in seq_before},
        "product_count_before": len(before_ids),
        "product_count_after": len(after_ids),
        "product_ids_before_sha256": old.sha(before_ids),
        "product_ids_after_sha256": old.sha(after_ids),
        "order_refs_count_before": len(before_refs),
        "order_refs_count_after": len(after_refs),
        "order_refs_before_sha256": old.sha(before_refs),
        "order_refs_after_sha256": old.sha(after_refs),
    }


def evidence_sha(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), default=str).encode()
    ).hexdigest()


def legacy_072_measurement(before, after, banner, snapshots, bindings, workflow):
    """Only normalized facts and digests from the runner's synthetic fixtures."""
    old_settings = {row["key"]: row for row in before["system_settings"]}
    new_settings = {row["key"]: row for row in after["system_settings"]}
    keys = (
        "promo_banner_url",
        "promo_banner_link_url",
        "promo_banner_active",
        "campaign_type",
    )

    def normalized(rows):
        return [
            {**row, "value": "<intentional-active-change>"}
            if row["key"] == "promo_banner_active"
            else row
            for row in sorted(rows.values(), key=lambda item: item["key"])
        ]

    old_jobs = {row["id"]: row for row in before["campaign_jobs"]}
    new_jobs = {row["id"]: row for row in after["campaign_jobs"]}
    revision_bindings = {row["id"]: row["promotion_revision_id"] for row in bindings}
    expected_ids = {"synthetic-queued", "synthetic-processing", "synthetic-completed"}
    if (
        set(old_jobs) != expected_ids
        or set(new_jobs) != expected_ids
        or set(revision_bindings) != expected_ids
    ):
        raise RuntimeError("synthetic legacy campaign fixture coverage changed")
    mutable = {"status", "completed_at", "locked_until", "lock_token", "last_error"}
    facts = {}
    for key in sorted(expected_ids):
        original, current = old_jobs[key], new_jobs[key]
        snapshot = snapshots.get(key)
        facts[key] = {
            "status_before": original["status"],
            "status_after": current["status"],
            "before_full_sha256": evidence_sha(original),
            "after_full_sha256": evidence_sha(current),
            "snapshot_sha256": evidence_sha(snapshot) if snapshot is not None else None,
            "before_unchanged_sha256": evidence_sha(
                {k: v for k, v in original.items() if k not in mutable}
            ),
            "after_unchanged_sha256": evidence_sha(
                {k: v for k, v in current.items() if k not in mutable}
            ),
            "locked_until_after_is_null": current["locked_until"] is None,
            "lock_token_after_is_null": current["lock_token"] is None,
            "expected_error_after": current["last_error"]
            == "LEGACY_PROMOTION_REQUIRES_REVIEW",
            "completed_at_after": current["completed_at"],
            "revision_id_after_is_null": revision_bindings[key] is None,
        }
    return {
        "banner": {
            "active_before": old_settings["promo_banner_active"]["value"],
            "active_after": new_settings["promo_banner_active"]["value"],
            "expected_snapshot_sha256": evidence_sha(
                {key: old_settings[key]["value"] for key in keys}
            ),
            "actual_snapshot_sha256": evidence_sha(banner),
        },
        "settings": {
            "count_before": len(old_settings),
            "count_after": len(new_settings),
            "unchanged_before_sha256": evidence_sha(normalized(old_settings)),
            "unchanged_after_sha256": evidence_sha(normalized(new_settings)),
        },
        "snapshot_ids": sorted(snapshots),
        "jobs": facts,
        "workflow": workflow,
    }


async def upgrade():
    sys.path.insert(0, "/rehearsal")
    preservation = importlib.import_module("scripts.recovery_preservation_070_to_073")

    spec = importlib.util.spec_from_file_location(
        "old_probe", "/rehearsal/old_probe.py"
    )
    if spec is None or spec.loader is None:
        raise RuntimeError("069 measurement helper unavailable")
    old = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(old)
    db = await guarded_connection()
    results = {}
    measurements = {}
    legacy_072 = None
    try:
        if (
            await db.fetchval("SELECT version_num FROM alembic_version")
            != "069_staff_low_stock_alerts"
        ):
            raise RuntimeError("069 baseline schema required")
        admin, buyer, task, history = await seed_legacy(db)
        for revision in REVISIONS:
            cols, before = await old.snapshot(db)
            seq_before = await old.sequence_snapshot(db)
            migrate(revision)
            _, after = await old.snapshot(db, cols)
            seq_after = await old.sequence_snapshot(db)
            if revision.startswith("070_"):
                preservation.validate_070(
                    before,
                    after,
                    seq_before,
                    seq_after,
                    await json_rows(
                        db,
                        "SELECT row_to_json(t)::text FROM (SELECT id,reminder_enabled FROM internal_tasks ORDER BY id) t",
                    ),
                    await json_rows(
                        db, "SELECT row_to_json(t)::text FROM task_comments t"
                    ),
                    await json_rows(
                        db, "SELECT row_to_json(t)::text FROM task_reminder_receipts t"
                    ),
                )
                await db.execute(
                    "UPDATE internal_tasks SET reminder_enabled=true WHERE id=$1", task
                )
                await db.execute(
                    "INSERT INTO task_comments(operation_id,request_hash,task_id,author_id,author_name_snapshot,body) VALUES($1,$2,$3,$4,'Synthetic admin','Retain this comment')",
                    uuid4(),
                    "f" * 64,
                    task,
                    admin,
                )
                await db.execute(
                    "INSERT INTO task_reminder_receipts(task_id,assignee_id,due_at) SELECT id,assignee_id,due_at FROM internal_tasks WHERE id=$1",
                    task,
                )
            elif revision.startswith("071_"):
                preservation.validate_071(
                    before,
                    after,
                    seq_before,
                    seq_after,
                    await json_rows(
                        db,
                        "SELECT row_to_json(t)::text FROM (SELECT buyer_id,order_update_in_app,order_update_email,order_update_sms FROM buyer_notification_preferences ORDER BY buyer_id) t",
                    ),
                )
                await db.execute(
                    "UPDATE buyer_notification_preferences SET order_update_in_app=false,order_update_email=false,order_update_sms=false WHERE buyer_id=$1",
                    buyer,
                )
            elif revision.startswith("072_"):
                banner = json.loads(
                    await db.fetchval(
                        "SELECT settings_json::text FROM promotion_legacy_banner_snapshot WHERE id=1"
                    )
                )
                jobs = {
                    row["campaign_job_id"]: json.loads(row["campaign_json"])
                    for row in await db.fetch(
                        "SELECT campaign_job_id,campaign_json::text FROM promotion_legacy_campaign_snapshot"
                    )
                }
                bindings = await json_rows(
                    db,
                    "SELECT row_to_json(t)::text FROM (SELECT id,promotion_revision_id FROM campaign_jobs ORDER BY id) t",
                )
                workflow = await json_rows(
                    db,
                    "SELECT row_to_json(t)::text FROM (SELECT id,enforced,schedule_version FROM promotion_workflow_state) t",
                )
                preservation.validate_072(
                    before,
                    after,
                    seq_before,
                    seq_after,
                    banner,
                    jobs,
                    bindings,
                    workflow,
                )
                legacy_072 = legacy_072_measurement(
                    before, after, banner, jobs, bindings, workflow
                )
            elif revision.startswith("073_"):
                preservation.validate_073(
                    before,
                    after,
                    seq_before,
                    seq_after,
                    await json_rows(
                        db, "SELECT row_to_json(t)::text FROM order_webhook_outbox t"
                    ),
                )
                await db.execute(
                    "INSERT INTO order_webhook_outbox(event_id,history_id,receiver_id,order_reference,event_status,occurred_at,delivery_status,attempt_count,next_attempt_at) VALUES($1,$2,'synthetic','REHEARSAL-KEEP','approved',now(),'pending',0,now())",
                    uuid4(),
                    history,
                )
            else:
                preservation._additive(before, after, seq_before, seq_after)
                for table in PROMOTION_TABLES:
                    if await db.fetchval('SELECT count(*) FROM "' + table + '"') != 0:
                        raise RuntimeError("074 unexpectedly backfilled attribution")
                if (
                    await db.fetchval(
                        "SELECT count(*) FROM promotion_proof_generation WHERE id=1 AND generation IS NOT NULL"
                    )
                    != 1
                ):
                    raise RuntimeError("074 proof generation missing")
            if await db.fetchval("SELECT version_num FROM alembic_version") != revision:
                raise RuntimeError("unexpected schema revision")
            results[revision] = {
                "preexisting_tables": len(cols),
                "preexisting_rows": sum(map(len, before.values())),
                "sequences_checked": len(seq_before),
            }
            measurements[revision] = preservation_measurement(
                old, revision, cols, before, after, seq_before, seq_after
            )
        # Use only synthetic fixtures for the following runtime tests.
        await db.execute(
            "INSERT INTO auth_users(id,name,email,email_verified) VALUES('rehearsal-buyer','Synthetic buyer','buyer@example.test',true)"
        )
        await db.execute(
            "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES('rehearsal-buyer-session','rehearsal-buyer','synthetic-buyer-cookie',now()+interval '1 day',now())"
        )
        await db.execute(
            "INSERT INTO auth_users(id,name,email,email_verified) VALUES('rehearsal-other','Synthetic buyer','other@example.test',true)"
        )
        await db.execute(
            "INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at) VALUES('rehearsal-other-session','rehearsal-other','synthetic-other-cookie',now()+interval '1 day',now())"
        )
        product = await db.fetchval("SELECT id FROM products WHERE sku='REHEARSAL-SKU'")
        draft, revision = str(uuid4()), str(uuid4())
        await db.execute(
            "INSERT INTO promotion_drafts(id,created_by) VALUES($1,$2)", draft, admin
        )
        await db.execute(
            "INSERT INTO promotion_revisions(id,draft_id,version,operation_id,request_hash,created_by,product_id,product_name_snapshot,asset_url_snapshot,destination_url,captions_json,campaign_type,audience_criteria,content_hash) VALUES($1,$2,1,$3,$4,$5,$6,'Synthetic product','/synthetic/image','/synthetic/link','{}'::jsonb,'new_products','{}'::jsonb,$7)",
            revision,
            draft,
            uuid4(),
            "a" * 64,
            admin,
            product,
            "b" * 64,
        )
        await db.execute(
            "INSERT INTO promotion_decisions(operation_id,request_hash,draft_id,revision_id,actor_id,action,reason) VALUES($1,$2,$3,$4,$5,'approved','Synthetic approval')",
            uuid4(),
            "c" * 64,
            draft,
            revision,
            admin,
        )
        return {
            "revisions": results,
            "legacy_072": legacy_072,
            "preservation": {
                "revision_order": list(REVISIONS),
                "revisions": measurements,
            },
            "revision": revision,
        }
    finally:
        await db.close()


def identity():
    now = int(time.time())
    return {
        "sub": "rehearsal-buyer",
        "session_id": "rehearsal-buyer-session",
        "iat": now,
        "exp": now + 600,
    }


def require_consent_epoch(epoch: UUID | None) -> UUID:
    if epoch is None:
        raise RuntimeError("consent grant did not return an epoch")
    return epoch


async def subject_measurement(db, subject, first, second):
    """Return counts and digests only; no subject, capability or raw UUID."""
    from sqlalchemy import text

    epoch = await db.scalar(
        text(
            "SELECT consent_epoch::text FROM promotion_attribution_consents WHERE subject=:subject"
        ),
        {"subject": subject},
    )
    observations = (
        (
            await db.execute(
                text(
                    "SELECT observation_id::text AS id, observed_at FROM promotion_attribution_observations WHERE subject=:subject"
                ),
                {"subject": subject},
            )
        )
        .mappings()
        .all()
    )
    conversions = (
        (
            await db.execute(
                text(
                    "SELECT observation_id::text FROM promotion_attribution_conversions WHERE subject=:subject"
                ),
                {"subject": subject},
            )
        )
        .scalars()
        .all()
    )
    discards = (
        (
            await db.execute(
                text(
                    "SELECT observation_id::text FROM promotion_attribution_discards WHERE subject=:subject"
                ),
                {"subject": subject},
            )
        )
        .scalars()
        .all()
    )
    marker_count = await db.scalar(
        text(
            "SELECT count(*) FROM promotion_consent_withdrawal_fences WHERE subject=:subject"
        ),
        {"subject": subject},
    )

    def counts(ids):
        return {
            "first": sum(value == first for value in ids),
            "second": sum(value == second for value in ids),
            "other": sum(value not in (first, second) for value in ids),
        }

    def observed_time(identifier):
        values = [row["observed_at"] for row in observations if row["id"] == identifier]
        if len(values) > 1:
            raise RuntimeError("duplicate synthetic observation")
        return evidence_sha(values[0].isoformat()) if values else None

    return {
        "consent_count": 1 if epoch is not None else 0,
        "epoch_sha256": evidence_sha(epoch) if epoch is not None else None,
        "observations": counts([row["id"] for row in observations]),
        "observed_at_sha256": {
            "first": observed_time(first),
            "second": observed_time(second),
        },
        "conversions": counts(conversions),
        "discards": counts(discards),
        "withdrawal_marker_count": marker_count,
    }


async def candidate(revision):
    db = await guarded_connection()
    await db.close()
    from app.modules.analytics.promotion_attribution import (
        issue_consent_state_proof,
        prepare_consent_intent,
        prepare_observation_intent,
        set_consent,
        observe,
    )
    from app.modules.analytics.promotion_intents import InvalidPromotionIntent
    from app.platform.database.database import async_session, engine
    from sqlalchemy import text

    who = identity()
    async with async_session() as session:
        await session.execute(text("SET TRANSACTION READ ONLY"))
        epoch, version, proof, _ = await issue_consent_state_proof(
            session, who["sub"], who
        )
        if epoch is not None or version is not None:
            raise RuntimeError("unexpected initial consent state")
        if await session.scalar(
            text(
                "SELECT count(*) FROM promotion_consent_withdrawal_fences WHERE subject=:s"
            ),
            {"s": who["sub"]},
        ):
            raise RuntimeError("read-only consent state persisted a marker")
        await session.commit()
    try:
        async with async_session.begin() as session:
            await prepare_observation_intent(
                session, who["sub"], uuid4(), revision, 0, who
            )
    except InvalidPromotionIntent:
        pass
    else:
        raise RuntimeError("observation was prepared before consent")
    async with async_session.begin() as session:
        grant = await prepare_consent_intent(
            session, who["sub"], True, epoch, version, proof, who
        )
    async with async_session.begin() as session:
        granted_epoch, _ = await set_consent(session, who["sub"], True, grant, who)
        epoch = require_consent_epoch(granted_epoch)
    capabilities = []
    retry_times = []
    for age in (2500, 1000):
        async with async_session.begin() as session:
            oid, token = await prepare_observation_intent(
                session, who["sub"], epoch, revision, age, who
            )
        async with async_session.begin() as session:
            if not await observe(
                session, who["sub"], revision, str(oid), age, epoch, token, who
            ):
                raise RuntimeError("consented observation not recorded")
            observed = await session.scalar(
                text(
                    "SELECT observed_at FROM promotion_attribution_observations WHERE subject=:s AND observation_id=:id"
                ),
                {"s": who["sub"], "id": oid},
            )
        async with async_session.begin() as session:
            await observe(
                session, who["sub"], revision, str(oid), age, epoch, token, who
            )
            repeated = await session.scalar(
                text(
                    "SELECT observed_at FROM promotion_attribution_observations WHERE subject=:s AND observation_id=:id"
                ),
                {"s": who["sub"], "id": oid},
            )
            if repeated != observed:
                raise RuntimeError("retry changed encounter time")
            if observed is None:
                raise RuntimeError("synthetic observation time missing")
            retry_times.append(
                {
                    "before_sha256": evidence_sha(observed.isoformat()),
                    "after_sha256": evidence_sha(repeated.isoformat()),
                }
            )
        capabilities.append({"id": str(oid), "token": token, "age": age})
    async with async_session.begin() as session:
        for index, capability in enumerate(capabilities):
            await session.execute(
                text(
                    "INSERT INTO promotion_attribution_conversions(subject,observation_id,revision_id,kind,source_id) VALUES(:s,CAST(:o AS uuid),:r,'order',:id)"
                ),
                {
                    "s": who["sub"],
                    "o": capability["id"],
                    "r": revision,
                    "id": 810000 + index,
                },
            )
    async with async_session() as session:
        first, second = (item["id"] for item in capabilities)
        state_a = await subject_measurement(session, who["sub"], first, second)
        state_b = await subject_measurement(session, "rehearsal-other", first, second)
    await engine.dispose()
    return {
        "epoch": str(epoch),
        "revision": revision,
        "capabilities": capabilities,
        "measurements": {
            "candidate_a": state_a,
            "candidate_b": state_b,
            "retry_times": retry_times,
        },
    }


async def fallback(data):
    db = await guarded_connection()
    await db.close()
    from app.modules.analytics.promotion_attribution import (
        discard_observation,
        issue_consent_state_proof,
        observe,
        prepare_consent_intent,
        set_consent,
    )
    from app.modules.analytics.promotion_intents import InvalidPromotionIntent
    from fastapi import HTTPException
    from app.platform.database.database import async_session, engine
    from sqlalchemy import text

    who = identity()
    epoch = UUID(data["epoch"])
    first, other = data["capabilities"]
    try:
        async with async_session.begin() as session:
            await observe(
                session,
                who["sub"],
                data["revision"],
                first["id"],
                first["age"] + 1,
                epoch,
                first["token"],
                who,
            )
    except InvalidPromotionIntent:
        pass
    else:
        raise RuntimeError("manipulated observation age was accepted")
    second = {
        **identity(),
        "sub": "rehearsal-other",
        "session_id": "rehearsal-other-session",
    }
    async with async_session() as session:
        other_epoch, other_version, other_state, _ = await issue_consent_state_proof(
            session, second["sub"], second
        )
    async with async_session.begin() as session:
        other_grant = await prepare_consent_intent(
            session,
            second["sub"],
            True,
            other_epoch,
            other_version,
            other_state,
            second,
        )
    async with async_session.begin() as session:
        other_epoch, _ = await set_consent(
            session, second["sub"], True, other_grant, second
        )
        other_epoch = require_consent_epoch(other_epoch)
    async with async_session.begin() as session:
        await discard_observation(
            session, second["sub"], first["id"], other_epoch, second
        )
        if (
            await session.scalar(
                text(
                    "SELECT count(*) FROM promotion_attribution_observations WHERE subject=:s"
                ),
                {"s": who["sub"]},
            )
            != 2
        ):
            raise RuntimeError("cross-subject discard changed buyer history")
        cross_a = await subject_measurement(
            session, who["sub"], first["id"], other["id"]
        )
        cross_b = await subject_measurement(
            session, second["sub"], first["id"], other["id"]
        )
    async with async_session.begin() as session:
        await session.execute(
            text("DELETE FROM auth_sessions WHERE id=:sid"),
            {"sid": second["session_id"]},
        )
    try:
        async with async_session.begin() as session:
            await issue_consent_state_proof(session, second["sub"], second)
    except HTTPException as exc:
        if exc.status_code != 401:
            raise
    else:
        raise RuntimeError("revoked buyer session was accepted")
    async with async_session.begin() as session:
        await discard_observation(session, who["sub"], first["id"], epoch, who)
        await discard_observation(session, who["sub"], first["id"], epoch, who)
        discard_a = await subject_measurement(
            session, who["sub"], first["id"], other["id"]
        )
        discard_b = await subject_measurement(
            session, second["sub"], first["id"], other["id"]
        )
        late_post_recorded = await observe(
            session,
            who["sub"],
            data["revision"],
            first["id"],
            first["age"],
            epoch,
            first["token"],
            who,
        )
        if late_post_recorded:
            raise RuntimeError("discarded observation was revived")
        late_a = await subject_measurement(
            session, who["sub"], first["id"], other["id"]
        )
        late_b = await subject_measurement(
            session, second["sub"], first["id"], other["id"]
        )
        rows = (
            (
                await session.execute(
                    text(
                        "SELECT observation_id::text FROM promotion_attribution_observations WHERE subject=:s"
                    ),
                    {"s": who["sub"]},
                )
            )
            .scalars()
            .all()
        )
        conversions = (
            (
                await session.execute(
                    text(
                        "SELECT observation_id::text FROM promotion_attribution_conversions WHERE subject=:s"
                    ),
                    {"s": who["sub"]},
                )
            )
            .scalars()
            .all()
        )
        if rows != [other["id"]] or conversions != [other["id"]]:
            raise RuntimeError("selective discard changed other history")
    async with async_session() as session:
        current_epoch, version, proof, _ = await issue_consent_state_proof(
            session, who["sub"], who
        )
    async with async_session.begin() as session:
        withdrawal = await prepare_consent_intent(
            session, who["sub"], False, current_epoch, version, proof, who
        )
    async with async_session.begin() as session:
        await set_consent(session, who["sub"], False, withdrawal, who)
        for table in PROMOTION_TABLES[:-1]:
            if await session.scalar(
                text('SELECT count(*) FROM "' + table + '" WHERE subject=:s'),
                {"s": who["sub"]},
            ):
                raise RuntimeError("withdrawal did not clear attribution")
        if (
            await session.scalar(
                text(
                    "SELECT count(*) FROM promotion_consent_withdrawal_fences WHERE subject=:s"
                ),
                {"s": who["sub"]},
            )
            != 1
        ):
            raise RuntimeError("withdrawal safety marker missing")
        withdrawn_a = await subject_measurement(
            session, who["sub"], first["id"], other["id"]
        )
        withdrawn_b = await subject_measurement(
            session, second["sub"], first["id"], other["id"]
        )
    await engine.dispose()
    return {
        "selective_discard": True,
        "cross_subject_discard": True,
        "discard_replay_denied": True,
        "manipulated_age_denied": True,
        "revoked_session_denied": True,
        "withdrawal": True,
        "measurements": {
            **data["measurements"],
            "cross_a": cross_a,
            "cross_b": cross_b,
            "discard_a": discard_a,
            "discard_b": discard_b,
            "late_a": late_a,
            "late_b": late_b,
            "withdrawn_a": withdrawn_a,
            "withdrawn_b": withdrawn_b,
            "late_post_recorded": late_post_recorded,
        },
    }


async def main():
    mode = sys.argv[1]
    if mode == "upgrade":
        result = await upgrade()
    elif mode == "candidate":
        result = await candidate(os.environ["REHEARSAL_REVISION"])
    elif mode == "fallback":
        result = await fallback(json.loads(os.environ["REHEARSAL_CAPABILITIES"]))
    else:
        raise ValueError("unknown synthetic probe phase")
    print("REHEARSAL_074=" + json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception:
        print(
            "Synthetic 074 probe failed; diagnostic output withheld.", file=sys.stderr
        )
        raise SystemExit(1) from None

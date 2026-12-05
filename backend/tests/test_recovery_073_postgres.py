"""Optional disposable 058--073 rehearsal; not an activation or qualification gate."""

from __future__ import annotations

import hashlib
import io
import json
import os
import re
import runpy
import subprocess
import tarfile
import uuid
from pathlib import Path
from urllib.parse import urlsplit

import asyncpg
import pytest
from scripts import recovery_preservation_070_to_073 as preservation
from scripts import recovery_release_plan as policy

pytestmark = pytest.mark.integration
ROOT = Path(__file__).parents[2]
OLD_PROBE = runpy.run_path(str(ROOT / "scripts/recovery-forward-probe-058-to-069.py"))
FALLBACK_SHA = "b6bd75f6f368a5a873f09c2e834e8486a288c628"
POSTGRES_IMAGE = (
    "postgres:18.4-alpine@sha256:9a8afca54e7861fd90fab5fdf4c42477a6b1cb7d293595148e674e0a3181de15"
)

IMAGE_ACTION = r"""
import asyncio, json, os, sys
from app.platform.settings.config import settings
from app.platform.database.database import async_session
from app.modules.orders.lifecycle import transition_order_lifecycle
from app.modules.administration.campaigns import CampaignLease, _process_campaign_batch

async def main():
    if sys.argv[1] == 'transition':
        async with async_session() as db:
            result = await transition_order_lifecycle(
                db, order_id=int(sys.argv[2]), to_status='processing',
                actor_id=int(sys.argv[3]), actor_role='admin',
                request_id='recovery-073-synthetic', runtime_values={'enable_inventory': False})
            await db.commit()
        print('RECOVERY_RESULT=' + json.dumps({
            'changed': result.changed,
            'setting_present': hasattr(settings, 'order_webhook_enabled'),
            'effective_enabled': getattr(settings, 'order_webhook_enabled', None),
            'configured_enabled': os.environ.get('ORDER_WEBHOOK_ENABLED'),
        }))
    else:
        result = await _process_campaign_batch(CampaignLease(job_id=sys.argv[2], lock_token=sys.argv[3]))
        print('RECOVERY_RESULT=' + json.dumps({'result': result}))

asyncio.run(main())
"""


def _command(*args, env=None, cwd=ROOT):
    result = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True, timeout=240)
    if result.returncode:
        raise AssertionError(f"{args[0]} failed: {result.stdout[-1000:]} {result.stderr[-3000:]}")
    return result.stdout


def _local_url(value: str) -> tuple[str, str]:
    parsed = urlsplit(value.replace("postgresql+asyncpg:", "postgresql:", 1))
    name = parsed.path.removeprefix("/")
    if (
        parsed.scheme != "postgresql"
        or parsed.hostname != "127.0.0.1"
        or parsed.port is None
        or not re.fullmatch(r"recovery_073_[0-9a-f]{16}", name)
        or parsed.username != name
        or not parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("Only a loopback disposable recovery database is accepted")
    return value.replace("postgresql+asyncpg:", "postgresql:", 1), name


def _docker_network(name: str, database: str, host_url: str) -> None:
    if os.environ.get("DOCKER_HOST") or os.environ.get("DOCKER_CONTEXT"):
        raise ValueError("Docker environment overrides are not allowed")
    context = json.loads(_command("docker", "context", "inspect"))[0]
    if not context["Endpoints"]["docker"]["Host"].startswith("unix://"):
        raise ValueError("Docker must use a local Unix socket")
    if not re.fullmatch(r"recovery-rehearsal-[0-9a-f]{16}", name):
        raise ValueError("Invalid disposable network")
    network = json.loads(_command("docker", "network", "inspect", name))[0]
    if not network.get("Internal") or network.get("Labels", {}).get("alphatrade.rehearsal") != name:
        raise ValueError("Expected a labelled internal rehearsal network")
    members = list(network.get("Containers", {}))
    if len(members) != 1:
        raise ValueError("The rehearsal network must initially contain only its database")
    db = json.loads(_command("docker", "inspect", members[0]))[0]
    options = dict(item.split("=", 1) for item in db["Config"].get("Env", []) if "=" in item)
    port = urlsplit(host_url).port
    bindings = db["NetworkSettings"]["Ports"].get("5432/tcp")
    aliases = db["NetworkSettings"]["Networks"][name].get("Aliases") or []
    if (
        db["Name"] != "/" + name + "-db"
        or db["Config"].get("Image") != POSTGRES_IMAGE
        or db["Config"].get("Labels", {}).get("alphatrade.rehearsal") != name
        or options.get("POSTGRES_USER") != database
        or options.get("POSTGRES_DB") != database
        or options.get("POSTGRES_PASSWORD") != urlsplit(host_url).password
        or bindings != [{"HostIp": "127.0.0.1", "HostPort": str(port)}]
        or "recovery-db" not in aliases
        or db["State"].get("Running") is not True
    ):
        raise ValueError("The connected database is not the isolated rehearsal container")


def _image_manifest(image: str) -> dict[str, str]:
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", image):
        raise ValueError("An immutable local image ID is required")
    code = (
        "import hashlib,json,pathlib; r=pathlib.Path('/code/app'); "
        "print(json.dumps({str(p.relative_to(r)):hashlib.sha256(p.read_bytes()).hexdigest() "
        "for p in r.rglob('*') if p.is_file() and '__pycache__' not in p.parts and p.suffix!='.pyc'}))"
    )
    return json.loads(
        _command(
            "docker",
            "run",
            "--rm",
            "--pull=never",
            "--network",
            "none",
            "--read-only",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--entrypoint",
            "python",
            image,
            "-c",
            code,
        )
    )


def _verify_image_graph(image: str, target: str, expected_chain: list[str]) -> None:
    inspected = json.loads(_command("docker", "image", "inspect", image))[0]
    assert inspected["Id"] == image
    policy.validate_migration_image_config(inspected["Config"])
    measured = json.loads(
        _command(
            "docker",
            "run",
            "--rm",
            "--pull=never",
            "--network",
            "none",
            "--read-only",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--entrypoint",
            "python",
            image,
            "-B",
            "-c",
            policy.MIGRATION_GRAPH_PROBE,
            "/code/alembic.ini",
            "058_explicit_fulfillment",
        )
    )
    assert measured == {"head": target, "chain": expected_chain}


def _source_manifests() -> tuple[dict[str, str], dict[str, str]]:
    app = ROOT / "backend/app"
    current = {
        str(path.relative_to(app)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in app.rglob("*")
        if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc"
    }
    archive = subprocess.run(
        ["git", "--no-optional-locks", "archive", FALLBACK_SHA, "backend/app"],
        cwd=ROOT,
        check=True,
        capture_output=True,
    ).stdout
    with tarfile.open(fileobj=io.BytesIO(archive)) as source:
        fallback = {}
        for member in source:
            if member.isfile():
                stream = source.extractfile(member)
                if stream is None:
                    raise ValueError("Could not read fallback source")
                fallback[member.name.removeprefix("backend/app/")] = hashlib.sha256(
                    stream.read()
                ).hexdigest()
    return current, fallback


def _image_command(image: str, network: str, database_url: str, *args: str) -> str:
    return _command(
        "docker",
        "run",
        "--rm",
        "--pull=never",
        "--network",
        network,
        "--read-only",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "-e",
        "ENVIRONMENT=test",
        "-e",
        "ORDER_WEBHOOK_ENABLED=false",
        "-e",
        "PYTHONDONTWRITEBYTECODE=1",
        "-e",
        "INVOICE_SIGNING_SECRET=recovery-synthetic-invoice-secret",
        "-e",
        "DATABASE_URL=" + database_url,
        "--entrypoint",
        "python",
        image,
        *args,
    )


def _image_action(image: str, network: str, database_url: str, *args: str):
    output = _image_command(image, network, database_url, "-c", IMAGE_ACTION, *args)
    lines = [
        line.removeprefix("RECOVERY_RESULT=")
        for line in output.splitlines()
        if line.startswith("RECOVERY_RESULT=")
    ]
    if len(lines) != 1:
        raise AssertionError("Image did not produce exactly one result")
    return json.loads(lines[0])


async def _json_rows(db, sql):
    return [json.loads(row[0]) for row in await db.fetch(sql)]


async def _snapshot(db, columns=None):
    return await OLD_PROBE["snapshot"](db, columns)


async def _sequences(db):
    return await OLD_PROBE["sequence_snapshot"](db)


async def _expect_rejection(db, sql, message):
    with pytest.raises(asyncpg.PostgresError, match=message):
        async with db.transaction():
            await db.execute(sql)


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://recovery_073_0123456789abcdef:pw@example.test:5432/recovery_073_0123456789abcdef",
        "postgresql://user:pw@127.0.0.1:5432/recovery_073_0123456789abcdef",
        "postgresql://recovery_073_0123456789abcdef:pw@127.0.0.1:5432/other",
        "postgresql://recovery_073_0123456789abcdef:pw@127.0.0.1:5432/recovery_073_0123456789abcdef?host=example.test",
        "postgresql://recovery_073_0123456789abcdef:pw@127.0.0.1:5432/recovery_073_0123456789abcdef#unexpected",
    ],
)
def test_disposable_database_guard_rejects_untrusted_urls(url):
    with pytest.raises(ValueError, match="loopback disposable"):
        _local_url(url)


@pytest.mark.asyncio
async def test_disposable_058_to_073_and_candidate_fallback_runtime():
    supplied = os.environ.get("RECOVERY_073_DATABASE_URL")
    if not supplied:
        pytest.skip("requires an explicitly provisioned disposable recovery PostgreSQL database")
    host_url, name = _local_url(supplied)
    network = os.environ["RECOVERY_073_NETWORK"]
    image_url = os.environ["RECOVERY_073_IMAGE_DATABASE_URL"]
    parsed_image_url = urlsplit(image_url.replace("postgresql+asyncpg:", "postgresql:", 1))
    if (
        parsed_image_url.scheme != "postgresql"
        or parsed_image_url.hostname != "recovery-db"
        or parsed_image_url.port != 5432
        or parsed_image_url.path != "/" + name
        or parsed_image_url.username != name
        or parsed_image_url.password != urlsplit(host_url).password
        or parsed_image_url.query
        or parsed_image_url.fragment
    ):
        raise ValueError("Image database must be the same isolated recovery database")
    _docker_network(network, name, host_url)
    candidate_image = os.environ["RECOVERY_073_CANDIDATE_IMAGE"]
    fallback_image = os.environ["RECOVERY_073_FALLBACK_IMAGE"]
    candidate_source, fallback_source = _source_manifests()
    assert _image_manifest(candidate_image) == candidate_source
    assert _image_manifest(fallback_image) == fallback_source
    chain_072 = list(policy.MIGRATION_CHAIN_058_TO_069) + [
        "070_task_comments_and_reminders",
        "071_order_update_prefs",
        "072_promotion_approvals",
    ]
    _verify_image_graph(candidate_image, preservation.TARGET, chain_072 + [preservation.TARGET])
    _verify_image_graph(fallback_image, preservation.FALLBACK_HEAD, chain_072)

    def migrate(direction, revision):
        _image_command(
            candidate_image,
            network,
            image_url,
            "-m",
            "alembic",
            "-c",
            "/code/alembic.ini",
            direction,
            revision,
        )

    db = await asyncpg.connect(host_url)
    try:
        assert await db.fetchval("SELECT current_database()") == name
        assert (
            await db.fetchval(
                "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"
            )
            == 0
        )
        migrate("upgrade", "058_explicit_fulfillment")
        admin = await db.fetchval(
            "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status) VALUES('Recovery admin','Synthetic','recovery-admin@example.test','recovery-admin','admin','active') RETURNING id"
        )
        buyer = await db.fetchval(
            "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status) VALUES('Recovery buyer','Synthetic','recovery-buyer@example.test','recovery-buyer','buyer','suspended') RETURNING id"
        )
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
        for status in ("queued", "processing", "completed"):
            await db.execute(
                "INSERT INTO campaign_jobs(id,idempotency_key,campaign_type,banner_url,link_url,status,locked_until,lock_token,last_error,created_by) VALUES($1,$2,'new_products','https://example.test/banner','https://example.test/shop',$1,now(),'legacy-lock','legacy-error',$3)",
                status,
                "legacy-" + status,
                admin,
            )
        product = await db.fetchval(
            "INSERT INTO products(sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,active) VALUES('RECOVERY-073','Synthetic product','GENERAL HOUSEHOLDS','Synthetic rehearsal','case',10,10,0,1,1,true) RETURNING id"
        )
        orders = []
        for suffix in ("history", "candidate", "fallback"):
            orders.append(
                await db.fetchval(
                    "INSERT INTO orders(order_number,buyer_id,total_amount,status,item_count,currency) VALUES($1,$2,10,'approved',0,'LKR') RETURNING id",
                    "RECOVERY-" + suffix,
                    buyer,
                )
            )
        history_ids = []
        for _ in range(4):
            history_ids.append(
                await db.fetchval(
                    "INSERT INTO order_status_history(order_id,from_status,to_status,actor_id,actor_role) VALUES($1,'submitted','approved',$2,'admin') RETURNING id",
                    orders[0],
                    admin,
                )
            )

        for revision in OLD_PROBE["REVISIONS"]:
            columns, before = await _snapshot(db)
            sequences_before = await _sequences(db)
            migrate("upgrade", revision)
            _, after = await _snapshot(db, columns)
            preservation._additive(before, after, sequences_before, await _sequences(db))

        task_id = await db.fetchval(
            "INSERT INTO internal_tasks(title,assignee_id,created_by,due_at) VALUES('Synthetic existing task',$1,$1,now()+interval '1 day') RETURNING id",
            admin,
        )
        columns, before = await _snapshot(db)
        sequences_before = await _sequences(db)
        migrate("upgrade", "070_task_comments_and_reminders")
        _, after = await _snapshot(db, columns)
        preservation.validate_070(
            before,
            after,
            sequences_before,
            await _sequences(db),
            await _json_rows(
                db,
                "SELECT row_to_json(t)::text FROM (SELECT id,reminder_enabled FROM internal_tasks ORDER BY id) t",
            ),
            await _json_rows(db, "SELECT row_to_json(t)::text FROM task_comments t"),
            await _json_rows(db, "SELECT row_to_json(t)::text FROM task_reminder_receipts t"),
        )
        await db.execute("UPDATE internal_tasks SET reminder_enabled=true WHERE id=$1", task_id)
        await db.execute(
            "INSERT INTO task_comments(operation_id,request_hash,task_id,author_id,author_name_snapshot,body) VALUES($1,$2,$3,$4,'Synthetic admin','Preserve this task comment')",
            uuid.uuid4(),
            "f" * 64,
            task_id,
            admin,
        )
        await db.execute(
            "INSERT INTO task_reminder_receipts(task_id,assignee_id,due_at) SELECT id,assignee_id,due_at FROM internal_tasks WHERE id=$1",
            task_id,
        )
        task_sql = "SELECT row_to_json(t)::text FROM (SELECT * FROM internal_tasks ORDER BY id) t"
        comments_sql = (
            "SELECT row_to_json(t)::text FROM (SELECT * FROM task_comments ORDER BY id) t"
        )
        receipts_sql = (
            "SELECT row_to_json(t)::text FROM (SELECT * FROM task_reminder_receipts ORDER BY id) t"
        )
        task_facts = [
            await _json_rows(db, query) for query in (task_sql, comments_sql, receipts_sql)
        ]
        await _expect_rejection(
            db, "UPDATE task_comments SET body='changed'", "TASK_EVIDENCE_IMMUTABLE"
        )
        await _expect_rejection(db, "DELETE FROM task_reminder_receipts", "TASK_EVIDENCE_IMMUTABLE")

        columns, before = await _snapshot(db)
        sequences_before = await _sequences(db)
        migrate("upgrade", "071_order_update_prefs")
        _, after = await _snapshot(db, columns)
        preservation.validate_071(
            before,
            after,
            sequences_before,
            await _sequences(db),
            await _json_rows(
                db,
                "SELECT row_to_json(t)::text FROM (SELECT buyer_id,order_update_in_app,order_update_email,order_update_sms FROM buyer_notification_preferences ORDER BY buyer_id) t",
            ),
        )
        await db.execute(
            "UPDATE buyer_notification_preferences SET order_update_in_app=false,order_update_email=false,order_update_sms=false WHERE buyer_id=$1",
            buyer,
        )
        preferences_sql = "SELECT row_to_json(t)::text FROM (SELECT * FROM buyer_notification_preferences ORDER BY buyer_id) t"
        preference_facts = await _json_rows(db, preferences_sql)

        columns, before = await _snapshot(db)
        sequences_before = await _sequences(db)
        migrate("upgrade", "072_promotion_approvals")
        _, after = await _snapshot(db, columns)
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
        revisions = await _json_rows(
            db,
            "SELECT row_to_json(t)::text FROM (SELECT id,promotion_revision_id FROM campaign_jobs ORDER BY id) t",
        )
        workflow = await _json_rows(
            db,
            "SELECT row_to_json(t)::text FROM (SELECT id,enforced,schedule_version FROM promotion_workflow_state) t",
        )
        preservation.validate_072(
            before, after, sequences_before, await _sequences(db), banner, jobs, revisions, workflow
        )

        columns, before = await _snapshot(db)
        sequences_before = await _sequences(db)
        migrate("upgrade", "073_order_webhook_outbox")
        _, after = await _snapshot(db, columns)
        preservation.validate_073(
            before,
            after,
            sequences_before,
            await _sequences(db),
            await _json_rows(db, "SELECT row_to_json(t)::text FROM order_webhook_outbox t"),
        )

        for index, state in enumerate(("pending", "processing", "sent", "failed")):
            await db.execute(
                "INSERT INTO order_webhook_outbox(event_id,history_id,receiver_id,order_reference,event_status,occurred_at,delivery_status,attempt_count,next_attempt_at,claim_token,claim_until,terminal_at,last_error_code) VALUES($1,$2,'synthetic','RECOVERY-history','approved',now(),$3::varchar,$4,CASE WHEN $3::varchar='pending' THEN now() END,CASE WHEN $3::varchar='processing' THEN $5::uuid END,CASE WHEN $3::varchar='processing' THEN now()+interval '1 hour' END,CASE WHEN $3::varchar IN ('sent','failed') THEN now() END,CASE WHEN $3::varchar='failed' THEN 'delivery_failed' END)",
                uuid.uuid4(),
                history_ids[index],
                state,
                (0, 1, 1, 5)[index],
                uuid.uuid4(),
            )
        outbox_sql = "SELECT row_to_json(t)::text FROM (SELECT * FROM order_webhook_outbox ORDER BY event_id) t"
        history_sql = (
            "SELECT row_to_json(t)::text FROM (SELECT * FROM order_status_history ORDER BY id) t"
        )
        outbox_before = await _json_rows(db, outbox_sql)
        pending_event = next(
            row["event_id"] for row in outbox_before if row["delivery_status"] == "pending"
        )
        await _expect_rejection(
            db,
            f"UPDATE order_webhook_outbox SET event_status='rejected' WHERE event_id='{pending_event}'",
            "ORDER_WEBHOOK_EVENT_IMMUTABLE",
        )
        await _expect_rejection(
            db,
            f"DELETE FROM order_webhook_outbox WHERE event_id='{pending_event}'",
            "ORDER_WEBHOOK_EVENT_NOT_TERMINAL",
        )
        await _expect_rejection(
            db, f"DELETE FROM order_status_history WHERE id={history_ids[0]}", "foreign key"
        )
        columns, all_before = await _snapshot(db)
        migrate("downgrade", "072_promotion_approvals")
        migrate("upgrade", "073_order_webhook_outbox")
        _, all_after = await _snapshot(db, columns)
        assert all_before == all_after
        assert await _json_rows(db, outbox_sql) == outbox_before

        for role, image, order in (
            ("candidate", candidate_image, orders[1]),
            ("fallback", fallback_image, orders[2]),
        ):
            old_outbox = await _json_rows(db, outbox_sql)
            old_history = await _json_rows(db, history_sql)
            result = _image_action(image, network, image_url, "transition", str(order), str(admin))
            assert result["changed"] is True and result["configured_enabled"] == "false"
            assert result["setting_present"] is (role == "candidate")
            assert result["effective_enabled"] is (False if role == "candidate" else None)
            preservation.validate_disabled_outbox_transition(
                role,
                False,
                old_outbox,
                await _json_rows(db, outbox_sql),
                old_history,
                await _json_rows(db, history_sql),
            )

        # Seed approved immutable revisions, then revoke one after its job was
        # accepted. Both image workers must recheck the latest decision.
        for role, image in (("candidate", candidate_image), ("fallback", fallback_image)):
            for decision in ("approved", "revoked"):
                draft, revision, job, lock = (str(uuid.uuid4()) for _ in range(4))
                await db.execute(
                    "INSERT INTO promotion_drafts(id,created_by) VALUES($1,$2)", draft, admin
                )
                await db.execute(
                    "INSERT INTO promotion_revisions(id,draft_id,version,operation_id,request_hash,created_by,product_id,product_name_snapshot,asset_url_snapshot,destination_url,captions_json,campaign_type,content_hash) VALUES($1,$2,1,$3,$4,$5,$6,'Synthetic product','https://example.test/banner','https://example.test/shop','{}'::jsonb,'new_products',$4)",
                    revision,
                    draft,
                    uuid.uuid4(),
                    "a" * 64,
                    admin,
                    product,
                )
                await db.execute(
                    "INSERT INTO promotion_decisions(operation_id,request_hash,draft_id,revision_id,actor_id,action,reason) VALUES($1,$2,$3,$4,$5,'approved','synthetic approval')",
                    uuid.uuid4(),
                    "b" * 64,
                    draft,
                    revision,
                    admin,
                )
                await db.execute(
                    "INSERT INTO campaign_jobs(id,idempotency_key,campaign_type,banner_url,link_url,status,locked_until,lock_token,created_by,promotion_revision_id) VALUES($1,$1,'new_products','https://example.test/banner','https://example.test/shop','processing',now()+interval '1 hour',$2,$3,$4)",
                    job,
                    lock,
                    admin,
                    revision,
                )
                if decision == "revoked":
                    await db.execute(
                        "INSERT INTO promotion_decisions(operation_id,request_hash,draft_id,revision_id,actor_id,action,reason) VALUES($1,$2,$3,$4,$5,'revoked','synthetic revocation')",
                        uuid.uuid4(),
                        "c" * 64,
                        draft,
                        revision,
                        admin,
                    )
                result = _image_action(image, network, image_url, "campaign", job, lock)
                assert result["result"] == ("completed" if decision == "approved" else "rejected")
                assert await db.fetchval("SELECT status FROM campaign_jobs WHERE id=$1", job) == (
                    "completed" if decision == "approved" else "failed"
                )
                await _expect_rejection(
                    db,
                    f"UPDATE promotion_revisions SET destination_url='changed' WHERE id='{revision}'",
                    "PROMOTION_EVIDENCE_IMMUTABLE",
                )
                await _expect_rejection(
                    db,
                    f"DELETE FROM promotion_revisions WHERE id='{revision}'",
                    "PROMOTION_EVIDENCE_IMMUTABLE",
                )
                await _expect_rejection(
                    db,
                    f"UPDATE promotion_decisions SET reason='changed' WHERE revision_id='{revision}'",
                    "PROMOTION_EVIDENCE_IMMUTABLE",
                )
                await _expect_rejection(
                    db,
                    f"DELETE FROM promotion_decisions WHERE revision_id='{revision}'",
                    "PROMOTION_EVIDENCE_IMMUTABLE",
                )
                if role == "candidate" and decision == "approved":
                    schedule_id = await db.fetchval(
                        "INSERT INTO promotion_banner_schedules(revision_id,operation_id,request_hash,version,starts_at,ends_at,created_by) VALUES($1,$2,$3,1,now(),now()+interval '1 hour',$4) RETURNING id",
                        revision,
                        uuid.uuid4(),
                        "d" * 64,
                        admin,
                    )
                    await db.execute(
                        "INSERT INTO promotion_schedule_events(operation_id,request_hash,schedule_id,actor_id,action,reason,snapshot_json) VALUES($1,$2,$3,$4,'scheduled','synthetic schedule','{}'::jsonb)",
                        uuid.uuid4(),
                        "e" * 64,
                        schedule_id,
                        admin,
                    )
                    await _expect_rejection(
                        db,
                        f"UPDATE promotion_schedule_events SET reason='changed' WHERE schedule_id={schedule_id}",
                        "PROMOTION_EVIDENCE_IMMUTABLE",
                    )
                    await _expect_rejection(
                        db,
                        f"DELETE FROM promotion_schedule_events WHERE schedule_id={schedule_id}",
                        "PROMOTION_EVIDENCE_IMMUTABLE",
                    )
        await _expect_rejection(
            db,
            "UPDATE system_settings SET value='true'::json WHERE key='promo_banner_active'",
            "PROMOTION_WORKFLOW_REQUIRED",
        )
        await _expect_rejection(
            db,
            f"INSERT INTO campaign_jobs(id,idempotency_key,campaign_type,banner_url,link_url,created_by) VALUES('unapproved','unapproved','new_products','x','y',{admin})",
            "APPROVED_PROMOTION_REQUIRED",
        )
        assert (
            json.loads(
                await db.fetchval(
                    "SELECT settings_json::text FROM promotion_legacy_banner_snapshot WHERE id=1"
                )
            )
            == banner
        )
        assert {
            row["campaign_job_id"]: json.loads(row["campaign_json"])
            for row in await db.fetch(
                "SELECT campaign_job_id,campaign_json::text FROM promotion_legacy_campaign_snapshot"
            )
        } == jobs
        assert [
            await _json_rows(db, query) for query in (task_sql, comments_sql, receipts_sql)
        ] == task_facts
        assert await _json_rows(db, preferences_sql) == preference_facts
        assert await _json_rows(db, outbox_sql) == outbox_before
        assert _source_manifests() == (candidate_source, fallback_source)
    finally:
        await db.close()

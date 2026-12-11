"""078 data survives 079, retained downgrade and re-upgrade with no new authority."""

import importlib
import json
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.modules.whatsapp.models import (
    WhatsAppAction,
    WhatsAppCampaign,
    WhatsAppCampaignRecipient,
    WhatsAppOutbox,
)
from app.platform.database.database import engine
from app.platform.settings.secrets import encrypt_secret
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError

pytestmark = pytest.mark.integration


def _migrate(connection, revision, direction="upgrade"):
    migration = importlib.import_module(f"app.migrations.versions.{revision}")
    with Operations.context(MigrationContext.configure(connection)):
        getattr(migration, direction)()


@pytest.fixture
async def db_078():
    # A private transactional schema keeps the real Alembic operations off the
    # shared head tables, including when the test is interrupted or fails.
    async with engine.connect() as db:
        tx = await db.begin()
        try:
            schema = "wa079_" + uuid4().hex
            await db.exec_driver_sql(f'CREATE SCHEMA "{schema}"')
            await db.exec_driver_sql(f'SET LOCAL search_path TO "{schema}"')
            for name, kind, value in (
                ("orders", "bigint", "1"),
                ("portal_users", "bigint", "1"),
                ("promotion_revisions", "varchar(36)", "'test-revision'"),
            ):
                await db.exec_driver_sql(f"CREATE TABLE {name} (id {kind} PRIMARY KEY)")
                await db.exec_driver_sql(f"INSERT INTO {name} VALUES ({value})")
            await db.run_sync(_migrate, "078_whatsapp_commerce")
            yield db
        finally:
            await tx.rollback()


async def _legacy_rows(db):
    ids = {key: uuid4() for key in ("conv", "link", "intent", "campaign", "job", "attempt", "idem")}
    for stmt in (
        "INSERT INTO whatsapp_conversations(id,phone_number_id,sender_digest) VALUES (:conv,'test','synthetic')",
        "INSERT INTO whatsapp_buyer_links(id,conversation_id,buyer_id,auth_subject,sender_digest,authorized_at,expires_at) "
        "VALUES (:link,:conv,1,'subject','synthetic',now(),now()+interval '1 day')",
        "INSERT INTO whatsapp_actions(action_hash,conversation_id,conversation_version,link_version,purpose,target_id,expires_at) "
        "VALUES ('action',:conv,1,1,'confirm_checkout','opaque',now()+interval '5 min')",
        "INSERT INTO whatsapp_checkout_intents(id,link_id,buyer_id,conversation_id,cart_version,quote_revision,expires_at,idempotency_key,order_id) "
        "VALUES (:intent,:link,1,:conv,1,'1',now(),:idem,1)",
        "INSERT INTO whatsapp_order_attributions(order_id,checkout_intent_id) VALUES (1,:intent)",
        "INSERT INTO whatsapp_outbox(id,delivery_key,phone_number_id,conversation_id,purpose,payload_kind,expires_at,send_attempt_id,provider_message_id,status) "
        "VALUES (:job,'delivery','test',:conv,'service','text',now(),:attempt,'wamid.synthetic','accepted')",
        "INSERT INTO whatsapp_campaigns(id,revision_id,revision_hash,template_name,template_locale,operator_id,preview_digest,status) "
        "VALUES (:campaign,'test-revision','revision','first_mapping','ta_LK',1,'preview','legacy')",
        "INSERT INTO whatsapp_campaign_recipients(campaign_id,buyer_id,link_id,link_version,status) VALUES (:campaign,1,:link,1,'legacy')",
    ):
        await db.execute(text(stmt), ids)
    return ids


async def _snapshot(db):
    return {
        table: (await db.exec_driver_sql(f"SELECT to_jsonb(t) FROM {table} t ORDER BY to_jsonb(t)"))
        .scalars()
        .all()
        for table in (
            await db.exec_driver_sql(
                "SELECT tablename FROM pg_tables WHERE schemaname=current_schema() AND tablename LIKE 'whatsapp_%'"
            )
        ).scalars()
    }


async def test_retained_schema_and_receipts(db_078):
    db = db_078
    ids = await _legacy_rows(db)
    before = await _snapshot(db)
    assert len(before) == 12
    await db.run_sync(_migrate, "079_whatsapp_completion")
    after = await _snapshot(db)
    assert after.keys() == before.keys()
    for table, old_rows in before.items():
        assert len(after[table]) == len(old_rows)
        for old, new in zip(old_rows, after[table], strict=True):
            assert {key: new[key] for key in old} == old
            assert all(new[key] is None for key in new.keys() - old.keys())

    # No review reconstructed from the old template_locale, match count, link
    # version alone, or immutable order/send identities. Store genuinely new
    # evidence and purge disposable ciphertext without changing its identity.
    await db.execute(
        text(
            "INSERT INTO whatsapp_outbox(id,delivery_key,phone_number_id,conversation_id,purpose,payload_kind,"
            "payload_ciphertext,payload_digest,expires_at) VALUES (:id,'new','test',:conv,'staff_reply','text',:body,:digest,now())"
        ),
        {**ids, "id": uuid4(), "body": encrypt_secret('"test"'), "digest": "d" * 64},
    )
    await db.exec_driver_sql(
        "UPDATE whatsapp_outbox SET payload_ciphertext=NULL WHERE delivery_key='new'"
    )
    await db.execute(
        text(
            "INSERT INTO whatsapp_actions(action_hash,conversation_id,conversation_version,link_id,link_version,purpose,context_ciphertext,expires_at) "
            "VALUES ('new',:conv,1,:link,1,'view_product',:context,now()+interval '5 minutes')"
        ),
        {**ids, "context": encrypt_secret('{"version":1,"cursor":"synthetic"}')},
    )
    await db.execute(
        text(
            "INSERT INTO whatsapp_campaigns(id,revision_id,revision_hash,template_name,template_locale,operator_id,preview_digest,status,review_ciphertext) "
            "VALUES (:id,'test-revision','revision','first_mapping','ta_LK',1,'preview','queued',:review)"
        ),
        {"id": (reviewed := uuid4()), "review": encrypt_secret('{"locales":["ta"],"count":1}')},
    )
    await db.execute(
        text(
            "INSERT INTO whatsapp_campaign_recipients(campaign_id,buyer_id,link_id,link_version,status,consent_version,locale) "
            "VALUES (:id,1,:link,1,'queued',1,'ta')"
        ),
        {"id": reviewed, **ids},
    )
    qualified = await _snapshot(db)
    await db.run_sync(_migrate, "079_whatsapp_completion", "downgrade")
    assert await _snapshot(db) == qualified
    await db.run_sync(_migrate, "079_whatsapp_completion")
    assert await _snapshot(db) == qualified
    assert qualified["whatsapp_checkout_intents"] == before["whatsapp_checkout_intents"]
    assert qualified["whatsapp_order_attributions"] == before["whatsapp_order_attributions"]

    # Compare physical column types and nullability using the same PG dialect.
    def check_metadata(connection):
        inspector = inspect(connection)
        for model in (WhatsAppAction, WhatsAppCampaign, WhatsAppOutbox, WhatsAppCampaignRecipient):
            table = model.__table__
            columns = inspector.get_columns(
                table.name, schema=connection.scalar(text("SELECT current_schema()"))
            )
            assert {
                c["name"]: (str(c["type"].compile(dialect=connection.dialect)), c["nullable"])
                for c in columns
            } == {
                c.name: (str(c.type.compile(dialect=connection.dialect)), c.nullable)
                for c in table.columns
            }

    await db.run_sync(check_metadata)


async def test_postgres_enforces_review_bounds_and_immutable_digest(db_078):
    db = db_078
    ids = await _legacy_rows(db)
    await db.run_sync(_migrate, "079_whatsapp_completion")
    await db.exec_driver_sql("UPDATE whatsapp_campaigns SET status='queued'")
    await db.exec_driver_sql("UPDATE whatsapp_campaign_recipients SET status='queued'")
    insert_job = text(
        "INSERT INTO whatsapp_outbox(id,delivery_key,phone_number_id,conversation_id,purpose,payload_kind,expires_at,payload_digest) "
        "VALUES (gen_random_uuid(),:key,'test',:conv,'service','text',now(),:digest)"
    )
    await db.execute(insert_job, {**ids, "key": "test", "digest": "a" * 64})
    with pytest.raises(IntegrityError, match="digest_format"):
        async with db.begin_nested():
            await db.execute(insert_job, {**ids, "key": "other", "digest": "X" * 64})
    for stmt, error in (
        ("UPDATE whatsapp_actions SET link_id=gen_random_uuid()", "fk_whatsapp_actions_link_id"),
        ("UPDATE whatsapp_actions SET link_id=:link,link_version=NULL", "link_binding"),
        ("UPDATE whatsapp_actions SET link_version=0", "action_versions"),
        ("UPDATE whatsapp_actions SET context_ciphertext=repeat('x',16385)", "context_size"),
        ("UPDATE whatsapp_campaigns SET review_ciphertext=repeat('x',65537)", "review_size"),
        ("UPDATE whatsapp_campaigns SET status='running'", "campaigns_state"),
        ("UPDATE whatsapp_campaigns SET cancelled_at=now()", "cancellation"),
        (
            "UPDATE whatsapp_campaigns SET status='cancelled',cancelled_at='infinity'",
            "cancellation",
        ),
        (
            "UPDATE whatsapp_campaigns SET status='cancelled',cancelled_at=created_at-interval '1 second'",
            "cancellation",
        ),
        ("UPDATE whatsapp_campaign_recipients SET status='sending'", "recipients_state"),
        (
            "UPDATE whatsapp_campaign_recipients SET locale='ta',consent_version=0",
            "consent_version",
        ),
        (
            "UPDATE whatsapp_campaign_recipients SET locale='xx',consent_version=1",
            "recipients_locale",
        ),
        ("UPDATE whatsapp_campaign_recipients SET consent_version=42", "review_binding"),
        ("UPDATE whatsapp_outbox SET payload_digest=NULL WHERE delivery_key='test'", "immutable"),
        (
            "UPDATE whatsapp_outbox SET payload_digest=repeat('b',64) WHERE delivery_key='test'",
            "immutable",
        ),
        (
            "UPDATE whatsapp_outbox SET payload_digest=repeat('b',64) WHERE delivery_key='delivery'",
            "immutable",
        ),
    ):
        with pytest.raises(IntegrityError, match=error):
            async with db.begin_nested():
                await db.execute(text(stmt), ids)
    await db.exec_driver_sql("UPDATE whatsapp_campaigns SET status='cancelled',cancelled_at=now()")


async def test_campaign_work_plan_uses_only_reviewed_open_rows(db_078):
    db = db_078
    ids = await _legacy_rows(db)
    await db.run_sync(_migrate, "079_whatsapp_completion")
    await db.exec_driver_sql("""INSERT INTO whatsapp_campaigns
        (id,revision_id,revision_hash,template_name,template_locale,operator_id,preview_digest,status,review_ciphertext)
        SELECT gen_random_uuid(),'test-revision','hash','mapping','en',1,'preview',
               CASE WHEN n%100=0 THEN 'queued' ELSE 'completed' END,
               CASE WHEN n%200=0 THEN NULL ELSE 'test-ciphertext' END FROM generate_series(1,10000) n""")
    await db.exec_driver_sql("ANALYZE whatsapp_campaigns")
    query = "SELECT id FROM whatsapp_campaigns WHERE review_ciphertext IS NOT NULL AND status IN ('queued','processing') ORDER BY created_at,id LIMIT 25 FOR UPDATE SKIP LOCKED"
    plan = (
        await db.exec_driver_sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query)
    ).scalar_one()
    assert plan[0]["Plan"]["Actual Rows"] == 25
    assert '"Index Name": "ix_wa_campaign_work"' in json.dumps(plan)
    assert ids["campaign"] not in (await db.exec_driver_sql(query)).scalars().all()

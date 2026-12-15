"""Synthetic fixtures/measurements for the private WC-027 runner. No standalone DB CLI."""

from __future__ import annotations

import hashlib
import json
from uuid import UUID


def require(condition, message):
    if not condition:
        raise ValueError(message)


PRE_TABLES = (
    "audit_events",
    "meta_facebook_publication_attempts",
    "orders",
    "media_assets",
)
WA_TABLES = tuple(
    "whatsapp_" + name
    for name in (
        "conversations",
        "buyer_links",
        "link_challenges",
        "consents",
        "actions",
        "inbound_events",
        "checkout_intents",
        "order_attributions",
        "messages",
        "outbox",
        "campaigns",
        "campaign_recipients",
    )
)
ADDITIONS = {
    "whatsapp_actions": ["link_id", "context_ciphertext"],
    "whatsapp_outbox": ["payload_digest"],
    "whatsapp_campaigns": ["review_ciphertext", "cancelled_at"],
    "whatsapp_campaign_recipients": ["consent_version", "locale"],
}
INDEXES = {
    "ix_wa_campaign_work",
    "ix_wa_action_expiry",
    "ix_wa_checkout_expiry",
    "ix_wa_campaign_recipient_state",
    "ix_wa_outbox_due",
    "ix_wa_outbox_cooldown",
    "ix_wa_inbound_claim",
    "uq_wa_link_active_buyer",
    "uq_wa_link_active_conversation",
    "uq_wa_challenge_pending",
    "ix_meta_facebook_attempt_history",
    "ix_meta_facebook_attempt_intent",
}
CONSTRAINTS = {
    "ck_whatsapp_actions_link_binding",
    "ck_whatsapp_actions_context_size",
    "fk_whatsapp_actions_link_id_whatsapp_buyer_links",
    "ck_whatsapp_outbox_digest_format",
    "ck_whatsapp_campaigns_review_size",
    "ck_whatsapp_campaigns_cancellation",
    "ck_whatsapp_campaigns_state",
    "ck_whatsapp_campaign_recipients_state",
    "ck_whatsapp_campaign_recipients_review_binding",
    "ck_whatsapp_campaign_recipients_consent_version",
    "ck_whatsapp_campaign_recipients_locale",
    "uq_whatsapp_checkout_intents_idempotency_key",
    "uq_whatsapp_checkout_intents_order_id",
    "uq_whatsapp_outbox_send_attempt_id",
    "uq_whatsapp_outbox_delivery_key",
    "uq_wa_outbox_provider_message",
    "uq_whatsapp_order_attributions_checkout_intent_id",
    "uq_wa_message_provider_id",
    "uq_wa_inbound_event",
}
MEDIA = b"synthetic wc027 media fixture\n"
MEDIA_FILENAME = "synthetic-wc027.bin"


async def seed_077(db):
    async with db.transaction():
        await db.execute("""
            INSERT INTO portal_users(id,business_name,contact_name,role,status)
                VALUES(927,'Synthetic','Synthetic','buyer','active');
            INSERT INTO products(id,sku,name,category,description,pack,price,stock,reserved_stock,order_increment,minimum_order,active)
                VALUES(927,'SYNTHETIC-927','Synthetic','GENERAL HOUSEHOLDS','Synthetic','case',1,1,0,1,1,true);
            INSERT INTO orders(id,order_number,buyer_id,total_amount,status,item_count,currency)
                VALUES(927,'SYNTHETIC-927',927,1,'submitted',1,'LKR');
            INSERT INTO promotion_drafts(id,created_by) VALUES('probe-draft',927);
            INSERT INTO promotion_revisions(id,draft_id,version,operation_id,request_hash,created_by,product_id,
                product_name_snapshot,asset_url_snapshot,destination_url,captions_json,campaign_type,audience_criteria,content_hash)
                VALUES('probe-revision','probe-draft',1,gen_random_uuid(),repeat('a',64),927,927,
                'Synthetic','/synthetic','/synthetic','{}','new_products','{}',repeat('a',64));
            INSERT INTO meta_facebook_page_connections(page_id,page_name,connected,connected_by)
                VALUES('927','Synthetic',false,927);
            INSERT INTO meta_facebook_publication_attempts(operation_id,page_id,revision_id,request_hash,language,status,error_code,actor_id)
                VALUES(gen_random_uuid(),'927','probe-revision',repeat('a',64),'ta','unknown','publication_unconfirmed',927);
            INSERT INTO audit_events(event_type,actor_id) VALUES('synthetic.wc027',927);
        """)
        await db.execute(
            """INSERT INTO media_assets(filename,object_key,public_url,mime_type,size_bytes,status,enhancement_status,source_sha256)
            VALUES($1,$1,'/synthetic','application/octet-stream',$2,'active','not_started',$3)""",
            MEDIA_FILENAME,
            len(MEDIA),
            hashlib.sha256(MEDIA).hexdigest(),
        )


async def seed_078(db, *, after_review_migration=False):
    campaign_state = "completed" if after_review_migration else "unreviewed_legacy"
    recipient_state = "delivered" if after_review_migration else "legacy"
    # Explicit identifiers exist only inside a newly initialized, private cluster.
    conv, link, intent, job, event, campaign = [str(UUID(int=i)) for i in range(1, 7)]
    async with db.transaction():
        await db.execute(f"""
            INSERT INTO whatsapp_conversations(id,phone_number_id,sender_digest) VALUES ('{conv}','test','synthetic');
            INSERT INTO whatsapp_buyer_links(id,conversation_id,buyer_id,auth_subject,sender_digest,authorized_at,expires_at)
                VALUES('{link}','{conv}',927,'synthetic','synthetic',now(),now()+interval '1 day');
            INSERT INTO whatsapp_link_challenges(challenge_hash,conversation_id,expires_at) VALUES('synthetic','{conv}',now()+interval '5 min');
            INSERT INTO whatsapp_consents(buyer_id,sender_digest,purpose,source,policy_version) VALUES(927,'synthetic','marketing','test','1');
            INSERT INTO whatsapp_inbound_events(id,phone_number_id,event_key,event_type,provider_at,conversation_id)
                VALUES('{event}','test','synthetic','message',now(),'{conv}');
            INSERT INTO whatsapp_checkout_intents(id,link_id,buyer_id,conversation_id,cart_version,quote_revision,expires_at,idempotency_key,order_id)
                VALUES('{intent}','{link}',927,'{conv}',1,'1',now(),gen_random_uuid(),927);
            INSERT INTO whatsapp_order_attributions(order_id,checkout_intent_id) VALUES(927,'{intent}');
            INSERT INTO whatsapp_actions(action_hash,conversation_id,link_version,conversation_version,purpose,expires_at,consumed_at,result_id)
                VALUES('synthetic','{conv}',1,1,'confirm_checkout',now(),now(),'{intent}');
            INSERT INTO whatsapp_outbox(id,delivery_key,phone_number_id,conversation_id,purpose,payload_kind,expires_at,send_attempt_id,status)
                VALUES('{job}','synthetic','test','{conv}','service','text',now(),gen_random_uuid(),'unknown'),
                      (gen_random_uuid(),'pending','test','{conv}','service','text',now()+interval '1 day',NULL,'queued');
            INSERT INTO whatsapp_messages(id,conversation_id,phone_number_id,direction,message_type,outbox_id,status)
                VALUES(gen_random_uuid(),'{conv}','test','outbound','text','{job}','unknown');
            INSERT INTO whatsapp_campaigns(id,revision_id,revision_hash,template_name,template_locale,operator_id,preview_digest,status)
                VALUES('{campaign}','probe-revision','test','test','ta',927,'test','{campaign_state}');
            INSERT INTO whatsapp_campaign_recipients(campaign_id,buyer_id,link_id,link_version,status)
                VALUES('{campaign}',927,'{link}',1,'{recipient_state}');
        """)


async def snapshot(db, tables, *, advanced=False):
    result = {}
    for table in tables:
        require(table in PRE_TABLES + WA_TABLES, "unknown probe table")
        rows = [
            json.loads(row[0])
            for row in await db.fetch(f"SELECT to_jsonb(t) FROM {table} t")
        ]
        require(rows, "missing synthetic fixture")
        if advanced:
            for row in rows:
                for key in ADDITIONS.get(table, ()):
                    require(
                        row.pop(key) is None,
                        "historic row acquired new review authority",
                    )
        raw = json.dumps(
            sorted(json.dumps(row, sort_keys=True) for row in rows)
        ).encode()
        result[table] = {"count": len(rows), "sha256": hashlib.sha256(raw).hexdigest()}
    return result


async def check_structure(db):
    indexes = {
        row[0]
        for row in await db.fetch("""SELECT i.indexrelid::regclass::text FROM pg_index i
        WHERE i.indisvalid AND i.indisready AND i.indrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace)""")
    }
    constraints = {
        row[0]
        for row in await db.fetch(
            "SELECT conname FROM pg_constraint WHERE connamespace='public'::regnamespace AND conenforced"
        )
    }
    require(
        INDEXES <= indexes and CONSTRAINTS <= constraints,
        "missing or inactive recovery schema guard",
    )
    require(
        await db.fetchval("""SELECT count(*) FROM pg_trigger WHERE tgrelid='whatsapp_outbox'::regclass
        AND tgname='whatsapp_outbox_digest_immutable' AND tgenabled IN ('O','A')""")
        == 1,
        "missing or disabled identity trigger",
    )
    import asyncpg

    for sql, error in (
        (
            "UPDATE whatsapp_outbox SET payload_digest=repeat('a',64)",
            asyncpg.CheckViolationError,
        ),
        (
            "UPDATE whatsapp_campaign_recipients SET locale='xx',status='queued',consent_version=1",
            asyncpg.CheckViolationError,
        ),
        (
            "UPDATE whatsapp_actions SET link_id=gen_random_uuid()",
            asyncpg.ForeignKeyViolationError,
        ),
        (
            "UPDATE whatsapp_outbox SET delivery_key='synthetic' WHERE delivery_key='pending'",
            asyncpg.UniqueViolationError,
        ),
    ):
        try:
            async with db.transaction():
                await db.execute(sql)
                raise ValueError("database accepted forbidden receipt mutation")
        except error:
            pass


async def media_reference(db, folder):
    row = await db.fetchrow(
        "SELECT object_key,size_bytes,source_sha256 FROM media_assets WHERE object_key=$1",
        MEDIA_FILENAME,
    )
    require(row is not None, "missing restored media reference")
    data = (folder / MEDIA_FILENAME).read_bytes()
    require(
        (len(data), hashlib.sha256(data).hexdigest()) == (row[1], row[2]),
        "restored media mismatch",
    )


async def buyer_profiles(db, action):
    """Profile 8 runs only in the private synthetic cluster."""
    import asyncpg

    async def buyer_row(key):
        row = await db.fetchval(
            "SELECT to_jsonb(u) FROM portal_users u WHERE id=$1", key
        )
        require(row is not None, "missing synthetic buyer")
        return {"count": 1, "sha256": hashlib.sha256(row.encode()).hexdigest()}

    result: dict[str, object] = {"legacy_buyer": await buyer_row(927)}
    if action in ("seed079", "baseline079"):
        return result
    await check_structure(db)
    if action == "check080":
        await db.execute(
            "INSERT INTO portal_users(id,role,status) VALUES (928,'buyer','pending_approval')"
        )
    require(
        await db.fetchval("""SELECT role='buyer' AND status='pending_approval'
        AND business_name IS NULL AND contact_name IS NULL FROM portal_users WHERE id=928"""),
        "incomplete buyer lost or modified",
    )
    for role in ("admin", "super_admin", "catalog_staff"):
        for column in ("business_name", "contact_name"):
            try:
                async with db.transaction():
                    await db.execute(
                        f"INSERT INTO portal_users(id,role,status,{column}) VALUES(929,$1,'active','Staff')",
                        role,
                    )
                    raise ValueError("missing staff name accepted")
            except asyncpg.CheckViolationError as exc:
                require(
                    getattr(exc, "constraint_name", None) == "staff_names_required",
                    "wrong staff safeguard",
                )
    result["staff_guard"] = True
    result["incomplete_buyer"] = await buyer_row(928)
    return result

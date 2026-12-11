"""Add nullable WhatsApp review evidence without inventing historical authority.

Source fallback keeps this schema and all receipts. The channel must remain
disabled on older source: its writers cannot enforce the new review contract.
"""

from alembic import op

revision = "079_whatsapp_completion"
down_revision = "078_whatsapp_commerce"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "079_whatsapp_completion",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": [
        "downgrade_preserves_whatsapp_review_and_delivery_evidence",
        "previous_channel_writer_cannot_verify_review_evidence",
    ],
    "downgrade_strategy": "irreversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}


def upgrade() -> None:
    # Each nullable column and its constraints are created together. Re-running
    # after a retained downgrade neither rewrites rows nor duplicates constraints.
    op.execute("""ALTER TABLE whatsapp_actions
        ADD COLUMN IF NOT EXISTS link_id UUID
            CONSTRAINT fk_whatsapp_actions_link_id_whatsapp_buyer_links REFERENCES whatsapp_buyer_links (id)
            CONSTRAINT ck_whatsapp_actions_link_binding CHECK (link_id IS NULL OR link_version IS NOT NULL),
        ADD COLUMN IF NOT EXISTS context_ciphertext TEXT
            CONSTRAINT ck_whatsapp_actions_context_size CHECK (octet_length(context_ciphertext) BETWEEN 1 AND 16384)
    """)
    op.execute("""ALTER TABLE whatsapp_outbox
        ADD COLUMN IF NOT EXISTS payload_digest VARCHAR(64)
            CONSTRAINT ck_whatsapp_outbox_digest_format CHECK (payload_digest ~ '^[0-9a-f]{64}$')
    """)
    # The 078 due index intentionally excludes terminal failures. Retained
    # failures must not turn every dispatch claim into a receipt-history scan.
    op.execute("""CREATE INDEX IF NOT EXISTS ix_wa_outbox_cooldown
        ON whatsapp_outbox (phone_number_id, due_at)
        WHERE status='failed' AND error_code='rate_limited'""")
    op.execute("""CREATE OR REPLACE FUNCTION reject_whatsapp_payload_digest_change()
        RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
            RAISE EXCEPTION 'WhatsApp payload identity is immutable' USING ERRCODE = '23514';
        END $$""")
    op.execute("""CREATE OR REPLACE TRIGGER whatsapp_outbox_digest_immutable
        BEFORE UPDATE OF payload_digest ON whatsapp_outbox FOR EACH ROW
        WHEN (OLD.payload_digest IS DISTINCT FROM NEW.payload_digest)
        EXECUTE FUNCTION reject_whatsapp_payload_digest_change()""")
    op.execute("""ALTER TABLE whatsapp_campaigns
        ADD COLUMN IF NOT EXISTS review_ciphertext TEXT
            CONSTRAINT ck_whatsapp_campaigns_review_size CHECK (octet_length(review_ciphertext) BETWEEN 1 AND 65536),
        ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ
            CONSTRAINT ck_whatsapp_campaigns_cancellation CHECK (cancelled_at IS NULL OR
                (isfinite(cancelled_at) AND cancelled_at >= created_at AND status = 'cancelled'))
    """)
    # 078 did not constrain status. Preserve unknown historic states verbatim,
    # but enforce the finite vocabulary for every insert/update going forward.
    op.execute("""DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'whatsapp_campaigns'::regclass
                       AND conname = 'ck_whatsapp_campaigns_state') THEN
            ALTER TABLE whatsapp_campaigns ADD CONSTRAINT ck_whatsapp_campaigns_state
                CHECK (status IN ('queued','processing','completed','cancelled')) NOT VALID;
        END IF;
    END $$""")
    op.execute("""ALTER TABLE whatsapp_campaign_recipients
        ADD COLUMN IF NOT EXISTS consent_version INTEGER
            CONSTRAINT ck_whatsapp_campaign_recipients_consent_version CHECK (consent_version > 0),
        ADD COLUMN IF NOT EXISTS locale VARCHAR(2)
            CONSTRAINT ck_whatsapp_campaign_recipients_locale CHECK (locale IN ('en','ta','si'))
            CONSTRAINT ck_whatsapp_campaign_recipients_review_binding CHECK ((locale IS NULL) = (consent_version IS NULL))
    """)
    op.execute("""DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'whatsapp_campaign_recipients'::regclass
                       AND conname = 'ck_whatsapp_campaign_recipients_state') THEN
            ALTER TABLE whatsapp_campaign_recipients ADD CONSTRAINT ck_whatsapp_campaign_recipients_state
                CHECK (status IN ('queued','enqueued','accepted','delivered','read','failed','unknown','cancelled')) NOT VALID;
        END IF;
    END $$""")
    # 078 already indexes due outbox work, expiring actions/checkout intents,
    # and recipient membership per campaign/status. It lacks the parent claim.
    op.execute("""CREATE INDEX IF NOT EXISTS ix_wa_campaign_work ON whatsapp_campaigns (created_at,id)
        WHERE review_ciphertext IS NOT NULL AND status IN ('queued','processing')""")


def downgrade() -> None:
    # The supported application fallback uses the advanced schema, not a DB rewind.
    pass

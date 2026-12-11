"""Add empty WhatsApp channel storage and preserve durable receipts on rollback."""

from alembic import op

revision = "078_whatsapp_commerce"
down_revision = "077_facebook_publication_history"
branch_labels = None
depends_on = None
migration_safety = {
    "revision": "078_whatsapp_commerce",
    "classification": "high_risk",
    "previous_release_compatible": False,
    "destructive_operations": [
        "downgrade_preserves_whatsapp_receipts",
        "previous_worker_cannot_reconcile_active_whatsapp_delivery",
    ],
    "downgrade_strategy": "irreversible",
    "requires_recovery_point": True,
    "recovery_strategy": "recovery_controlled_release",
}


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_conversations (
        id UUID NOT NULL, 
        phone_number_id VARCHAR(32) NOT NULL, 
        sender_digest VARCHAR(64) NOT NULL, 
        sender_ciphertext TEXT, 
        locale VARCHAR(2) DEFAULT 'en' NOT NULL, 
        state VARCHAR(32) DEFAULT 'unlinked' NOT NULL, 
        version INTEGER DEFAULT '1' NOT NULL, 
        last_inbound_at TIMESTAMP WITH TIME ZONE, 
        assignee_id BIGINT, 
        human_mode BOOLEAN DEFAULT 'false' NOT NULL, 
        last_activity_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
        CONSTRAINT pk_whatsapp_conversations PRIMARY KEY (id), 
        CONSTRAINT uq_wa_conversation_sender UNIQUE (phone_number_id, sender_digest), 
        CONSTRAINT ck_whatsapp_conversations_ck_wa_conversation CHECK (locale IN ('en','ta','si') AND version > 0), 
        CONSTRAINT fk_whatsapp_conversations_assignee_id_portal_users FOREIGN KEY(assignee_id) REFERENCES portal_users (id)
        )
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_wa_conversation_activity ON whatsapp_conversations (last_activity_at, id)
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_link_challenges (
        challenge_hash VARCHAR(64) NOT NULL, 
        conversation_id UUID NOT NULL, 
        issued_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
        consumed_at TIMESTAMP WITH TIME ZONE, 
        CONSTRAINT pk_whatsapp_link_challenges PRIMARY KEY (challenge_hash), 
        CONSTRAINT ck_whatsapp_link_challenges_ck_wa_challenge_lifetime CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '10 minutes'), 
        CONSTRAINT fk_whatsapp_link_challenges_conversation_id_whatsapp_co_4bcb FOREIGN KEY(conversation_id) REFERENCES whatsapp_conversations (id)
        )
        """
    )
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_challenge_pending ON whatsapp_link_challenges (conversation_id) WHERE consumed_at IS NULL
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_buyer_links (
        id UUID NOT NULL, 
        conversation_id UUID NOT NULL, 
        buyer_id BIGINT NOT NULL, 
        auth_subject VARCHAR(64) NOT NULL, 
        sender_digest VARCHAR(64) NOT NULL, 
        session_ciphertext TEXT, 
        authorized_at TIMESTAMP WITH TIME ZONE NOT NULL, 
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
        revoked_at TIMESTAMP WITH TIME ZONE, 
        version INTEGER DEFAULT '1' NOT NULL, 
        CONSTRAINT pk_whatsapp_buyer_links PRIMARY KEY (id), 
        CONSTRAINT ck_whatsapp_buyer_links_ck_wa_link_validity CHECK (version > 0 AND expires_at > authorized_at), 
        CONSTRAINT fk_whatsapp_buyer_links_conversation_id_whatsapp_conversations FOREIGN KEY(conversation_id) REFERENCES whatsapp_conversations (id), 
        CONSTRAINT fk_whatsapp_buyer_links_buyer_id_portal_users FOREIGN KEY(buyer_id) REFERENCES portal_users (id)
        )
        """
    )
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_link_active_buyer ON whatsapp_buyer_links (buyer_id) WHERE revoked_at IS NULL
        """
    )
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_link_active_conversation ON whatsapp_buyer_links (conversation_id) WHERE revoked_at IS NULL
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_consents (
        buyer_id BIGINT NOT NULL, 
        sender_digest VARCHAR(64) NOT NULL, 
        purpose VARCHAR(16) NOT NULL, 
        granted_at TIMESTAMP WITH TIME ZONE, 
        revoked_at TIMESTAMP WITH TIME ZONE, 
        source VARCHAR(24) NOT NULL, 
        policy_version VARCHAR(24) NOT NULL, 
        version INTEGER DEFAULT '1' NOT NULL, 
        CONSTRAINT pk_whatsapp_consents PRIMARY KEY (buyer_id, sender_digest, purpose), 
        CONSTRAINT ck_whatsapp_consents_ck_wa_consent CHECK (purpose IN ('order_updates','marketing') AND version > 0), 
        CONSTRAINT fk_whatsapp_consents_buyer_id_portal_users FOREIGN KEY(buyer_id) REFERENCES portal_users (id)
        )
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_inbound_events (
        id UUID NOT NULL, 
        phone_number_id VARCHAR(32) NOT NULL, 
        event_key VARCHAR(64) NOT NULL, 
        conversation_id UUID, 
        event_type VARCHAR(16) NOT NULL, 
        provider_at TIMESTAMP WITH TIME ZONE NOT NULL, 
        payload_ciphertext TEXT, 
        received_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
        processed_at TIMESTAMP WITH TIME ZONE, 
        lease_token UUID, 
        lease_expires_at TIMESTAMP WITH TIME ZONE, 
        attempts INTEGER DEFAULT '0' NOT NULL, 
        outcome VARCHAR(32), 
        CONSTRAINT pk_whatsapp_inbound_events PRIMARY KEY (id), 
        CONSTRAINT uq_wa_inbound_event UNIQUE (phone_number_id, event_key), 
        CONSTRAINT ck_whatsapp_inbound_events_ck_wa_inbound_event CHECK (event_type IN ('message','status') AND attempts >= 0), 
        CONSTRAINT fk_whatsapp_inbound_events_conversation_id_whatsapp_con_667f FOREIGN KEY(conversation_id) REFERENCES whatsapp_conversations (id)
        )
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_wa_inbound_claim ON whatsapp_inbound_events (received_at, id) WHERE processed_at IS NULL
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_actions (
        action_hash VARCHAR(64) NOT NULL, 
        conversation_id UUID NOT NULL, 
        link_version INTEGER, 
        conversation_version INTEGER NOT NULL, 
        purpose VARCHAR(32) NOT NULL, 
        target_id VARCHAR(64), 
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
        consumed_at TIMESTAMP WITH TIME ZONE, 
        result_id UUID, 
        CONSTRAINT pk_whatsapp_actions PRIMARY KEY (action_hash), 
        CONSTRAINT ck_whatsapp_actions_ck_wa_action_versions CHECK (conversation_version > 0 AND (link_version IS NULL OR link_version > 0)), 
        CONSTRAINT fk_whatsapp_actions_conversation_id_whatsapp_conversations FOREIGN KEY(conversation_id) REFERENCES whatsapp_conversations (id)
        )
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_wa_action_expiry ON whatsapp_actions (expires_at)
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_checkout_intents (
        id UUID NOT NULL, 
        link_id UUID NOT NULL, 
        buyer_id BIGINT NOT NULL, 
        conversation_id UUID NOT NULL, 
        cart_version INTEGER NOT NULL, 
        snapshot_ciphertext TEXT, 
        quote_revision VARCHAR(64) NOT NULL, 
        offer_boundary TIMESTAMP WITH TIME ZONE, 
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
        idempotency_key UUID NOT NULL, 
        order_id BIGINT, 
        rejection_code VARCHAR(48), 
        CONSTRAINT pk_whatsapp_checkout_intents PRIMARY KEY (id), 
        CONSTRAINT ck_whatsapp_checkout_intents_ck_wa_checkout_receipt CHECK (cart_version > 0 AND (order_id IS NULL OR rejection_code IS NULL)), 
        CONSTRAINT fk_whatsapp_checkout_intents_link_id_whatsapp_buyer_links FOREIGN KEY(link_id) REFERENCES whatsapp_buyer_links (id), 
        CONSTRAINT fk_whatsapp_checkout_intents_buyer_id_portal_users FOREIGN KEY(buyer_id) REFERENCES portal_users (id), 
        CONSTRAINT fk_whatsapp_checkout_intents_conversation_id_whatsapp_c_985e FOREIGN KEY(conversation_id) REFERENCES whatsapp_conversations (id), 
        CONSTRAINT uq_whatsapp_checkout_intents_idempotency_key UNIQUE (idempotency_key), 
        CONSTRAINT uq_whatsapp_checkout_intents_order_id UNIQUE (order_id), 
        CONSTRAINT fk_whatsapp_checkout_intents_order_id_orders FOREIGN KEY(order_id) REFERENCES orders (id)
        )
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_wa_checkout_expiry ON whatsapp_checkout_intents (expires_at)
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_campaigns (
        id UUID NOT NULL, 
        revision_id VARCHAR(36) NOT NULL, 
        revision_hash VARCHAR(64) NOT NULL, 
        template_name VARCHAR(128) NOT NULL, 
        template_locale VARCHAR(16) NOT NULL, 
        operator_id BIGINT NOT NULL, 
        preview_digest VARCHAR(64) NOT NULL, 
        status VARCHAR(24) NOT NULL, 
        created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
        CONSTRAINT pk_whatsapp_campaigns PRIMARY KEY (id), 
        CONSTRAINT fk_whatsapp_campaigns_revision_id_promotion_revisions FOREIGN KEY(revision_id) REFERENCES promotion_revisions (id), 
        CONSTRAINT fk_whatsapp_campaigns_operator_id_portal_users FOREIGN KEY(operator_id) REFERENCES portal_users (id)
        )
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_outbox (
        id UUID NOT NULL, 
        delivery_key VARCHAR(64) NOT NULL, 
        phone_number_id VARCHAR(32) NOT NULL, 
        conversation_id UUID NOT NULL, 
        link_id UUID, 
        purpose VARCHAR(24) NOT NULL, 
        payload_kind VARCHAR(24) NOT NULL, 
        payload_ciphertext TEXT, 
        due_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
        lease_token UUID, 
        lease_expires_at TIMESTAMP WITH TIME ZONE, 
        send_attempt_id UUID, 
        attempts INTEGER DEFAULT '0' NOT NULL, 
        provider_message_id VARCHAR(256), 
        status VARCHAR(16) DEFAULT 'queued' NOT NULL, 
        error_code VARCHAR(32), 
        CONSTRAINT pk_whatsapp_outbox PRIMARY KEY (id), 
        CONSTRAINT ck_whatsapp_outbox_ck_wa_outbox_status CHECK (status IN ('queued','claimed','sending','accepted','delivered','read','failed','unknown','cancelled')), 
        CONSTRAINT ck_whatsapp_outbox_ck_wa_outbox_attempts CHECK (attempts BETWEEN 0 AND 5), 
        CONSTRAINT uq_wa_outbox_provider_message UNIQUE (phone_number_id, provider_message_id), 
        CONSTRAINT uq_whatsapp_outbox_delivery_key UNIQUE (delivery_key), 
        CONSTRAINT fk_whatsapp_outbox_conversation_id_whatsapp_conversations FOREIGN KEY(conversation_id) REFERENCES whatsapp_conversations (id), 
        CONSTRAINT fk_whatsapp_outbox_link_id_whatsapp_buyer_links FOREIGN KEY(link_id) REFERENCES whatsapp_buyer_links (id), 
        CONSTRAINT uq_whatsapp_outbox_send_attempt_id UNIQUE (send_attempt_id)
        )
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_wa_outbox_due ON whatsapp_outbox (due_at, id) WHERE status IN ('queued','claimed','sending')
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_messages (
        id UUID NOT NULL, 
        conversation_id UUID NOT NULL, 
        phone_number_id VARCHAR(32) NOT NULL, 
        direction VARCHAR(8) NOT NULL, 
        message_type VARCHAR(24) NOT NULL, 
        provider_message_id VARCHAR(256), 
        content_ciphertext TEXT, 
        event_id UUID, 
        outbox_id UUID, 
        status VARCHAR(16) NOT NULL, 
        error_code VARCHAR(32), 
        created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
        CONSTRAINT pk_whatsapp_messages PRIMARY KEY (id), 
        CONSTRAINT uq_wa_message_provider_id UNIQUE (phone_number_id, provider_message_id), 
        CONSTRAINT ck_whatsapp_messages_ck_wa_message_direction CHECK (direction IN ('inbound','outbound')), 
        CONSTRAINT fk_whatsapp_messages_conversation_id_whatsapp_conversations FOREIGN KEY(conversation_id) REFERENCES whatsapp_conversations (id), 
        CONSTRAINT uq_whatsapp_messages_event_id UNIQUE (event_id), 
        CONSTRAINT fk_whatsapp_messages_event_id_whatsapp_inbound_events FOREIGN KEY(event_id) REFERENCES whatsapp_inbound_events (id), 
        CONSTRAINT uq_whatsapp_messages_outbox_id UNIQUE (outbox_id), 
        CONSTRAINT fk_whatsapp_messages_outbox_id_whatsapp_outbox FOREIGN KEY(outbox_id) REFERENCES whatsapp_outbox (id)
        )
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_wa_messages_conversation ON whatsapp_messages (conversation_id, created_at, id)
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_order_attributions (
        order_id BIGINT NOT NULL, 
        checkout_intent_id UUID NOT NULL, 
        source VARCHAR(8) DEFAULT 'whatsapp' NOT NULL, 
        created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
        CONSTRAINT pk_whatsapp_order_attributions PRIMARY KEY (order_id), 
        CONSTRAINT ck_whatsapp_order_attributions_ck_wa_attribution_source CHECK (source = 'whatsapp'), 
        CONSTRAINT fk_whatsapp_order_attributions_order_id_orders FOREIGN KEY(order_id) REFERENCES orders (id), 
        CONSTRAINT uq_whatsapp_order_attributions_checkout_intent_id UNIQUE (checkout_intent_id), 
        CONSTRAINT fk_whatsapp_order_attributions_checkout_intent_id_whats_f819 FOREIGN KEY(checkout_intent_id) REFERENCES whatsapp_checkout_intents (id)
        )
        """
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS whatsapp_campaign_recipients (
        campaign_id UUID NOT NULL, 
        buyer_id BIGINT NOT NULL, 
        link_id UUID NOT NULL, 
        link_version INTEGER NOT NULL, 
        outbox_id UUID, 
        status VARCHAR(16) DEFAULT 'queued' NOT NULL, 
        CONSTRAINT pk_whatsapp_campaign_recipients PRIMARY KEY (campaign_id, buyer_id), 
        CONSTRAINT ck_whatsapp_campaign_recipients_ck_wa_campaign_recipien_17d3 CHECK (link_version > 0), 
        CONSTRAINT fk_whatsapp_campaign_recipients_campaign_id_whatsapp_campaigns FOREIGN KEY(campaign_id) REFERENCES whatsapp_campaigns (id), 
        CONSTRAINT fk_whatsapp_campaign_recipients_buyer_id_portal_users FOREIGN KEY(buyer_id) REFERENCES portal_users (id), 
        CONSTRAINT fk_whatsapp_campaign_recipients_link_id_whatsapp_buyer_links FOREIGN KEY(link_id) REFERENCES whatsapp_buyer_links (id), 
        CONSTRAINT uq_whatsapp_campaign_recipients_outbox_id UNIQUE (outbox_id), 
        CONSTRAINT fk_whatsapp_campaign_recipients_outbox_id_whatsapp_outbox FOREIGN KEY(outbox_id) REFERENCES whatsapp_outbox (id)
        )
        """
    )
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_wa_campaign_recipient_state ON whatsapp_campaign_recipients (campaign_id, status, buyer_id)
        """
    )


def downgrade() -> None:
    # Keep attribution, consent and delivery evidence available to the next release.
    op.execute("SELECT 1")

"""Persistence owned by the WhatsApp channel."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base

_CONVERSATION = "whatsapp_conversations.id"
_LINK = "whatsapp_buyer_links.id"
_BUYER = "portal_users.id"


class WhatsAppConversation(Base):
    __tablename__ = "whatsapp_conversations"
    __table_args__ = (
        UniqueConstraint("phone_number_id", "sender_digest", name="uq_wa_conversation_sender"),
        CheckConstraint("locale IN ('en','ta','si') AND version > 0", name="ck_wa_conversation"),
        Index("ix_wa_conversation_activity", "last_activity_at", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    phone_number_id: Mapped[str] = mapped_column(String(32))
    sender_digest: Mapped[str] = mapped_column(String(64))
    sender_ciphertext: Mapped[str | None] = mapped_column(Text)
    locale: Mapped[str] = mapped_column(String(2), server_default="en")
    state: Mapped[str] = mapped_column(String(32), server_default="unlinked")
    version: Mapped[int] = mapped_column(server_default="1")
    last_inbound_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    assignee_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey(_BUYER))
    human_mode: Mapped[bool] = mapped_column(server_default="false")
    last_activity_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class WhatsAppLinkChallenge(Base):
    __tablename__ = "whatsapp_link_challenges"
    __table_args__ = (
        Index(
            "uq_wa_challenge_pending",
            "conversation_id",
            unique=True,
            postgresql_where=text("consumed_at IS NULL"),
        ),
        CheckConstraint(
            "expires_at > issued_at AND expires_at <= issued_at + interval '10 minutes'",
            name="ck_wa_challenge_lifetime",
        ),
    )

    challenge_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    conversation_id: Mapped[UUID] = mapped_column(ForeignKey(_CONVERSATION))
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WhatsAppBuyerLink(Base):
    __tablename__ = "whatsapp_buyer_links"
    __table_args__ = (
        Index(
            "uq_wa_link_active_conversation",
            "conversation_id",
            unique=True,
            postgresql_where=text("revoked_at IS NULL"),
        ),
        Index(
            "uq_wa_link_active_buyer",
            "buyer_id",
            unique=True,
            postgresql_where=text("revoked_at IS NULL"),
        ),
        CheckConstraint("version > 0 AND expires_at > authorized_at", name="ck_wa_link_validity"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    conversation_id: Mapped[UUID] = mapped_column(ForeignKey(_CONVERSATION))
    buyer_id: Mapped[int] = mapped_column(BigInteger, ForeignKey(_BUYER))
    auth_subject: Mapped[str] = mapped_column(String(64))
    sender_digest: Mapped[str] = mapped_column(String(64))
    session_ciphertext: Mapped[str | None] = mapped_column(Text)
    authorized_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(server_default="1")


class WhatsAppConsent(Base):
    __tablename__ = "whatsapp_consents"
    __table_args__ = (
        CheckConstraint(
            "purpose IN ('order_updates','marketing') AND version > 0", name="ck_wa_consent"
        ),
    )

    buyer_id: Mapped[int] = mapped_column(BigInteger, ForeignKey(_BUYER), primary_key=True)
    sender_digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    purpose: Mapped[str] = mapped_column(String(16), primary_key=True)
    granted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    source: Mapped[str] = mapped_column(String(24))
    policy_version: Mapped[str] = mapped_column(String(24))
    version: Mapped[int] = mapped_column(server_default="1")


class WhatsAppInboundEvent(Base):
    __tablename__ = "whatsapp_inbound_events"
    __table_args__ = (
        UniqueConstraint("phone_number_id", "event_key", name="uq_wa_inbound_event"),
        Index(
            "ix_wa_inbound_claim",
            "received_at",
            "id",
            postgresql_where=text("processed_at IS NULL"),
        ),
        CheckConstraint(
            "event_type IN ('message','status') AND attempts >= 0", name="ck_wa_inbound_event"
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    phone_number_id: Mapped[str] = mapped_column(String(32))
    event_key: Mapped[str] = mapped_column(String(64))
    conversation_id: Mapped[UUID | None] = mapped_column(ForeignKey(_CONVERSATION))
    event_type: Mapped[str] = mapped_column(String(16))
    provider_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    payload_ciphertext: Mapped[str | None] = mapped_column(Text)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    lease_token: Mapped[UUID | None]
    lease_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(server_default="0")
    outcome: Mapped[str | None] = mapped_column(String(32))


class WhatsAppAction(Base):
    __tablename__ = "whatsapp_actions"
    __table_args__ = (
        Index("ix_wa_action_expiry", "expires_at"),
        CheckConstraint(
            "conversation_version > 0 AND (link_version IS NULL OR link_version > 0)",
            name="ck_wa_action_versions",
        ),
        CheckConstraint("link_id IS NULL OR link_version IS NOT NULL", name="link_binding"),
        CheckConstraint(
            "octet_length(context_ciphertext) BETWEEN 1 AND 16384", name="context_size"
        ),
    )

    action_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    conversation_id: Mapped[UUID] = mapped_column(ForeignKey(_CONVERSATION))
    link_id: Mapped[UUID | None] = mapped_column(ForeignKey(_LINK))
    link_version: Mapped[int | None]
    conversation_version: Mapped[int]
    purpose: Mapped[str] = mapped_column(String(32))
    target_id: Mapped[str | None] = mapped_column(String(64))
    context_ciphertext: Mapped[str | None] = mapped_column(Text)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    result_id: Mapped[UUID | None]


class WhatsAppCheckoutIntent(Base):
    __tablename__ = "whatsapp_checkout_intents"
    __table_args__ = (
        Index("ix_wa_checkout_expiry", "expires_at"),
        CheckConstraint(
            "cart_version > 0 AND (order_id IS NULL OR rejection_code IS NULL)",
            name="ck_wa_checkout_receipt",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    link_id: Mapped[UUID] = mapped_column(ForeignKey(_LINK))
    buyer_id: Mapped[int] = mapped_column(BigInteger, ForeignKey(_BUYER))
    conversation_id: Mapped[UUID] = mapped_column(ForeignKey(_CONVERSATION))
    cart_version: Mapped[int]
    snapshot_ciphertext: Mapped[str | None] = mapped_column(Text)
    quote_revision: Mapped[str] = mapped_column(String(64))
    offer_boundary: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    idempotency_key: Mapped[UUID] = mapped_column(unique=True)
    order_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("orders.id"), unique=True)
    rejection_code: Mapped[str | None] = mapped_column(String(48))


class WhatsAppCampaign(Base):
    __tablename__ = "whatsapp_campaigns"
    __table_args__ = (
        CheckConstraint("status IN ('queued','processing','completed','cancelled')", name="state"),
        CheckConstraint("octet_length(review_ciphertext) BETWEEN 1 AND 65536", name="review_size"),
        CheckConstraint(
            "cancelled_at IS NULL OR "
            "(isfinite(cancelled_at) AND cancelled_at >= created_at AND status = 'cancelled')",
            name="cancellation",
        ),
        Index(
            "ix_wa_campaign_work",
            "created_at",
            "id",
            postgresql_where=text(
                "review_ciphertext IS NOT NULL AND status IN ('queued','processing')"
            ),
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    revision_id: Mapped[str] = mapped_column(ForeignKey("promotion_revisions.id"))
    revision_hash: Mapped[str] = mapped_column(String(64))
    template_name: Mapped[str] = mapped_column(String(128))
    template_locale: Mapped[str] = mapped_column(String(16))
    operator_id: Mapped[int] = mapped_column(BigInteger, ForeignKey(_BUYER))
    preview_digest: Mapped[str] = mapped_column(String(64))
    review_ciphertext: Mapped[str | None] = mapped_column(Text)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(24))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class WhatsAppOutbox(Base):
    __tablename__ = "whatsapp_outbox"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued','claimed','sending','accepted','delivered','read','failed','unknown','cancelled')",
            name="ck_wa_outbox_status",
        ),
        CheckConstraint("attempts BETWEEN 0 AND 5", name="ck_wa_outbox_attempts"),
        CheckConstraint("payload_digest ~ '^[0-9a-f]{64}$'", name="digest_format"),
        Index(
            "ix_wa_outbox_cooldown",
            "phone_number_id",
            "due_at",
            postgresql_where=text("status='failed' AND error_code='rate_limited'"),
        ),
        Index(
            "ix_wa_outbox_due",
            "due_at",
            "id",
            postgresql_where=text("status IN ('queued','claimed','sending')"),
        ),
        UniqueConstraint(
            "phone_number_id", "provider_message_id", name="uq_wa_outbox_provider_message"
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    delivery_key: Mapped[str] = mapped_column(String(64), unique=True)
    phone_number_id: Mapped[str] = mapped_column(String(32))
    conversation_id: Mapped[UUID] = mapped_column(ForeignKey(_CONVERSATION))
    link_id: Mapped[UUID | None] = mapped_column(ForeignKey(_LINK))
    purpose: Mapped[str] = mapped_column(String(24))
    payload_kind: Mapped[str] = mapped_column(String(24))
    payload_ciphertext: Mapped[str | None] = mapped_column(Text)
    payload_digest: Mapped[str | None] = mapped_column(String(64))
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    lease_token: Mapped[UUID | None]
    lease_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    send_attempt_id: Mapped[UUID | None] = mapped_column(unique=True)
    attempts: Mapped[int] = mapped_column(server_default="0")
    provider_message_id: Mapped[str | None] = mapped_column(String(256))
    status: Mapped[str] = mapped_column(String(16), server_default="queued")
    error_code: Mapped[str | None] = mapped_column(String(32))


class WhatsAppMessage(Base):
    __tablename__ = "whatsapp_messages"
    __table_args__ = (
        UniqueConstraint(
            "phone_number_id", "provider_message_id", name="uq_wa_message_provider_id"
        ),
        CheckConstraint("direction IN ('inbound','outbound')", name="ck_wa_message_direction"),
        Index("ix_wa_messages_conversation", "conversation_id", "created_at", "id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    conversation_id: Mapped[UUID] = mapped_column(ForeignKey(_CONVERSATION))
    phone_number_id: Mapped[str] = mapped_column(String(32))
    direction: Mapped[str] = mapped_column(String(8))
    message_type: Mapped[str] = mapped_column(String(24))
    provider_message_id: Mapped[str | None] = mapped_column(String(256))
    content_ciphertext: Mapped[str | None] = mapped_column(Text)
    event_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("whatsapp_inbound_events.id"), unique=True
    )
    outbox_id: Mapped[UUID | None] = mapped_column(ForeignKey("whatsapp_outbox.id"), unique=True)
    status: Mapped[str] = mapped_column(String(16))
    error_code: Mapped[str | None] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class WhatsAppOrderAttribution(Base):
    __tablename__ = "whatsapp_order_attributions"
    __table_args__ = (CheckConstraint("source = 'whatsapp'", name="ck_wa_attribution_source"),)

    order_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("orders.id"), primary_key=True)
    checkout_intent_id: Mapped[UUID] = mapped_column(
        ForeignKey("whatsapp_checkout_intents.id"), unique=True
    )
    source: Mapped[str] = mapped_column(String(8), server_default="whatsapp")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class WhatsAppCampaignRecipient(Base):
    __tablename__ = "whatsapp_campaign_recipients"
    __table_args__ = (
        Index("ix_wa_campaign_recipient_state", "campaign_id", "status", "buyer_id"),
        CheckConstraint("link_version > 0", name="ck_wa_campaign_recipient_version"),
        CheckConstraint("consent_version > 0", name="consent_version"),
        CheckConstraint("locale IN ('en','ta','si')", name="locale"),
        CheckConstraint("(locale IS NULL) = (consent_version IS NULL)", name="review_binding"),
        CheckConstraint(
            "status IN ('queued','enqueued','accepted','delivered','read','failed','unknown','cancelled')",
            name="state",
        ),
    )

    campaign_id: Mapped[UUID] = mapped_column(ForeignKey("whatsapp_campaigns.id"), primary_key=True)
    buyer_id: Mapped[int] = mapped_column(BigInteger, ForeignKey(_BUYER), primary_key=True)
    link_id: Mapped[UUID] = mapped_column(ForeignKey(_LINK))
    link_version: Mapped[int]
    consent_version: Mapped[int | None]
    locale: Mapped[str | None] = mapped_column(String(2))
    outbox_id: Mapped[UUID | None] = mapped_column(ForeignKey("whatsapp_outbox.id"), unique=True)
    status: Mapped[str] = mapped_column(String(16), server_default="queued")

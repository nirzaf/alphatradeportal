from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class Notification(Base):
    """In-app notifications owned by the notifications capability."""

    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id"), nullable=False, index=True
    )
    type: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    body: Mapped[str | None] = mapped_column(Text, nullable=True)
    title_key: Mapped[str | None] = mapped_column(String(100), nullable=True)
    body_key: Mapped[str | None] = mapped_column(String(100), nullable=True)
    variables_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    entity_type: Mapped[str | None] = mapped_column(String(20), nullable=True)
    entity_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class StockAlert(Base):
    """A Buyer subscription for one availability cycle of a product."""

    __tablename__ = "stock_alerts"
    __table_args__ = (
        UniqueConstraint("buyer_id", "product_id", name="uq_stock_alerts_buyer_product"),
        Index("ix_stock_alerts_claimable", "active", "product_id", "availability_cycle"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    buyer_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="CASCADE"), nullable=False
    )
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    channels_json: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    availability_cycle: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    last_available: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    notified_cycle: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class CommunicationDeliveryEvent(Base):
    """Provider-accepted communication event used for durable usage metrics.

    This table intentionally contains delivery metadata only. Recipient data,
    message bodies, OTPs, and provider secrets must never be written here.
    """

    __tablename__ = "communication_delivery_events"
    __table_args__ = (
        Index("ix_communication_delivery_events_accepted_at", "accepted_at"),
        Index("ix_communication_delivery_events_channel", "channel"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    delivery_key: Mapped[str] = mapped_column(String(180), nullable=False, unique=True)
    channel: Mapped[str] = mapped_column(String(10), nullable=False)
    provider: Mapped[str] = mapped_column(String(40), nullable=False)
    source: Mapped[str] = mapped_column(String(20), nullable=False)
    purpose: Mapped[str | None] = mapped_column(String(80), nullable=True)
    template: Mapped[str | None] = mapped_column(String(80), nullable=True)
    accepted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    correlation_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class MailTransactionEvent(Base):
    """Verified provider lifecycle event for Super Admin mail operations.

    Message bodies, attachments, OTPs, provider secrets, tracking IPs, and user
    agents are intentionally excluded. The provider call ID makes webhook
    retries idempotent.
    """

    __tablename__ = "mail_transaction_events"
    __table_args__ = (
        CheckConstraint("recipient_count >= 0", name="recipient_count_nonnegative"),
        CheckConstraint("attempt >= 1", name="attempt_positive"),
        Index("ix_mail_transaction_events_occurred_at", "occurred_at"),
        Index("ix_mail_transaction_events_event_type", "event_type"),
        Index("ix_mail_transaction_events_provider_email_id", "provider_email_id"),
        Index("ix_mail_transaction_events_delivery_key", "delivery_key"),
        Index("ix_mail_transaction_events_correlation_id", "correlation_id"),
        Index("ix_mail_transaction_events_event_occurred", "event_type", "occurred_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    provider_call_id: Mapped[str] = mapped_column(String(120), nullable=False, unique=True)
    provider_email_id: Mapped[str] = mapped_column(String(160), nullable=False)
    provider: Mapped[str] = mapped_column(String(40), nullable=False, default="usesend")
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)
    status: Mapped[str] = mapped_column(String(40), nullable=False)
    sender: Mapped[str | None] = mapped_column(String(320), nullable=True)
    recipient: Mapped[str | None] = mapped_column(String(320), nullable=True)
    recipient_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    subject: Mapped[str | None] = mapped_column(String(500), nullable=True)
    template: Mapped[str | None] = mapped_column(String(80), nullable=True)
    delivery_key: Mapped[str | None] = mapped_column(String(180), nullable=True)
    correlation_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    details_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    provider_created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempt: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

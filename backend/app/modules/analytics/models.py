from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class CatalogAnalyticsEvent(Base):
    __tablename__ = "catalog_analytics_events"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    event_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), nullable=False, unique=True, index=True
    )
    buyer_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    session_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    product_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="SET NULL"), nullable=True, index=True
    )
    category: Mapped[str | None] = mapped_column(String(100), nullable=True)
    quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    search_term: Mapped[str | None] = mapped_column(String(100), nullable=True)
    result_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    device_class: Mapped[str | None] = mapped_column(String(16), nullable=True)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        JSON, nullable=False, default=dict, server_default="{}"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )


class PromotionConsentWithdrawalFence(Base):
    __tablename__ = "promotion_consent_withdrawal_fences"
    __table_args__ = (Index("ix_promotion_withdrawal_fence_expiry", "expires_at", "subject"),)

    subject: Mapped[str] = mapped_column(String(128), primary_key=True)
    version: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), nullable=False, server_default=func.gen_random_uuid()
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=text("(clock_timestamp() + INTERVAL '29 days')"),
    )


class PromotionAttributionConsent(Base):
    __tablename__ = "promotion_attribution_consents"

    subject: Mapped[str] = mapped_column(String(128), primary_key=True)
    consent_epoch: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), nullable=False, server_default=func.gen_random_uuid()
    )
    consented_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.clock_timestamp()
    )


class PromotionAttributionObservation(Base):
    __tablename__ = "promotion_attribution_observations"
    __table_args__ = (
        Index("ix_promotion_observation_expiry", "observed_at", "subject", "observation_id"),
        Index("ix_promotion_observation_revision", "revision_id", "observed_at"),
        Index("ix_promotion_observation_subject", "subject", "observed_at", "observation_id"),
    )

    subject: Mapped[str] = mapped_column(
        String(128),
        ForeignKey("promotion_attribution_consents.subject", ondelete="CASCADE"),
        primary_key=True,
    )
    observation_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    revision_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("promotion_revisions.id", ondelete="RESTRICT"), nullable=False
    )
    observed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.clock_timestamp()
    )


class PromotionAttributionDiscard(Base):
    __tablename__ = "promotion_attribution_discards"
    __table_args__ = (
        Index("ix_promotion_discard_expiry", "discarded_at", "subject", "observation_id"),
    )

    subject: Mapped[str] = mapped_column(
        String(128),
        ForeignKey("promotion_attribution_consents.subject", ondelete="CASCADE"),
        primary_key=True,
    )
    observation_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    discarded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.clock_timestamp()
    )


class PromotionAttributionConversion(Base):
    __tablename__ = "promotion_attribution_conversions"
    __table_args__ = (
        CheckConstraint("kind IN ('registration', 'order')", name="promotion_attribution_kind"),
        UniqueConstraint("kind", "source_id", name="uq_promotion_attribution_conversion_source"),
        Index("ix_promotion_conversion_expiry", "occurred_at", "id"),
        Index("ix_promotion_conversion_revision", "revision_id", "occurred_at"),
        Index("ix_promotion_conversion_subject", "subject", "observation_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    subject: Mapped[str] = mapped_column(
        String(128),
        ForeignKey("promotion_attribution_consents.subject", ondelete="CASCADE"),
        nullable=False,
    )
    # Observations and conversions expire independently; do not cascade when
    # an older observation is removed before its more recent conversion.
    observation_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    revision_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("promotion_revisions.id", ondelete="RESTRICT"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    source_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.clock_timestamp()
    )

"""Immutable promotional revisions and independently reviewed publication state."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class PromotionDraft(Base):
    __tablename__ = "promotion_drafts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    current_version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class PromotionRevision(Base):
    __tablename__ = "promotion_revisions"
    __table_args__ = (
        UniqueConstraint("draft_id", "version", name="uq_promotion_revision_version"),
        UniqueConstraint("operation_id", name="uq_promotion_revision_operation"),
        CheckConstraint("version > 0", name="promotion_revision_version_positive"),
        CheckConstraint(
            "campaign_type IN ('new_products','promotional_offers')",
            name="promotion_revision_campaign_type",
        ),
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="promotion_revision_hash"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    draft_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("promotion_drafts.id", ondelete="RESTRICT"), nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    operation_id: Mapped[UUID] = mapped_column(nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    product_name_snapshot: Mapped[str] = mapped_column(String(180), nullable=False)
    asset_url_snapshot: Mapped[str] = mapped_column(Text, nullable=False)
    destination_url: Mapped[str] = mapped_column(Text, nullable=False)
    captions_json: Mapped[dict[str, str]] = mapped_column(JSON, nullable=False)
    campaign_type: Mapped[str] = mapped_column(String(40), nullable=False)
    audience_criteria: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class PromotionDecision(Base):
    __tablename__ = "promotion_decisions"
    __table_args__ = (
        UniqueConstraint("operation_id", name="uq_promotion_decision_operation"),
        CheckConstraint(
            "action IN ('submitted','approved','rejected','revoked')",
            name="promotion_decision_action",
        ),
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="promotion_decision_hash"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    operation_id: Mapped[UUID] = mapped_column(nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    draft_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("promotion_drafts.id", ondelete="RESTRICT"), nullable=False
    )
    revision_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("promotion_revisions.id", ondelete="RESTRICT"), nullable=False
    )
    actor_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class PromotionWorkflowState(Base):
    __tablename__ = "promotion_workflow_state"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    enforced: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    schedule_version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class PromotionBannerSchedule(Base):
    __tablename__ = "promotion_banner_schedules"
    __table_args__ = (
        CheckConstraint("starts_at < ends_at", name="promotion_schedule_window"),
        CheckConstraint("version > 0", name="promotion_schedule_version_positive"),
        UniqueConstraint("operation_id", name="uq_promotion_schedule_operation"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    revision_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("promotion_revisions.id", ondelete="RESTRICT"), nullable=False
    )
    operation_id: Mapped[UUID] = mapped_column(nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class PromotionScheduleEvent(Base):
    __tablename__ = "promotion_schedule_events"
    __table_args__ = (
        UniqueConstraint("operation_id", name="uq_promotion_schedule_event_operation"),
        CheckConstraint(
            "action IN ('scheduled','cancelled')", name="promotion_schedule_event_action"
        ),
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="promotion_schedule_event_hash"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    operation_id: Mapped[UUID] = mapped_column(nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    schedule_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("promotion_banner_schedules.id", ondelete="RESTRICT"), nullable=False
    )
    actor_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    snapshot_json: Mapped[dict] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


__all__ = [
    "PromotionBannerSchedule",
    "PromotionDecision",
    "PromotionDraft",
    "PromotionRevision",
    "PromotionScheduleEvent",
    "PromotionWorkflowState",
]

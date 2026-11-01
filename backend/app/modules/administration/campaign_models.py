from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class CampaignJob(Base):
    __tablename__ = "campaign_jobs"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued','processing','completed','failed')", name="valid_status"
        ),
        CheckConstraint("processed_count >= 0", name="processed_nonnegative"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    idempotency_key: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    campaign_type: Mapped[str] = mapped_column(String(40), nullable=False)
    banner_url: Mapped[str] = mapped_column(Text, nullable=False)
    link_url: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="queued")
    last_buyer_id: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    processed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    notifications_queued: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sms_queued: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    emails_queued: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    lock_token: Mapped[str | None] = mapped_column(String(36), nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    promotion_revision_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("promotion_revisions.id", ondelete="RESTRICT"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    audience_criteria: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    audience_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    audience_snapshot_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class CampaignRecipient(Base):
    __tablename__ = "campaign_recipients"

    campaign_job_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("campaign_jobs.id", ondelete="CASCADE"), primary_key=True
    )
    buyer_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="CASCADE"), primary_key=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


__all__ = ["CampaignJob", "CampaignRecipient"]

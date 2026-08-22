from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class FeedbackEntry(Base):
    __tablename__ = "feedback_entries"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    source_portal: Mapped[str] = mapped_column(String(16), nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    subject: Mapped[str] = mapped_column(String(160), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    page_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="new", server_default="new")
    submitter_user_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("portal_users.id", ondelete="SET NULL"), nullable=True, index=True)
    submitter_auth_user_id_snapshot: Mapped[str | None] = mapped_column(String(64), nullable=True)
    submitter_name_snapshot: Mapped[str | None] = mapped_column(String(120), nullable=True)
    submitter_email_snapshot: Mapped[str | None] = mapped_column(String(190), nullable=True)
    submitter_role_snapshot: Mapped[str | None] = mapped_column(String(20), nullable=True)
    submitter_business_name_snapshot: Mapped[str | None] = mapped_column(String(160), nullable=True)
    internal_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(), index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by_user_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("portal_users.id", ondelete="SET NULL"), nullable=True)

    __table_args__ = (
        CheckConstraint("source_portal IN ('buyer','admin')", name="valid_feedback_source_portal"),
        CheckConstraint("category IN ('general','bug','feature_request','support','other')", name="valid_feedback_category"),
        CheckConstraint("status IN ('new','in_review','resolved','dismissed')", name="valid_feedback_status"),
        Index("ix_feedback_entries_status_created_at", "status", "created_at"),
        Index("ix_feedback_entries_source_created_at", "source_portal", "created_at"),
    )


__all__ = ["FeedbackEntry"]

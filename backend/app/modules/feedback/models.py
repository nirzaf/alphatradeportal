from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    func,
)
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
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="new", server_default="new"
    )
    submitter_user_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    submitter_auth_user_id_snapshot: Mapped[str | None] = mapped_column(String(64), nullable=True)
    submitter_name_snapshot: Mapped[str | None] = mapped_column(String(120), nullable=True)
    submitter_email_snapshot: Mapped[str | None] = mapped_column(String(190), nullable=True)
    submitter_role_snapshot: Mapped[str | None] = mapped_column(String(20), nullable=True)
    submitter_business_name_snapshot: Mapped[str | None] = mapped_column(String(160), nullable=True)
    internal_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by_user_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="SET NULL"), nullable=True
    )
    artifact_status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="legacy_missing", server_default="legacy_missing"
    )
    screenshot_capture_failure_code: Mapped[str | None] = mapped_column(String(48), nullable=True)
    client_release_sha: Mapped[str | None] = mapped_column(String(128), nullable=True)
    diagnostic_event_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    diagnostic_error_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    diagnostics_schema_version: Mapped[int | None] = mapped_column(Integer, nullable=True)

    __table_args__ = (
        CheckConstraint("source_portal IN ('buyer','admin')", name="valid_feedback_source_portal"),
        CheckConstraint(
            "category IN ('general','bug','feature_request','support','other')",
            name="valid_feedback_category",
        ),
        CheckConstraint(
            "status IN ('new','in_review','resolved','dismissed')", name="valid_feedback_status"
        ),
        CheckConstraint(
            "artifact_status IN ('complete','diagnostics_only','legacy_missing','expired')",
            name="valid_feedback_artifact_status",
        ),
        CheckConstraint(
            "diagnostic_event_count >= 0", name="valid_feedback_diagnostic_event_count"
        ),
        CheckConstraint(
            "diagnostic_error_count >= 0", name="valid_feedback_diagnostic_error_count"
        ),
        Index("ix_feedback_entries_status_created_at", "status", "created_at"),
        Index("ix_feedback_entries_source_created_at", "source_portal", "created_at"),
    )


class FeedbackAttachment(Base):
    __tablename__ = "feedback_attachments"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    feedback_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("feedback_entries.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    bucket_name: Mapped[str] = mapped_column(String(63), nullable=False)
    object_key: Mapped[str] = mapped_column(String(512), nullable=False, unique=True)
    filename: Mapped[str] = mapped_column(String(190), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        CheckConstraint(
            "kind IN ('screenshot','diagnostics')", name="valid_feedback_attachment_kind"
        ),
        CheckConstraint("size_bytes > 0", name="valid_feedback_attachment_size"),
        CheckConstraint(
            "(kind = 'screenshot' AND width IS NOT NULL AND height IS NOT NULL) OR (kind = 'diagnostics' AND width IS NULL AND height IS NULL)",
            name="valid_feedback_attachment_dimensions",
        ),
        Index("ix_feedback_attachments_feedback_kind", "feedback_id", "kind", unique=True),
    )


__all__ = ["FeedbackAttachment", "FeedbackEntry"]

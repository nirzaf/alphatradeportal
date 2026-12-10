"""Private Meta Page credentials and publication receipts."""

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


class FacebookOAuthState(Base):
    __tablename__ = "meta_facebook_oauth_states"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending','exchanging','candidates','consumed','failed')",
            name="meta_facebook_oauth_status",
        ),
    )

    state_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    handoff_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    portal_user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    auth_user_id: Mapped[str] = mapped_column(String(128), nullable=False)
    auth_session_id: Mapped[str] = mapped_column(String(256), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    jwt_expires_at: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default="pending")
    candidates_ciphertext: Mapped[str | None] = mapped_column(Text)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class FacebookPageConnection(Base):
    __tablename__ = "meta_facebook_page_connections"

    page_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    page_name: Mapped[str] = mapped_column(String(180), nullable=False)
    access_token_ciphertext: Mapped[str | None] = mapped_column(Text)
    connected: Mapped[bool] = mapped_column(nullable=False, server_default="true")
    connected_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class FacebookPublication(Base):
    __tablename__ = "meta_facebook_publications"
    __table_args__ = (
        UniqueConstraint(
            "page_id", "revision_id", name="uq_meta_facebook_publication_page_revision"
        ),
        CheckConstraint(
            "status IN ('publishing','published','failed','unknown')",
            name="meta_facebook_publication_status",
        ),
    )

    operation_id: Mapped[UUID] = mapped_column(primary_key=True)
    page_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("meta_facebook_page_connections.page_id", ondelete="RESTRICT"),
        nullable=False,
    )
    revision_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("promotion_revisions.id", ondelete="RESTRICT"), nullable=False
    )
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    language: Mapped[str] = mapped_column(String(2), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default="publishing")
    provider_post_id: Mapped[str | None] = mapped_column(String(128))
    error_code: Mapped[str | None] = mapped_column(String(32))
    actor_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class FacebookPublicationAttempt(Base):
    __tablename__ = "meta_facebook_publication_attempts"
    __table_args__ = (
        UniqueConstraint(
            "page_id", "revision_id", "attempt_number", name="uq_meta_facebook_attempt_number"
        ),
        UniqueConstraint("retry_of_operation_id", name="uq_meta_facebook_attempt_retry_parent"),
        CheckConstraint(
            "status IN ('publishing','published','failed','unknown')",
            name="meta_facebook_attempt_status",
        ),
        CheckConstraint("attempt_number > 0", name="meta_facebook_attempt_number_positive"),
        CheckConstraint("mode IN ('direct','reviewed')", name="meta_facebook_attempt_mode"),
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="meta_facebook_attempt_hash"),
        CheckConstraint("language IN ('en','ta','si')", name="meta_facebook_attempt_language"),
        CheckConstraint(
            "correlation_id IS NULL OR correlation_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$'",
            name="meta_facebook_attempt_correlation_id",
        ),
        CheckConstraint(
            "error_code IS NULL OR error_code IN "
            "('session_expired','permission_missing','media_rejected','rate_limited',"
            "'provider_rejected','provider_unavailable','provider_response_invalid',"
            "'publication_unconfirmed')",
            name="meta_facebook_attempt_error_code",
        ),
        CheckConstraint(
            "(status = 'published') = (provider_post_id IS NOT NULL)",
            name="meta_facebook_attempt_post_id",
        ),
        CheckConstraint(
            "(status IN ('failed','unknown')) = (error_code IS NOT NULL)",
            name="meta_facebook_attempt_error_required",
        ),
        CheckConstraint(
            "status = 'failed' OR NOT retryable", name="meta_facebook_attempt_retryable"
        ),
        Index(
            "ix_meta_facebook_attempt_history",
            text("created_at DESC"),
            text("operation_id DESC"),
        ),
    )

    operation_id: Mapped[UUID] = mapped_column(primary_key=True)
    page_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("meta_facebook_page_connections.page_id", ondelete="RESTRICT"),
        nullable=False,
    )
    revision_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("promotion_revisions.id", ondelete="RESTRICT"), nullable=False
    )
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    language: Mapped[str] = mapped_column(String(2), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default="publishing")
    provider_post_id: Mapped[str | None] = mapped_column(String(128))
    error_code: Mapped[str | None] = mapped_column(String(32))
    retryable: Mapped[bool] = mapped_column(nullable=False, server_default="false")
    correlation_id: Mapped[str | None] = mapped_column(String(64))
    retry_of_operation_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("meta_facebook_publication_attempts.operation_id", ondelete="RESTRICT")
    )
    attempt_number: Mapped[int] = mapped_column(nullable=False, server_default="1")
    mode: Mapped[str] = mapped_column(String(12), nullable=False, server_default="reviewed")
    actor_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

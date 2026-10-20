from datetime import datetime

from sqlalchemy import JSON, BigInteger, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.platform.database.database import Base


class MediaAsset(Base):
    """A persistent administrator-uploaded image in the media gallery."""

    __tablename__ = "media_assets"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    actor_user_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    object_key: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    public_url: Mapped[str] = mapped_column(Text, nullable=False, index=True)
    mime_type: Mapped[str] = mapped_column(String(80), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    alt_text: Mapped[str | None] = mapped_column(String(255), nullable=True)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="active", index=True)
    # Keep candidates and approved derivatives separate. `enhanced_url` stays
    # as a compatibility projection for one release only.
    enhanced_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    candidate_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    approved_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    generation: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    source_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    enhancement_status: Mapped[str] = mapped_column(
        String(30), nullable=False, default="not_started"
    )
    enhancement_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class MediaAssetJob(Base):
    """Durable queue entry for a media-library enhancement attempt."""

    __tablename__ = "media_asset_jobs"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    media_asset_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("media_assets.id", ondelete="CASCADE"), nullable=False, index=True
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    # Persist the exact model/provider evidence for this enhancement attempt;
    # never infer historical provenance from the current runtime default.
    model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    provider: Mapped[str | None] = mapped_column(String(40), nullable=True)
    executed_model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    provider_model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    model_verification_status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="pending", server_default="unverified"
    )
    model_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="queued", index=True)
    available_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    claim_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    claimed_by: Mapped[str | None] = mapped_column(String(120), nullable=True)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    generation: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    execution_spec: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    execution_spec_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    dispatch_status: Mapped[str] = mapped_column(
        String(30), nullable=False, default="not_dispatched", server_default="not_dispatched"
    )
    replay_of_job_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("media_asset_jobs.id", ondelete="SET NULL"), nullable=True
    )
    provider_batch_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    provider_batch_submitted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    provider_started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    provider_completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    diagnostics: Mapped[list[dict[str, object]] | None] = mapped_column(JSON, nullable=True)
    first_failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    terminal_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    dead_lettered_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    requested_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    asset: Mapped[MediaAsset] = relationship()


class ImageProviderRateLimit(Base):
    """Durable global provider request-start throttle shared by all image queues."""

    __tablename__ = "image_provider_rate_limits"

    provider: Mapped[str] = mapped_column(String(40), primary_key=True)
    next_request_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )

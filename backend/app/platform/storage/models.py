"""Platform-owned durable object-storage lifecycle records."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class DerivedAssetCleanupJob(Base):
    """Durable cleanup state for derived and administrator-owned objects."""

    __tablename__ = "derived_asset_cleanup_jobs"
    __table_args__ = (
        CheckConstraint(
            "status IN ('reserved','pending','processing','deleting','attached','deleted','failed')",
            name="cleanup_status",
        ),
        CheckConstraint(
            "object_kind IN ('derived','original')",
            name="cleanup_object_kind",
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    object_key: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    object_kind: Mapped[str] = mapped_column(
        String(20), nullable=False, default="derived", server_default="derived"
    )
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    available_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    claim_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    claimed_by: Mapped[str | None] = mapped_column(String(120), nullable=True)
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    max_attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=8, server_default="8"
    )
    last_error: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


__all__ = ["DerivedAssetCleanupJob"]

"""Bounded physical locations; the system chain represents unknown legacy allocation."""

from datetime import datetime
from uuid import UUID

from app.platform.database.database import Base
from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column


class InventoryLocation(Base):
    __tablename__ = "inventory_locations"
    __table_args__ = (
        CheckConstraint("kind IN ('warehouse','zone','floor','bin')", name="location_kind"),
        CheckConstraint("code ~ '^[A-Z0-9_-]{1,40}$'", name="location_code"),
        CheckConstraint(
            "char_length(btrim(name, E' \\t\\n\\r')) BETWEEN 1 AND 120",
            name="location_name",
        ),
        CheckConstraint("version > 0", name="location_version"),
        CheckConstraint("jsonb_typeof(localized) = 'object'", name="location_localized_object"),
        CheckConstraint(
            "creation_request_hash IS NULL OR creation_request_hash ~ '^[0-9a-f]{64}$'",
            name="location_creation_hash",
        ),
        CheckConstraint(
            "(kind = 'warehouse' AND parent_id IS NULL) OR "
            "(kind <> 'warehouse' AND parent_id IS NOT NULL)",
            name="location_root_kind",
        ),
        Index(
            "uq_inventory_root_code",
            func.lower(text("code")),
            unique=True,
            postgresql_where=text("parent_id IS NULL"),
        ),
        Index(
            "uq_inventory_child_code",
            "parent_id",
            func.lower(text("code")),
            unique=True,
            postgresql_where=text("parent_id IS NOT NULL"),
        ),
        Index(
            "uq_inventory_unallocated_kind",
            "kind",
            unique=True,
            postgresql_where=text("is_system_unallocated"),
        ),
        Index("ix_inventory_location_parent_active", "parent_id", "active", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    parent_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("inventory_locations.id", ondelete="RESTRICT"), nullable=True
    )
    kind: Mapped[str] = mapped_column(String(12), nullable=False)
    code: Mapped[str] = mapped_column(String(40), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    localized: Mapped[dict[str, str]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    is_system_unallocated: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("1"))
    # No account cascade: master-data provenance survives account removal.
    created_by: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    creation_operation_id: Mapped[UUID | None] = mapped_column(unique=True, nullable=True)
    creation_request_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

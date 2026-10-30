"""Immutable, actor-owned preview facts for later catalog commands."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import CHAR, BigInteger, DateTime, ForeignKey, Integer, String, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class CatalogChangePlan(Base):
    __tablename__ = "catalog_change_plans"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    actor_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT")
    )
    kind: Mapped[str] = mapped_column(String(24))
    schema_version: Mapped[int] = mapped_column(Integer, server_default="1")
    source_hash: Mapped[str] = mapped_column(CHAR(64))
    plan_hash: Mapped[str] = mapped_column(CHAR(64))
    options_json: Mapped[dict] = mapped_column(JSONB)
    row_count: Mapped[int] = mapped_column(Integer)
    error_count: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(12), server_default="previewed")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    commit_operation_id: Mapped[UUID | None] = mapped_column(unique=True)
    commit_request_hash: Mapped[str | None] = mapped_column(CHAR(64))
    committed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    result_json: Mapped[dict | None] = mapped_column(JSONB)


class CatalogChangePlanRow(Base):
    __tablename__ = "catalog_change_plan_rows"

    plan_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("catalog_change_plans.id", ondelete="CASCADE"), primary_key=True
    )
    row_number: Mapped[int] = mapped_column(Integer, primary_key=True)
    source_row_number: Mapped[int] = mapped_column(Integer, server_default="1")
    action: Mapped[str] = mapped_column(String(24))
    product_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT")
    )
    resolved_sku: Mapped[str | None] = mapped_column(String(60))
    expected_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expected_inventory_unit_version: Mapped[int | None] = mapped_column(Integer)
    intended_json: Mapped[dict] = mapped_column(JSONB)
    diff_json: Mapped[dict] = mapped_column(JSONB)
    errors_json: Mapped[list] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))

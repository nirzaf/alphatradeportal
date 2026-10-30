"""Immutable adjustment intent/count baselines and versioned observations."""

from datetime import datetime
from uuid import UUID

from app.platform.database.database import Base
from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column


class StockAdjustmentRequest(Base):
    __tablename__ = "stock_adjustment_requests"
    __table_args__ = (
        CheckConstraint(
            "status IN ('submitted','applied','rejected','cancelled')",
            name="adjustment_request_status",
        ),
        CheckConstraint("version > 0", name="adjustment_request_version"),
        CheckConstraint(
            "reason_code IN ('damage','audit_correction','restock','write_off','other')",
            name="adjustment_request_reason_code",
        ),
        CheckConstraint(
            "char_length(btrim(reason)) BETWEEN 10 AND 500", name="adjustment_request_reason"
        ),
        CheckConstraint("creation_request_hash ~ '^[0-9a-f]{64}$'", name="adjustment_request_hash"),
        CheckConstraint(
            "source_plan_id IS NULL OR source_plan_id > 0", name="adjustment_request_source_plan"
        ),
        CheckConstraint(
            "status<>'applied' OR (decided_by IS NOT NULL AND decided_by<>created_by AND command_id IS NOT NULL)",
            name="adjustment_request_independent_approval",
        ),
        CheckConstraint(
            "(decision_operation_id IS NULL) = (decision_request_hash IS NULL) AND (decision_request_hash IS NULL OR decision_request_hash ~ '^[0-9a-f]{64}$')",
            name="adjustment_decision_identity",
        ),
        Index("uq_adjustment_decision_operation", "decision_operation_id", unique=True),
        Index("ix_adjustment_request_time", "created_at", "id"),
        Index("ix_adjustment_request_status_time", "status", "created_at", "id"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    status: Mapped[str] = mapped_column(String(12), nullable=False, server_default="submitted")
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")
    reason_code: Mapped[str] = mapped_column(String(24), nullable=False)
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    decided_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=True
    )
    decision_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    command_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("inventory_commands.id", ondelete="RESTRICT"),
        unique=True,
        nullable=True,
    )
    creation_operation_id: Mapped[UUID] = mapped_column(unique=True, nullable=False)
    creation_request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    decision_operation_id: Mapped[UUID | None] = mapped_column(nullable=True)
    decision_request_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_plan_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("catalog_change_plans.id", ondelete="RESTRICT"), nullable=True
    )
    # Native transaction marker seals line insertion when creation commits,
    # including callers using savepoints. It is never an API field.
    creation_transaction_id: Mapped[int] = mapped_column(
        BigInteger, nullable=False, server_default=text("txid_current()")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class StockAdjustmentRequestLine(Base):
    __tablename__ = "stock_adjustment_request_lines"
    __table_args__ = (
        CheckConstraint("delta_on_hand<>0 OR delta_non_sellable<>0", name="adjustment_line_effect"),
        CheckConstraint(
            "expected_balance_version >= 0 AND expected_unit_version > 0 AND pieces_per_unit > 0",
            name="adjustment_line_versions",
        ),
        CheckConstraint(
            "baseline_on_hand::bigint >= baseline_reserved::bigint + baseline_non_sellable::bigint AND baseline_reserved >= baseline_picked AND baseline_picked >= 0 AND baseline_non_sellable >= 0",
            name="adjustment_line_baseline",
        ),
        CheckConstraint(
            "baseline_on_hand::bigint + delta_on_hand BETWEEN 0 AND 2147483647 AND baseline_non_sellable::bigint + delta_non_sellable BETWEEN 0 AND 2147483647 AND baseline_on_hand::bigint + delta_on_hand >= baseline_reserved::bigint + baseline_non_sellable::bigint + delta_non_sellable",
            name="adjustment_line_preview",
        ),
    )
    request_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("stock_adjustment_requests.id", ondelete="RESTRICT"),
        primary_key=True,
    )
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT"), primary_key=True
    )
    location_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("inventory_locations.id", ondelete="RESTRICT"), primary_key=True
    )
    delta_on_hand: Mapped[int] = mapped_column(Integer, nullable=False)
    delta_non_sellable: Mapped[int] = mapped_column(Integer, nullable=False)
    expected_balance_version: Mapped[int] = mapped_column(Integer, nullable=False)
    expected_unit_version: Mapped[int] = mapped_column(Integer, nullable=False)
    baseline_on_hand: Mapped[int] = mapped_column(Integer, nullable=False)
    baseline_reserved: Mapped[int] = mapped_column(Integer, nullable=False)
    baseline_non_sellable: Mapped[int] = mapped_column(Integer, nullable=False)
    baseline_picked: Mapped[int] = mapped_column(Integer, nullable=False)
    price_unit: Mapped[str] = mapped_column(String(8), nullable=False)
    pieces_per_unit: Mapped[int] = mapped_column(Integer, nullable=False)
    custom_unit_label: Mapped[str | None] = mapped_column(String(40), nullable=True)


class InventoryCount(Base):
    __tablename__ = "inventory_counts"
    __table_args__ = (
        CheckConstraint(
            "status IN ('open','submitted','applied','cancelled')", name="inventory_count_status"
        ),
        CheckConstraint("version > 0", name="inventory_count_version"),
        CheckConstraint(
            "char_length(btrim(reason)) BETWEEN 10 AND 500", name="inventory_count_reason"
        ),
        CheckConstraint("creation_request_hash ~ '^[0-9a-f]{64}$'", name="inventory_count_hash"),
        CheckConstraint(
            "counted_by IS NULL OR counted_by=created_by", name="inventory_count_creator_records"
        ),
        CheckConstraint(
            "status<>'applied' OR (approved_by IS NOT NULL AND approved_by<>created_by AND approved_by IS DISTINCT FROM counted_by AND command_id IS NOT NULL)",
            name="inventory_count_independent_approval",
        ),
        Index("ix_inventory_count_location_status", "location_id", "status", "created_at", "id"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    location_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("inventory_locations.id", ondelete="RESTRICT"), nullable=False
    )
    status: Mapped[str] = mapped_column(String(12), nullable=False, server_default="open")
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    counted_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT")
    )
    approved_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT")
    )
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    decision_reason: Mapped[str | None] = mapped_column(String(500))
    command_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("inventory_commands.id", ondelete="RESTRICT"), unique=True
    )
    creation_operation_id: Mapped[UUID] = mapped_column(unique=True, nullable=False)
    creation_request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    creation_transaction_id: Mapped[int] = mapped_column(
        BigInteger, nullable=False, server_default=text("txid_current()")
    )
    recording_transaction_id: Mapped[int | None] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class InventoryCountLine(Base):
    __tablename__ = "inventory_count_lines"
    __table_args__ = (
        CheckConstraint(
            "baseline_version >= 0 AND inventory_unit_version > 0 AND pieces_per_unit > 0",
            name="inventory_count_line_versions",
        ),
        CheckConstraint(
            "baseline_on_hand::bigint >= baseline_reserved::bigint + baseline_non_sellable::bigint AND baseline_reserved >= baseline_picked AND baseline_picked >= 0 AND baseline_non_sellable >= 0",
            name="inventory_count_line_baseline",
        ),
        CheckConstraint(
            "(counted_sellable IS NULL AND counted_non_sellable IS NULL AND recorded_version IS NULL) OR (counted_sellable >= 0 AND counted_non_sellable >= 0 AND counted_sellable::bigint + counted_non_sellable <= 2147483647 AND recorded_version > 1 AND counted_sellable IS NOT NULL AND counted_non_sellable IS NOT NULL AND recorded_version IS NOT NULL)",
            name="inventory_count_line_observation",
        ),
    )
    count_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("inventory_counts.id", ondelete="RESTRICT"), primary_key=True
    )
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT"), primary_key=True
    )
    baseline_on_hand: Mapped[int] = mapped_column(Integer, nullable=False)
    baseline_reserved: Mapped[int] = mapped_column(Integer, nullable=False)
    baseline_non_sellable: Mapped[int] = mapped_column(Integer, nullable=False)
    baseline_picked: Mapped[int] = mapped_column(Integer, nullable=False)
    baseline_version: Mapped[int] = mapped_column(Integer, nullable=False)
    inventory_unit_version: Mapped[int] = mapped_column(Integer, nullable=False)
    price_unit: Mapped[str] = mapped_column(String(8), nullable=False)
    pieces_per_unit: Mapped[int] = mapped_column(Integer, nullable=False)
    custom_unit_label: Mapped[str | None] = mapped_column(String(40))
    counted_sellable: Mapped[int | None] = mapped_column(Integer)
    counted_non_sellable: Mapped[int | None] = mapped_column(Integer)
    recorded_version: Mapped[int | None] = mapped_column(Integer)

"""Physical returned-goods evidence; no refund, invoice or sales-adjustment ownership."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.modules.catalog.public import ORDER_ITEM_SELLING_UNIT_COHERENT, PRICE_UNIT_CHECK
from app.platform.database.database import Base


class PhysicalReturn(Base):
    __tablename__ = "physical_returns"
    __table_args__ = (
        CheckConstraint(
            "status IN ('authorized','receiving','received','closed','cancelled')",
            name="return_status",
        ),
        CheckConstraint("version > 0", name="return_version"),
        CheckConstraint("char_length(btrim(reason)) BETWEEN 10 AND 500", name="return_reason"),
        CheckConstraint("creation_request_hash ~ '^[0-9a-f]{64}$'", name="return_creation_hash"),
        CheckConstraint(
            "(status IN ('closed','cancelled')) = (closed_at IS NOT NULL)",
            name="return_terminal_time",
        ),
        Index("ix_physical_return_order_time", "order_id", "created_at", "id"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    order_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    claim_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("order_claims.id", ondelete="RESTRICT"), nullable=False, unique=True
    )
    status: Mapped[str] = mapped_column(String(12), nullable=False, server_default="authorized")
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    creation_operation_id: Mapped[UUID] = mapped_column(unique=True, nullable=False)
    creation_request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    creation_transaction_id: Mapped[int] = mapped_column(
        BigInteger, nullable=False, server_default=text("txid_current()")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PhysicalReturnLine(Base):
    __tablename__ = "physical_return_lines"
    __table_args__ = (
        CheckConstraint(PRICE_UNIT_CHECK, name="return_line_price_unit"),
        CheckConstraint(ORDER_ITEM_SELLING_UNIT_COHERENT, name="return_line_composition"),
        CheckConstraint(
            "authorized_quantity > 0 AND received_quantity >= 0 AND disposed_quantity >= 0 AND authorized_quantity >= received_quantity AND received_quantity >= disposed_quantity",
            name="return_line_quantities",
        ),
        CheckConstraint(
            "pieces_per_unit > 0 AND inventory_unit_version > 0", name="return_line_basis"
        ),
        UniqueConstraint("return_id", "claim_item_id", name="uq_return_claim_line"),
        Index("ix_return_line_order_item", "order_item_id", "return_id"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    return_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("physical_returns.id", ondelete="RESTRICT"), nullable=False
    )
    claim_item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("order_claim_items.id", ondelete="RESTRICT"), nullable=False
    )
    order_item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("order_items.id", ondelete="RESTRICT"), nullable=False
    )
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    authorized_quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    received_quantity: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    disposed_quantity: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    price_unit: Mapped[str] = mapped_column(String(8), nullable=False)
    pieces_per_unit: Mapped[int] = mapped_column(Integer, nullable=False)
    custom_unit_label: Mapped[str | None] = mapped_column(String(40))
    inventory_unit_version: Mapped[int] = mapped_column(Integer, nullable=False)


class ReturnReceipt(Base):
    __tablename__ = "return_receipts"
    __table_args__ = (
        CheckConstraint(
            "char_length(btrim(reason)) BETWEEN 10 AND 500", name="return_receipt_reason"
        ),
        CheckConstraint(
            "char_length(btrim(reference)) BETWEEN 1 AND 120", name="return_receipt_reference"
        ),
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="return_receipt_hash"),
        Index("ix_return_receipt_return", "return_id", "created_at", "id"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    return_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("physical_returns.id", ondelete="RESTRICT"), nullable=False
    )
    received_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    reference: Mapped[str] = mapped_column(String(120), nullable=False)
    operation_id: Mapped[UUID] = mapped_column(unique=True, nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    command_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("inventory_commands.id", ondelete="RESTRICT"),
        nullable=False,
        unique=True,
    )
    creation_transaction_id: Mapped[int] = mapped_column(
        BigInteger, nullable=False, server_default=text("txid_current()")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class ReturnReceiptLine(Base):
    __tablename__ = "return_receipt_lines"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="return_receipt_line_quantity"),
        UniqueConstraint(
            "receipt_id", "return_line_id", "location_id", name="uq_return_receipt_line_bin"
        ),
        Index("ix_return_receipt_line_return_line", "return_line_id", "id"),
        Index("ix_return_receipt_line_location", "location_id", "receipt_id"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    receipt_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("return_receipts.id", ondelete="RESTRICT"), nullable=False
    )
    return_line_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("physical_return_lines.id", ondelete="RESTRICT"), nullable=False
    )
    location_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("inventory_locations.id", ondelete="RESTRICT"), nullable=False
    )
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)


class ReturnDisposition(Base):
    __tablename__ = "return_dispositions"
    __table_args__ = (
        CheckConstraint(
            "restock_quantity >= 0 AND write_off_quantity >= 0 AND restock_quantity::bigint + write_off_quantity::bigint BETWEEN 1 AND 2147483647",
            name="return_disposition_quantities",
        ),
        CheckConstraint(
            "char_length(btrim(reason)) BETWEEN 10 AND 500", name="return_disposition_reason"
        ),
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="return_disposition_hash"),
        Index("ix_return_disposition_receipt", "receipt_line_id", "id"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    receipt_line_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("return_receipt_lines.id", ondelete="RESTRICT"), nullable=False
    )
    inspected_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    restock_quantity: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    write_off_quantity: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    operation_id: Mapped[UUID] = mapped_column(unique=True, nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    command_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("inventory_commands.id", ondelete="RESTRICT"),
        nullable=False,
        unique=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class ReturnOperation(Base):
    __tablename__ = "return_operations"
    __table_args__ = (
        CheckConstraint("action IN ('close','cancel')", name="return_operation_action"),
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="return_operation_hash"),
        CheckConstraint("jsonb_typeof(result_json) = 'object'", name="return_operation_result"),
        Index("ix_return_operation_return", "return_id", "created_at"),
    )
    operation_id: Mapped[UUID] = mapped_column(primary_key=True)
    actor_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    return_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("physical_returns.id", ondelete="RESTRICT"), nullable=False
    )
    action: Mapped[str] = mapped_column(String(12), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    result_json: Mapped[dict] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

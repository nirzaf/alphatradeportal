"""Location balances and immutable inventory facts, inactive until reconciled."""

from datetime import datetime
from uuid import UUID

from app.platform.database.database import Base
from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

COMMAND_KINDS = (
    "opening",
    "receipt",
    "transfer",
    "reserve",
    "release",
    "pick",
    "unpick",
    "relocate",
    "dispatch",
    "adjustment",
    "count_reconcile",
    "return_receive",
    "return_restock",
    "return_write_off",
    "adjustment_decision",
    "count_decision",
)
COMMAND_KIND_CHECK = "kind IN (" + ",".join(repr(kind) for kind in COMMAND_KINDS) + ")"


class InventoryBalance(Base):
    __tablename__ = "inventory_balances"
    __table_args__ = (
        CheckConstraint(
            "on_hand >= 0 AND reserved >= 0 AND non_sellable >= 0 AND picked >= 0",
            name="inventory_balance_nonnegative",
        ),
        CheckConstraint(
            "on_hand::bigint >= reserved::bigint + non_sellable::bigint",
            name="inventory_balance_sellable_bound",
        ),
        CheckConstraint("picked <= reserved", name="inventory_balance_picked_bound"),
        CheckConstraint("version > 0", name="inventory_balance_version"),
        Index("ix_inventory_balance_location_product", "location_id", "product_id"),
    )
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT"), primary_key=True
    )
    location_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("inventory_locations.id", ondelete="RESTRICT"), primary_key=True
    )
    on_hand: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    reserved: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    non_sellable: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    picked: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")


class InventoryCommand(Base):
    __tablename__ = "inventory_commands"
    __table_args__ = (
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="inventory_command_request_hash"),
        CheckConstraint(COMMAND_KIND_CHECK, name="inventory_command_kind"),
        CheckConstraint(
            "source_type <> 'order_effect' OR (source_id IS NOT NULL AND source_id > 0 AND source_version IS NOT NULL AND source_version > 0)",
            name="inventory_command_order_source",
        ),
        Index(
            "uq_inventory_order_effect",
            "source_id",
            "source_version",
            unique=True,
            postgresql_where=text("source_type='order_effect'"),
        ),
        Index("ix_inventory_command_source", "source_type", "source_id", "id"),
        Index("ix_inventory_command_kind", "kind", "id"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    operation_id: Mapped[UUID] = mapped_column(unique=True, nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    # Authorship and operation provenance never cascade with an account deletion.
    actor_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    operator_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    source_type: Mapped[str] = mapped_column(String(24), nullable=False)
    source_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    source_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    reason_code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    reference: Mapped[str | None] = mapped_column(String(120), nullable=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    result_json: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True), nullable=True)
    completed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class StockMovement(Base):
    __tablename__ = "stock_movements"
    __table_args__ = (
        UniqueConstraint("command_id", "entry_no", name="uq_stock_movement_command_entry"),
        CheckConstraint("entry_no > 0", name="stock_movement_entry"),
        CheckConstraint(
            "delta_on_hand<>0 OR delta_reserved<>0 OR delta_non_sellable<>0 OR delta_picked<>0",
            name="stock_movement_effect",
        ),
        CheckConstraint(
            "after_on_hand::bigint >= after_reserved::bigint + after_non_sellable::bigint",
            name="stock_movement_sellable_bound",
        ),
        CheckConstraint(
            "after_reserved >= after_picked AND after_picked >= 0 AND after_non_sellable >= 0",
            name="stock_movement_nonnegative",
        ),
        CheckConstraint(
            "pieces_per_unit > 0 AND inventory_unit_version > 0", name="stock_movement_unit_basis"
        ),
        Index("ix_stock_movement_time", "created_at", "id"),
        Index("ix_stock_movement_order_time", "order_id", "created_at", "id"),
        Index("ix_stock_movement_product_time", "product_id", "created_at", "id"),
        Index("ix_stock_movement_location_time", "location_id", "created_at", "id"),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    command_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("inventory_commands.id", ondelete="RESTRICT"), nullable=False
    )
    entry_no: Mapped[int] = mapped_column(Integer, nullable=False)
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    location_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("inventory_locations.id", ondelete="RESTRICT"), nullable=False
    )
    order_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("orders.id", ondelete="RESTRICT"), nullable=True
    )
    # Snapshot only: retaining the movement must not require a mutable order line.
    order_item_id_snapshot: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    delta_on_hand: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    delta_reserved: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    delta_non_sellable: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    delta_picked: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    after_on_hand: Mapped[int] = mapped_column(Integer, nullable=False)
    after_reserved: Mapped[int] = mapped_column(Integer, nullable=False)
    after_non_sellable: Mapped[int] = mapped_column(Integer, nullable=False)
    after_picked: Mapped[int] = mapped_column(Integer, nullable=False)
    price_unit: Mapped[str] = mapped_column(String(8), nullable=False)
    pieces_per_unit: Mapped[int] = mapped_column(Integer, nullable=False)
    custom_unit_label: Mapped[str | None] = mapped_column(String(40), nullable=True)
    inventory_unit_version: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class ReservationAllocation(Base):
    __tablename__ = "reservation_allocations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["product_id", "location_id"],
            ["inventory_balances.product_id", "inventory_balances.location_id"],
            ondelete="RESTRICT",
            name="fk_reservation_inventory_balance",
        ),
        CheckConstraint(
            "quantity > 0 AND picked_quantity >= 0 AND picked_quantity <= quantity",
            name="inventory_allocation_quantity",
        ),
        CheckConstraint("inventory_unit_version > 0", name="inventory_allocation_unit_version"),
        Index("ix_reservation_product_location", "product_id", "location_id", "order_item_id"),
    )
    order_item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("order_items.id", ondelete="RESTRICT"), primary_key=True
    )
    location_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("inventory_locations.id", ondelete="RESTRICT"), primary_key=True
    )
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    picked_quantity: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    inventory_unit_version: Mapped[int] = mapped_column(Integer, nullable=False)

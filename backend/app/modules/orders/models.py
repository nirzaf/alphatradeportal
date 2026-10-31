from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.modules.catalog.public import ORDER_ITEM_SELLING_UNIT_COHERENT, PRICE_UNIT_CHECK
from app.platform.database.database import Base


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        CheckConstraint(
            "status IN ('submitted','approved','rejected','processing','dispatched','delivered','cancelled')",
            name="valid_status",
        ),
        CheckConstraint("sales_attribution_version > 0", name="order_sales_attribution_version"),
        CheckConstraint(
            "(sales_attribution_source IN ('buyer_default','manual') AND sales_owner_id IS NOT NULL) OR "
            "(sales_attribution_source IN ('legacy_unknown','unassigned') AND sales_owner_id IS NULL)",
            name="order_sales_attribution_coherent",
        ),
        CheckConstraint("total_amount >= 0", name="total_nonnegative"),
        CheckConstraint("item_count >= 0", name="item_count_nonnegative"),
        CheckConstraint("inventory_effect_version >= 0", name="order_inventory_effect_version"),
        CheckConstraint("invoice_version >= 0", name="invoice_version_nonnegative"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    order_number: Mapped[str] = mapped_column(String(40), nullable=False, unique=True)
    buyer_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("portal_users.id"), nullable=False)
    sales_owner_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=True
    )
    sales_attribution_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    sales_attribution_source: Mapped[str] = mapped_column(
        String(20), nullable=False, default="legacy_unknown", server_default="legacy_unknown"
    )
    business_type_snapshot: Mapped[str | None] = mapped_column(String(80), nullable=True)
    business_type_key: Mapped[str | None] = mapped_column(String(240), nullable=True)
    total_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="submitted")
    item_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Explicitly records whether this order owns an inventory reservation.
    # This is an order-level invariant and must not be inferred from the
    # current runtime inventory setting.
    inventory_reservation_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    inventory_effect_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    cancel_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    rejection_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Immutable buyer/address snapshot at submission time (spec §8.3)
    business_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    contact_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    billing_address: Mapped[str | None] = mapped_column(Text, nullable=True)
    delivery_address: Mapped[str | None] = mapped_column(Text, nullable=True)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="LKR")
    po_reference: Mapped[str | None] = mapped_column(String(80), nullable=True)
    payment_terms: Mapped[str | None] = mapped_column(String(80), nullable=True)
    requested_delivery_date: Mapped[date | None] = mapped_column(Date, nullable=True)

    # Shipment information recorded by admins (spec §10.2)
    carrier: Mapped[str | None] = mapped_column(String(80), nullable=True)
    tracking_reference: Mapped[str | None] = mapped_column(String(120), nullable=True)

    # Generated invoice metadata
    invoice_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    invoice_asset_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("media_assets.id", ondelete="SET NULL"), nullable=True
    )
    invoice_generated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    invoice_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    invoice_revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Idempotency linkage (spec §8.2)
    idempotency_key: Mapped[str | None] = mapped_column(String(100), nullable=True, index=True)
    items: Mapped[list["OrderItem"]] = relationship(back_populates="order", lazy="raise")
    history: Mapped[list["OrderStatusHistory"]] = relationship(back_populates="order", lazy="raise")
    adjustments: Mapped[list["OrderItemAdjustment"]] = relationship(
        back_populates="order", lazy="raise"
    )


class OrderItem(Base):
    __tablename__ = "order_items"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="quantity_positive"),
        CheckConstraint(
            "(price_source IS NULL AND price_rule_id IS NULL AND price_rule_version IS NULL AND pricing_revision IS NULL) OR "
            "(price_source IS NOT NULL AND pricing_revision IS NOT NULL AND pricing_revision>0 AND "
            "((price_source IN ('base','offer') AND price_rule_id IS NULL AND price_rule_version IS NULL) OR "
            "(price_source IN ('buyer_rule','category_rule') AND price_rule_id IS NOT NULL AND price_rule_version IS NOT NULL AND price_rule_version>0)))",
            name="order_item_price_provenance",
        ),
        CheckConstraint("unit_price >= 0", name="unit_price_nonnegative"),
        CheckConstraint(
            f"price_unit IS NULL OR ({PRICE_UNIT_CHECK})", name="order_item_price_unit_allowed"
        ),
        CheckConstraint(ORDER_ITEM_SELLING_UNIT_COHERENT, name="order_item_selling_unit_coherent"),
        CheckConstraint(
            "fulfilled_quantity >= 0 AND fulfilled_quantity <= quantity",
            name="fulfilled_quantity_valid",
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    order_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("orders.id"), nullable=False)
    product_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("products.id"), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    # Null on historical/older-compatible writer rows: never infer old provenance.
    price_source: Mapped[str | None] = mapped_column(String(16), nullable=True)
    price_rule_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("customer_price_rules.id", ondelete="RESTRICT"), nullable=True
    )
    price_rule_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    pricing_revision: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    # Null is retained for legacy lines whose historical price basis is unknown.
    price_unit: Mapped[str | None] = mapped_column(String(8), nullable=True)
    pieces_per_unit: Mapped[int | None] = mapped_column(Integer, nullable=True)
    custom_unit_label: Mapped[str | None] = mapped_column(String(40), nullable=True)

    # Immutable product snapshot at submission time (spec §8.3)
    sku: Mapped[str | None] = mapped_column(String(60), nullable=True)
    product_name: Mapped[str | None] = mapped_column(String(180), nullable=True)
    pack: Mapped[str | None] = mapped_column(String(120), nullable=True)
    original_price: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    line_total: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    fulfilled_quantity: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    fulfilled_quantity_explicit: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    order: Mapped[Order] = relationship(back_populates="items", lazy="raise")


class OrderStatusHistory(Base):
    """Append-only timeline of order state transitions (spec §9)."""

    __tablename__ = "order_status_history"
    __table_args__ = (Index("ix_order_history_order_time_id", "order_id", "created_at", "id"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    order_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("orders.id"), nullable=False, index=True
    )
    from_status: Mapped[str | None] = mapped_column(String(20), nullable=True)
    to_status: Mapped[str] = mapped_column(String(20), nullable=False)
    actor_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    actor_role: Mapped[str | None] = mapped_column(String(20), nullable=True)
    actor_name_snapshot: Mapped[str | None] = mapped_column(String(120), nullable=True)
    operator_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    operator_name_snapshot: Mapped[str | None] = mapped_column(String(120), nullable=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    order: Mapped[Order] = relationship(back_populates="history", lazy="raise")


class IdempotencyKey(Base):
    """Stores completed order submissions so replays return the original result (spec §8.2)."""

    __tablename__ = "idempotency_keys"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    key: Mapped[str] = mapped_column(String(100), nullable=False, unique=True, index=True)
    buyer_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("portal_users.id"), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    order_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    response_status: Mapped[int] = mapped_column(Integer, nullable=False, default=200)
    response_json: Mapped[dict | None] = mapped_column("response", JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class OrderClaim(Base):
    """A separate replacement/shortage claim lifecycle for delivered orders."""

    __tablename__ = "order_claims"
    __table_args__ = (
        CheckConstraint(
            "status IN ('submitted','under_review','approved','rejected','cancelled')",
            name="valid_order_claim_status",
        ),
        Index("ix_order_claims_buyer_created", "buyer_id", "created_at"),
        Index("ix_order_claims_order_status", "order_id", "status"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    order_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("orders.id", ondelete="CASCADE"), nullable=False
    )
    buyer_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="submitted")
    reason: Mapped[str] = mapped_column(String(40), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    idempotency_key: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="SET NULL"), nullable=True
    )


class OrderClaimItem(Base):
    __tablename__ = "order_claim_items"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="claim_item_quantity_positive"),
        UniqueConstraint("claim_id", "order_item_id", name="uq_order_claim_items_claim_item"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    claim_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("order_claims.id", ondelete="CASCADE"), nullable=False
    )
    order_item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("order_items.id", ondelete="RESTRICT"), nullable=False
    )
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)


class OrderClaimAttachment(Base):
    __tablename__ = "order_claim_attachments"
    __table_args__ = (
        CheckConstraint("size_bytes > 0", name="claim_attachment_size_positive"),
        Index("ix_order_claim_attachments_claim", "claim_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    claim_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("order_claims.id", ondelete="CASCADE"), nullable=False
    )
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


class OrderItemAdjustment(Base):
    """Append-only audit record of administrative adjustments to order line items."""

    __tablename__ = "order_item_adjustments"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    order_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True
    )
    order_item_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, index=True)
    product_id: Mapped[int] = mapped_column(BigInteger, nullable=False, index=True)
    sku: Mapped[str | None] = mapped_column(String(60), nullable=True)
    product_name: Mapped[str | None] = mapped_column(String(180), nullable=True)
    original_quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    final_quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    adjustment_type: Mapped[str] = mapped_column(
        String(20), nullable=False
    )  # "reduced" | "removed"
    reason_code: Mapped[str] = mapped_column(String(60), nullable=False)
    custom_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    order: Mapped[Order] = relationship(back_populates="adjustments", lazy="raise")


class SalesPerformanceAdjustment(Base):
    """Append-only report reductions. Never changes stock, invoices, or money movement."""

    __tablename__ = "sales_performance_adjustments"
    __table_args__ = (
        CheckConstraint(
            "(kind = 'return' AND selling_units_reduction > 0 AND value_reduction >= 0 AND reverses_adjustment_id IS NULL) OR "
            "(kind = 'value_credit' AND selling_units_reduction = 0 AND value_reduction > 0 AND reverses_adjustment_id IS NULL) OR "
            "(kind = 'reversal' AND selling_units_reduction <= 0 AND value_reduction <= 0 AND "
            "(selling_units_reduction < 0 OR value_reduction < 0) AND reverses_adjustment_id IS NOT NULL)",
            name="sales_adjustment_kind_values",
        ),
        CheckConstraint(
            "value_reduction::text NOT IN ('NaN','Infinity','-Infinity')",
            name="sales_adjustment_finite",
        ),
        CheckConstraint(
            "char_length(trim(reason)) BETWEEN 10 AND 500", name="sales_adjustment_reason"
        ),
        CheckConstraint(
            "reason_code IN ('return_confirmed','pricing_correction','goodwill','other')",
            name="sales_adjustment_reason_code",
        ),
        Index("ix_sales_adjustments_order_line", "order_id", "order_item_id", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    order_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    order_item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("order_items.id", ondelete="RESTRICT"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    selling_units_reduction: Mapped[int] = mapped_column(Integer, nullable=False)
    value_reduction: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    claim_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("order_claims.id", ondelete="RESTRICT"), nullable=True
    )
    reverses_adjustment_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("sales_performance_adjustments.id", ondelete="RESTRICT"),
        nullable=True,
        unique=True,
    )
    reason_code: Mapped[str] = mapped_column(String(40), nullable=False)
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    external_reference: Mapped[str | None] = mapped_column(String(120), nullable=True)
    operation_id: Mapped[str] = mapped_column(String(36), nullable=False, unique=True)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    actor_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)

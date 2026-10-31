"""Independent commercial categories; no identity role, tier inference or price effects."""

from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import (
    CHAR,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    String,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.modules.catalog.validation import PRICE_UNIT_CHECK, PRODUCT_SELLING_UNIT_COHERENT
from app.platform.database.database import Base


class CustomerCategory(Base):
    __tablename__ = "customer_categories"
    __table_args__ = (
        CheckConstraint("code ~ '^[A-Z0-9_-]{1,30}$'", name="customer_category_code"),
        CheckConstraint("char_length(btrim(name)) BETWEEN 1 AND 80", name="customer_category_name"),
        CheckConstraint("version > 0", name="customer_category_version"),
        CheckConstraint("creation_request_hash ~ '^[0-9a-f]{64}$'", name="customer_category_hash"),
        CheckConstraint(
            "jsonb_typeof(localized)='object' AND localized-ARRAY['ta','si']='{}'::jsonb "
            "AND (NOT localized ? 'ta' OR (jsonb_typeof(localized->'ta')='string' AND char_length(btrim(localized->>'ta')) BETWEEN 1 AND 80)) "
            "AND (NOT localized ? 'si' OR (jsonb_typeof(localized->'si')='string' AND char_length(btrim(localized->>'si')) BETWEEN 1 AND 80))",
            name="customer_category_localized",
        ),
        Index("uq_customer_category_code", func.lower(text("code")), unique=True),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(30), nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    localized: Mapped[dict] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    active: Mapped[bool] = mapped_column(nullable=False, server_default=text("true"))
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    creation_operation_id: Mapped[UUID] = mapped_column(nullable=False, unique=True)
    creation_request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class BuyerPriceCategory(Base):
    __tablename__ = "buyer_price_categories"
    __table_args__ = (
        CheckConstraint("version > 0", name="buyer_price_category_version"),
        Index("ix_buyer_price_category", "category_id", "buyer_id"),
    )
    buyer_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), primary_key=True
    )
    category_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("customer_categories.id", ondelete="RESTRICT")
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")
    changed_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class PricingRevision(Base):
    __tablename__ = "pricing_revision"
    __table_args__ = (
        CheckConstraint("id=1", name="pricing_revision_singleton"),
        CheckConstraint("version > 0", name="pricing_revision_version"),
    )
    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False)
    version: Mapped[int] = mapped_column(BigInteger, nullable=False)


class PricingOperation(Base):
    __tablename__ = "pricing_operations"
    __table_args__ = (
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="pricing_operation_hash"),
        CheckConstraint("jsonb_typeof(result_json)='object'", name="pricing_operation_result"),
    )
    operation_id: Mapped[UUID] = mapped_column(primary_key=True)
    actor_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    buyer_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    result_json: Mapped[dict] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class CustomerPriceRule(Base):
    """One immutable target/product/quantity band with a captured selling-unit basis."""

    __tablename__ = "customer_price_rules"
    __table_args__ = (
        CheckConstraint(
            "(buyer_id IS NOT NULL)::int + (customer_category_id IS NOT NULL)::int = 1",
            name="price_rule_target",
        ),
        CheckConstraint("min_quantity > 0", name="price_rule_quantity"),
        CheckConstraint(
            "unit_price > 0 AND unit_price::text NOT IN ('NaN','Infinity','-Infinity')",
            name="price_rule_money",
        ),
        CheckConstraint("currency='LKR'", name="price_rule_currency"),
        CheckConstraint(PRICE_UNIT_CHECK, name="price_rule_unit"),
        CheckConstraint(PRODUCT_SELLING_UNIT_COHERENT, name="price_rule_unit_basis"),
        CheckConstraint("inventory_unit_version > 0 AND version > 0", name="price_rule_versions"),
        CheckConstraint("creation_request_hash ~ '^[0-9a-f]{64}$'", name="price_rule_hash"),
        Index(
            "uq_buyer_price_rule_band",
            "product_id",
            "buyer_id",
            "min_quantity",
            unique=True,
            postgresql_where=text("buyer_id IS NOT NULL"),
        ),
        Index(
            "uq_category_price_rule_band",
            "product_id",
            "customer_category_id",
            "min_quantity",
            unique=True,
            postgresql_where=text("customer_category_id IS NOT NULL"),
        ),
        Index(
            "ix_price_rules_buyer_active",
            "buyer_id",
            "product_id",
            text("min_quantity DESC"),
            postgresql_where=text("active"),
        ),
        Index(
            "ix_price_rules_category_active",
            "customer_category_id",
            "product_id",
            text("min_quantity DESC"),
            postgresql_where=text("active"),
        ),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    buyer_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT")
    )
    customer_category_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("customer_categories.id", ondelete="RESTRICT")
    )
    min_quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    currency: Mapped[str] = mapped_column(CHAR(3), nullable=False)
    price_unit: Mapped[str] = mapped_column(String(8), nullable=False)
    pieces_per_unit: Mapped[int] = mapped_column(Integer, nullable=False)
    custom_unit_label: Mapped[str | None] = mapped_column(String(40))
    inventory_unit_version: Mapped[int] = mapped_column(Integer, nullable=False)
    active: Mapped[bool] = mapped_column(nullable=False, server_default=text("true"))
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    updated_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    creation_operation_id: Mapped[UUID] = mapped_column(nullable=False, unique=True)
    creation_request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

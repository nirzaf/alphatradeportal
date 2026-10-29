"""Reporting-owned goals; immutable period identity, versioned business amendments."""

from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class SalesTarget(Base):
    __tablename__ = "sales_targets"
    __table_args__ = (
        UniqueConstraint(
            "user_id", "period_kind", "period_start", "currency", name="uq_sales_target_period"
        ),
        UniqueConstraint("creation_operation_id", name="uq_sales_target_creation_operation"),
        CheckConstraint("period_kind IN ('weekly','monthly')", name="sales_target_period_kind"),
        CheckConstraint("status IN ('active','cancelled')", name="sales_target_status"),
        CheckConstraint("currency = 'LKR'", name="sales_target_currency"),
        CheckConstraint("timezone = 'Asia/Colombo'", name="sales_target_timezone"),
        CheckConstraint("version > 0", name="sales_target_version_positive"),
        CheckConstraint(
            "(period_kind = 'weekly' AND EXTRACT(ISODOW FROM period_start) = 1 AND period_end_exclusive = period_start + 7) OR (period_kind = 'monthly' AND EXTRACT(DAY FROM period_start) = 1 AND period_end_exclusive = (period_start + INTERVAL '1 month')::date)",
            name="sales_target_calendar",
        ),
        CheckConstraint(
            "start_utc = (period_start::timestamp AT TIME ZONE 'Asia/Colombo') AND end_exclusive_utc = (period_end_exclusive::timestamp AT TIME ZONE 'Asia/Colombo')",
            name="sales_target_utc_bounds",
        ),
        CheckConstraint(
            "creation_operation_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'",
            name="sales_target_operation_uuid",
        ),
        CheckConstraint(
            "period_end_exclusive > period_start AND end_exclusive_utc > start_utc",
            name="sales_target_period_order",
        ),
        CheckConstraint(
            "value_target IS NOT NULL OR quantity_target_pieces IS NOT NULL",
            name="sales_target_goal_required",
        ),
        CheckConstraint(
            "value_target IS NULL OR (value_target > 0 AND value_target <= 999999999999.99 AND value_target::text NOT IN ('NaN','Infinity','-Infinity'))",
            name="sales_target_value_finite",
        ),
        CheckConstraint(
            "quantity_target_pieces IS NULL OR (quantity_target_pieces > 0 AND quantity_target_pieces <= 2147483647)",
            name="sales_target_quantity_positive",
        ),
    )
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    period_kind: Mapped[str] = mapped_column(String(8), nullable=False)
    period_start: Mapped[date] = mapped_column(Date, nullable=False)
    period_end_exclusive: Mapped[date] = mapped_column(Date, nullable=False)
    timezone: Mapped[str] = mapped_column(String(40), nullable=False)
    start_utc: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    end_exclusive_utc: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    value_target: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    quantity_target_pieces: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    status: Mapped[str] = mapped_column(
        String(12), nullable=False, default="active", server_default="active"
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    updated_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    creation_operation_id: Mapped[str] = mapped_column(String(36), nullable=False)
    creation_request_hash: Mapped[str] = mapped_column(String(64), nullable=False)

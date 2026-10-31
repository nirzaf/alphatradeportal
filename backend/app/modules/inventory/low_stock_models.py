"""Versioned staff low-stock settings and durable crossing/delivery evidence."""

from datetime import datetime

from app.platform.database.database import Base
from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column


class StaffLowStockAlertConfig(Base):
    __tablename__ = "staff_low_stock_alert_config"
    __table_args__ = (
        CheckConstraint("id = 1", name="staff_low_stock_alert_config_singleton"),
        CheckConstraint("version > 0", name="staff_low_stock_alert_config_version"),
    )

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")
    updated_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class StaffLowStockAlertRecipient(Base):
    __tablename__ = "staff_low_stock_alert_recipients"
    __table_args__ = (
        CheckConstraint("config_id = 1", name="staff_low_stock_recipient_singleton"),
        Index("ix_staff_low_stock_recipient_user", "recipient_id"),
    )

    config_id: Mapped[int] = mapped_column(
        SmallInteger,
        ForeignKey("staff_low_stock_alert_config.id", ondelete="RESTRICT"),
        primary_key=True,
    )
    recipient_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), primary_key=True
    )
    added_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class LowStockEpisode(Base):
    __tablename__ = "low_stock_episodes"
    __table_args__ = (
        CheckConstraint(
            "threshold >= 0 AND available_before > threshold AND available_after <= threshold",
            name="low_stock_episode_crossing",
        ),
        CheckConstraint("inventory_unit_version > 0", name="low_stock_episode_unit_version"),
        UniqueConstraint("product_id", "inventory_command_id", name="uq_low_stock_episode_command"),
        Index("ix_low_stock_episode_product_time", "product_id", "crossed_at", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False
    )
    inventory_command_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("inventory_commands.id", ondelete="RESTRICT"), nullable=False
    )
    threshold: Mapped[int] = mapped_column(Integer, nullable=False)
    available_before: Mapped[int] = mapped_column(Integer, nullable=False)
    available_after: Mapped[int] = mapped_column(Integer, nullable=False)
    inventory_unit_version: Mapped[int] = mapped_column(Integer, nullable=False)
    product_name_snapshot: Mapped[str] = mapped_column(String(180), nullable=False)
    unit_label_snapshot: Mapped[str] = mapped_column(String(80), nullable=False)
    crossed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class LowStockAlertDelivery(Base):
    __tablename__ = "low_stock_alert_deliveries"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending','delivered','suppressed')",
            name="low_stock_delivery_status",
        ),
        CheckConstraint(
            "suppression_code IS NULL OR suppression_code IN ('recipient_removed','recipient_ineligible')",
            name="low_stock_delivery_suppression",
        ),
        CheckConstraint(
            "(status = 'pending' AND processed_at IS NULL AND suppression_code IS NULL) OR "
            "(status = 'delivered' AND processed_at IS NOT NULL AND suppression_code IS NULL) OR "
            "(status = 'suppressed' AND processed_at IS NOT NULL AND suppression_code IS NOT NULL)",
            name="low_stock_delivery_state",
        ),
        UniqueConstraint("episode_id", "recipient_id", name="uq_low_stock_delivery_recipient"),
        Index("ix_low_stock_delivery_claimable", "status", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    episode_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("low_stock_episodes.id", ondelete="RESTRICT"), nullable=False
    )
    recipient_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    status: Mapped[str] = mapped_column(String(12), nullable=False, server_default="pending")
    suppression_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

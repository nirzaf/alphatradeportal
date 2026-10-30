from datetime import datetime

from app.platform.database.database import Base
from sqlalchemy import BigInteger, DateTime, ForeignKey, Index, Integer, String, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column


class StockAdjustment(Base):
    """Audit trail for manual/automatic stock changes (spec §7.2, optional inventory module)."""

    __tablename__ = "stock_adjustments"
    __table_args__ = (
        Index(
            "uq_stock_adjustment_command_product_location",
            "command_id",
            "product_id",
            "location_id",
            unique=True,
            postgresql_where=text("command_id IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("products.id"), nullable=False, index=True
    )
    delta: Mapped[int] = mapped_column(Integer, nullable=False)
    reason_code: Mapped[str] = mapped_column(String(30), nullable=False)
    actor_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    location_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("inventory_locations.id", ondelete="RESTRICT"), nullable=True
    )
    command_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("inventory_commands.id", ondelete="RESTRICT"), nullable=True
    )
    delta_non_sellable: Mapped[int | None] = mapped_column(Integer, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

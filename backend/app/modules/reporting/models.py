from datetime import date
from decimal import Decimal

from sqlalchemy import BigInteger, Date, Integer, Numeric, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class RetentionSnapshot(Base):
    __tablename__ = "retention_snapshots"
    __table_args__ = (
        UniqueConstraint("snapshot_date", "period_days", name="retention_period"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    snapshot_date: Mapped[date] = mapped_column(Date, nullable=False)
    period_days: Mapped[int] = mapped_column(Integer, nullable=False)
    rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)

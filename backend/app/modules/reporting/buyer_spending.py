"""Buyer-owned spending across six Sri Lankan calendar months."""

from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.orders.public import Order
from app.modules.reporting.schemas import SpendingMonth, SpendingSummary

SRI_LANKA = ZoneInfo("Asia/Colombo")
SPENDING_STATUSES = ("approved", "processing", "dispatched", "delivered")


async def get_buyer_spending_summary(
    db: AsyncSession, buyer_id: int, *, now: datetime | None = None
) -> SpendingSummary:
    now = now.astimezone(SRI_LANKA) if now is not None else datetime.now(SRI_LANKA)
    current_month = now.year * 12 + now.month - 1
    boundaries = [
        datetime(index // 12, index % 12 + 1, 1, tzinfo=SRI_LANKA)
        for index in range(current_month - 5, current_month + 2)
    ]
    month = func.date_trunc("month", func.timezone("Asia/Colombo", Order.created_at))
    rows = (
        await db.execute(
            select(month.label("month"), func.sum(Order.total_amount).label("total"))
            .where(
                Order.buyer_id == buyer_id,
                Order.status.in_(SPENDING_STATUSES),
                Order.created_at >= boundaries[0],
                Order.created_at < boundaries[-1],
            )
            .group_by(month)
        )
    ).all()
    totals = {row.month.date().isoformat(): row.total for row in rows}
    months = [
        SpendingMonth(
            month=start.date().isoformat(),
            total=totals.get(start.date().isoformat(), Decimal("0")),
        )
        for start in boundaries[:-1]
    ]
    return SpendingSummary(
        periodStart=boundaries[0].date().isoformat(),
        periodEnd=boundaries[-1].date().isoformat(),
        months=months,
        total=sum((month.total for month in months), Decimal("0")),
    )

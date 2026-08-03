from decimal import Decimal

from pydantic import BaseModel


class RetentionRow(BaseModel):
    periodDays: int
    rate: Decimal
    snapshotDate: str


class UserRetentionRow(BaseModel):
    id: int
    business: str
    contact: str
    status: str
    lastActive: str
    orders: int
    retention7: int
    retention30: int
    retention90: int


class OrderRow(BaseModel):
    id: str
    date: str
    amount: Decimal
    status: str
    items: int
    buyer: str | None = None


class PortalStats(BaseModel):
    activeBuyers: int
    pendingBuyers: int
    totalOrders: int
    grossOrderValue: Decimal
    totalProducts: int
    inStockProducts: int


class PortalResponse(BaseModel):
    products: list[dict]
    retention: list[RetentionRow]
    userRetention: list[UserRetentionRow]
    orders: list[OrderRow]
    stats: PortalStats | None

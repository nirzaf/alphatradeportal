from decimal import Decimal

from pydantic import BaseModel, Field


class ProductRow(BaseModel):
    id: int
    sku: str
    name: str
    category: str
    pack: str
    price: Decimal
    oldPrice: Decimal | None = None
    stock: int | None = None
    inStock: bool = True
    availability: str = "in_stock"
    showStockToBuyers: bool = False
    image: str | None = None
    images: list[str] = Field(default_factory=list)
    badge: str | None = None
    min: int


class RetentionRow(BaseModel):
    periodDays: int
    rate: Decimal
    snapshotDate: str


class UserRetentionRow(BaseModel):
    id: int
    business: str
    contact: str
    status: str
    lastActive: str | None = None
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
    invoice_available: bool = False
    invoice_generated_at: str | None = None


class PortalStats(BaseModel):
    activeBuyers: int
    pendingBuyers: int
    totalOrders: int
    grossOrderValue: Decimal
    totalProducts: int
    inStockProducts: int


class PortalResponse(BaseModel):
    products: list[ProductRow]
    categories: list[str] = Field(default_factory=list)
    retention: list[RetentionRow]
    userRetention: list[UserRetentionRow]
    orders: list[OrderRow]
    stats: PortalStats | None
    unreadNotifications: int = 0

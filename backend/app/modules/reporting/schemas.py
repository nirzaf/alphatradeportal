from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field

from app.modules.catalog.public import AdminCategoryResponse, PriceUnit


class ProductRow(BaseModel):
    id: int
    sku: str
    name: str
    description: str = ""
    localized: dict[str, dict[str, str]] | None = None
    category: str
    categoryLocalized: dict[str, str] | None = None
    pack: str
    priceUnit: PriceUnit = "each"
    piecesPerUnit: int = 1
    customUnitLabel: str | None = None
    price: Decimal
    pricedForQuantity: int = 1
    quantityPricingAvailable: bool = False
    oldPrice: Decimal | None = None
    stock: int | None = None
    inStock: bool = True
    availability: str = "in_stock"
    showStockToBuyers: bool = False
    inventoryEnabled: bool = False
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
    orders7: int = 0
    orders30: int = 0
    orders90: int = 0
    lastOrderAt: datetime | None = None
    lastActiveAt: datetime | None = None


class BuyerOrderingActivitySummary(BaseModel):
    asOfUtc: datetime
    buyersOrdered7: int
    buyersOrdered30: int
    buyersOrdered90: int


class AdminRetentionResponse(BaseModel):
    retention: list[RetentionRow] = Field(default_factory=list)
    users: list[UserRetentionRow] = Field(default_factory=list)
    activitySummary: BuyerOrderingActivitySummary
    page: int
    limit: int
    totalCount: int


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
    submittedOrders: int
    inventoryEnabled: bool


class PortalResponse(BaseModel):
    products: list[ProductRow]
    categories: list[str] = Field(default_factory=list)
    categoryHierarchy: list[AdminCategoryResponse] = Field(default_factory=list)
    categoryLocalized: dict[str, dict[str, str]] = Field(default_factory=dict)
    retention: list[RetentionRow]
    userRetention: list[UserRetentionRow]
    orders: list[OrderRow]
    stats: PortalStats | None
    unreadNotifications: int = 0
    availability: dict[str, str] = Field(default_factory=dict)


class SpendingMonth(BaseModel):
    month: str
    total: Decimal


class SpendingSummary(BaseModel):
    periodStart: str
    periodEnd: str
    months: list[SpendingMonth]
    total: Decimal


class BuyerDashboardResponse(BaseModel):
    spendingSummary: SpendingSummary
    categories: list[str] = Field(default_factory=list)
    categoryHierarchy: list[AdminCategoryResponse] = Field(default_factory=list)
    categoryLocalized: dict[str, dict[str, str]] = Field(default_factory=dict)
    retention: list[RetentionRow] = Field(default_factory=list)
    userRetention: list[UserRetentionRow] = Field(default_factory=list)
    orders: list[OrderRow] = Field(default_factory=list)
    stats: PortalStats | None = None
    unreadNotifications: int = 0

"""Admin wire responses: preserve established JSON names and numeric prices."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.modules.catalog.validation import PriceUnit


class AdminProductImageResponse(BaseModel):
    imageId: int
    position: int
    originalUrl: str
    optimizedUrl: str | None = None
    candidateUrl: str | None = None
    status: Literal[
        "not_started",
        "queued",
        "processing",
        "pending_approval",
        "approved",
        "rejected",
        "failed",
        "paused",
    ]
    model: str | None = None
    attempts: int = 0
    lastError: str | None = None
    processedAt: datetime | None = None
    reviewedAt: datetime | None = None
    reviewedBy: int | None = None


class AdminProductDetailResponse(BaseModel):
    id: int
    sku: str
    name: str
    description: str = ""
    localized: dict[str, dict[str, str]] | None = None
    category: str
    additionalCategoryIds: list[int] = Field(default_factory=list)
    pack: str
    price: float
    priceUnit: PriceUnit = "each"
    piecesPerUnit: int = 1
    customUnitLabel: str | None = None
    oldPrice: float | None = None
    offerPrice: float | None = None
    offerStartsAt: datetime | None = None
    offerEndsAt: datetime | None = None
    offerStatus: str = "none"
    effectivePrice: float | None = None
    discountPercent: int | None = None
    stock: int
    reservedStock: int = 0
    # Additive read metadata; absent older responses are unavailable, not zero.
    onHandStock: int | None = None
    nonSellableStock: int | None = None
    availableStock: int | None = None
    inventoryInitialized: bool | None = None
    inventoryUnitVersion: int | None = None
    lowStockThreshold: int | None = None
    show_stock_to_buyers: bool = False
    showStockToBuyers: bool = False
    badge: str | None = None
    min: int = 1
    increment: int = 1
    maxQuantity: int | None = None
    featuredRank: int = 100
    image: str | None = None
    images: list[str]
    imageAssets: list[AdminProductImageResponse] = []
    active: bool
    createdAt: datetime | None = None
    updatedAt: datetime | None = None


class AdminProductMutationResponse(BaseModel):
    ok: bool
    product: AdminProductDetailResponse


class AdminProductListResponse(BaseModel):
    items: list[AdminProductDetailResponse]
    page: int
    limit: Literal[10] = 10
    totalCount: int
    nextPage: int | None


class AdminBulkResponse(BaseModel):
    ok: bool
    created: int
    updated: int


class AdminCategoryResponse(BaseModel):
    parentId: int | None = None
    depth: int = 1
    path: list[str] = Field(default_factory=list)
    ancestorIds: list[int] = Field(default_factory=list)
    effectiveActive: bool = True
    id: int
    name: str
    localized: dict[str, str] | None = None
    sortOrder: int
    active: bool


class AdminCategoryCreatedResponse(BaseModel):
    ok: bool
    category: AdminCategoryResponse


class CatalogMutationOk(BaseModel):
    ok: bool

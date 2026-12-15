from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    field_validator,
    model_validator,
)

from app.modules.catalog.public import PriceUnit


class OrderItemCreate(BaseModel):
    product_id: int
    quantity: int = Field(ge=1, le=100000)
    # Optional client-side price expectation; mismatches reject with PRICE_CHANGED data (§8.2)
    expected_unit_price: Decimal | None = None
    expected_price_source: Literal["base", "offer", "category_rule", "buyer_rule"] | None = None
    expected_price_rule_id: StrictStr | None = None
    expected_price_rule_version: StrictInt | None = Field(default=None, gt=0, le=2147483647)
    expected_pricing_revision: StrictInt | None = Field(default=None, gt=0, le=9223372036854775807)
    expected_inventory_unit_version: StrictInt | None = Field(default=None, gt=0, le=2147483647)

    @field_validator("expected_price_rule_id", mode="before")
    @classmethod
    def rule_id(cls, value):
        if value is None:
            return None
        from app.modules.catalog.public import pricing_id

        return pricing_id(value)

    expected_price_unit: PriceUnit | None = None
    expected_pieces_per_unit: StrictInt | None = Field(default=None, ge=1, le=2_147_483_647)
    expected_custom_unit_label: StrictStr | None = Field(default=None, max_length=40)

    @model_validator(mode="after")
    def custom_label_requires_custom_unit(self) -> "OrderItemCreate":
        if self.expected_custom_unit_label is not None and self.expected_price_unit != "custom":
            raise ValueError("A custom unit label requires expected_price_unit='custom'")
        return self


class DeliveryDetails(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    recipient_name: StrictStr = Field(min_length=1, max_length=120)
    street_address: StrictStr = Field(min_length=1, max_length=255)
    province: StrictStr = Field(min_length=1, max_length=80)
    district: StrictStr = Field(min_length=1, max_length=80)
    city: StrictStr = Field(min_length=1, max_length=120)
    business_name: StrictStr | None = Field(default=None, max_length=160)
    business_type: StrictStr | None = Field(default=None, max_length=80)
    save_for_future: StrictBool = False

    @field_validator("business_name", "business_type")
    @classmethod
    def optional_business(cls, value: str | None) -> str | None:
        return cls.printable(value) if value else None

    @field_validator("recipient_name", "street_address", "province", "district", "city")
    @classmethod
    def printable(cls, value: str) -> str:
        if not value.isprintable() and any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
            raise ValueError("Invalid delivery detail")
        return value


class OrderCreate(BaseModel):
    delivery: DeliveryDetails | None = None
    items: list[OrderItemCreate] = Field(min_length=1, max_length=100)
    # Optional buyer-supplied snapshot fields (§8.3); defaults fall back to the buyer profile
    po_reference: str | None = Field(default=None, max_length=80)
    payment_terms: str | None = Field(default=None, max_length=80)
    requested_delivery_date: date | None = None
    delivery_address: str | None = Field(default=None, max_length=500)
    billing_address: str | None = Field(default=None, max_length=500)
    # Free-text buyer notes reviewed by the administrator (§5 order review)
    notes: str | None = Field(default=None, max_length=1000)


class PriceWarning(BaseModel):
    product_id: int
    name: str
    expected: Decimal
    current: Decimal
    expected_price_unit: PriceUnit | None = None
    current_price_unit: PriceUnit | None = None
    expected_pieces_per_unit: int | None = None
    current_pieces_per_unit: int | None = None
    expected_custom_unit_label: str | None = None
    current_custom_unit_label: str | None = None


class OrderOut(BaseModel):
    id: str
    date: str
    amount: Decimal
    status: str
    items: int
    buyer: str | None = None
    invoice_available: bool = False
    invoice_generated_at: str | None = None

    model_config = {"from_attributes": True}


class OrderCreateResponse(BaseModel):
    ok: bool
    order_number: str
    total: Decimal
    items: int
    priceWarnings: list[PriceWarning] = []


class OrderListResponse(BaseModel):
    orders: list[OrderOut]
    page: int = 1
    limit: int = 10
    totalCount: int | None = None
    nextPage: int | None = None


class OrderItemOut(BaseModel):
    id: int
    product_id: int
    sku: str | None = None
    name: str | None = None
    pack: str | None = None
    quantity: int
    unit_price: Decimal
    price_unit: PriceUnit | None = None
    pieces_per_unit: int | None = None
    custom_unit_label: str | None = None
    original_price: Decimal | None = None
    line_total: Decimal | None = None
    fulfilled: int = 0
    fulfillment_explicit: bool


class StatusHistoryOut(BaseModel):
    from_status: str | None = None
    to_status: str
    actor_role: str | None = None
    reason: str | None = None
    created_at: str


class OrderItemAdjustmentOut(BaseModel):
    id: int
    order_item_id: int | None = None
    product_id: int
    sku: str | None = None
    product_name: str | None = None
    original_quantity: int
    final_quantity: int
    adjustment_type: str
    reason_code: str
    custom_reason: str | None = None
    created_at: str


class OrderDetailOut(BaseModel):
    order_number: str
    status: str
    total: Decimal
    currency: str
    created_at: str
    business: str | None = None
    contact: str | None = None
    phone: str | None = None
    delivery_address: str | None = None
    billing_address: str | None = None
    po_reference: str | None = None
    payment_terms: str | None = None
    requested_delivery_date: str | None = None
    carrier: str | None = None
    tracking_reference: str | None = None
    cancel_reason: str | None = None
    rejection_reason: str | None = None
    notes: str | None = None
    invoice_url: str | None = None
    invoice_generated_at: str | None = None
    items: list[OrderItemOut]
    history: list[StatusHistoryOut] = []
    adjustments: list[OrderItemAdjustmentOut] = []


class OrderItemAlteration(BaseModel):
    item_id: int
    quantity: int = Field(ge=0, le=100000)
    # Optional per-item reason that overrides the request-level reason for this item
    reason_code: str | None = Field(default=None, min_length=2, max_length=60)
    custom_reason: str | None = Field(default=None, max_length=500)


class OrderAlterationRequest(BaseModel):
    items: list[OrderItemAlteration] = Field(min_length=1, max_length=100)
    reason_code: str = Field(default="other", min_length=2, max_length=60)
    custom_reason: str | None = Field(default=None, max_length=500)
    reason: str | None = Field(default=None, max_length=1000)


class OrderCancelRequest(BaseModel):
    reason: str | None = Field(default="Cancelled by buyer", max_length=500)


class ReorderItemOut(BaseModel):
    order_item_id: int
    product_id: int
    name: str | None = None
    sku: str | None = None
    pack: str | None = None
    requested_quantity: int
    suggested_quantity: int | None = None
    current_price: Decimal | None = None
    priced_for_quantity: int | None = None
    historical_price: Decimal | None = None
    current_price_unit: PriceUnit | None = None
    historical_price_unit: PriceUnit | None = None
    current_pieces_per_unit: int | None = None
    historical_pieces_per_unit: int | None = None
    current_custom_unit_label: str | None = None
    historical_custom_unit_label: str | None = None
    available_stock: int | None = None
    state: str
    issues: list[str] = []


class ReorderResponse(BaseModel):
    order_number: str
    items: list[ReorderItemOut]


ClaimReason = Literal["damaged", "missing", "wrong_item", "quality_issue", "other"]
ClaimStatus = Literal["submitted", "under_review", "approved", "rejected", "cancelled"]


class ClaimItemCreate(BaseModel):
    order_item_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=100000)


class ClaimCreate(BaseModel):
    reason: ClaimReason
    notes: str | None = Field(default=None, max_length=2000)
    items: list[ClaimItemCreate] = Field(min_length=1, max_length=100)


class ClaimAttachmentOut(BaseModel):
    id: int
    filename: str
    mime_type: str
    size_bytes: int
    created_at: str


class ClaimItemOut(ClaimItemCreate):
    product_id: int


class ClaimOut(BaseModel):
    id: int
    order_number: str
    status: ClaimStatus
    reason: ClaimReason
    notes: str | None = None
    created_at: str
    updated_at: str
    items: list[ClaimItemOut]
    attachments: list[ClaimAttachmentOut] = []


class ClaimStatusUpdate(BaseModel):
    status: Literal["under_review", "approved", "rejected", "cancelled"]
    reason: str | None = Field(default=None, max_length=1000)


class OrderRejectRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=500)
    reason_code: str | None = Field(default=None, max_length=60)
    custom_reason: str | None = Field(default=None, max_length=500)

    @field_validator("reason")
    @classmethod
    def normalize_reason(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        if 0 < len(normalized) < 3:
            raise ValueError("reason must contain at least 3 non-whitespace characters")
        return normalized


class AdminOrderStatusUpdate(BaseModel):
    # Fulfilment transitions for approved orders (§9); approve/reject use dedicated endpoints
    status: Literal["processing", "dispatched", "delivered", "cancelled"]
    reason: str | None = Field(default=None, max_length=500)


class FulfillmentItem(BaseModel):
    item_id: int
    fulfilled_quantity: int = Field(ge=0, le=100000)


class FulfillmentUpdate(BaseModel):
    items: list[FulfillmentItem] = Field(min_length=1, max_length=100)


class ShipmentInfo(BaseModel):
    carrier: str | None = Field(default=None, max_length=80)
    tracking_reference: str | None = Field(default=None, max_length=120)
    status: Literal["processing", "dispatched", "delivered", "cancelled"] | None = None

    @field_validator("status", mode="before")
    @classmethod
    def normalize_status(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

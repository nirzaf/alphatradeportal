"""Explicit Group 2 wire projections. Exact totals are decimal/integer strings."""

import re
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    field_validator,
    model_serializer,
    model_validator,
)

from app.modules.reporting.sales_periods import normalize_segment

PositiveID = Annotated[StrictInt, Field(gt=0, le=9223372036854775807)]
GoalPieces = Annotated[StrictInt, Field(gt=0, le=2147483647)]
Reason = Annotated[str, Field(min_length=10, max_length=500)]
Basis = Literal["order_activity", "delivered_sales"]
PeriodKind = Literal["weekly", "monthly"]
TargetStatus = Literal["active", "cancelled"]


class SalesFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")
    basis: Basis = "delivered_sales"
    date_from: date | None = None
    date_to: date | None = None
    currency: str = Field(default="LKR", pattern=r"^[A-Za-z]{3}$")
    sales_owner_id: int | None = Field(default=None, gt=0, le=9223372036854775807)
    unassigned_only: bool = False
    segment_mode: Literal["all", "unclassified", "value"] = "all"
    segment: str | None = Field(default=None, max_length=240)
    status: list[
        Literal[
            "submitted",
            "approved",
            "processing",
            "dispatched",
            "delivered",
            "rejected",
            "cancelled",
        ]
    ] = Field(default_factory=list)
    page: int = Field(default=1, ge=1, le=2147483647)
    limit: int = Field(default=25, ge=1, le=100)
    sort: Literal[
        "staff_name",
        "-staff_name",
        "net_sales_value",
        "-net_sales_value",
        "order_count",
        "-order_count",
    ] = "staff_name"

    @field_validator("unassigned_only", mode="before")
    @classmethod
    def strict_boolean(cls, value: object) -> bool:
        if isinstance(value, bool):
            return value
        if value in ("true", "false"):
            return value == "true"
        raise ValueError("Boolean must be true or false")

    @field_validator("sales_owner_id", "page", "limit", mode="before")
    @classmethod
    def strict_query_integer(cls, value: object) -> object:
        if value is None or type(value) is int:
            return value
        if isinstance(value, str) and re.fullmatch(r"[0-9]+", value):
            return int(value)
        raise ValueError("Expected an integer")

    @model_validator(mode="after")
    def validate_filters(self) -> Self:
        if (self.date_from is None) != (self.date_to is None):
            raise ValueError("REPORT_PERIOD_INVALID")
        if self.date_from is not None and self.date_to is not None:
            days = (self.date_to - self.date_from).days + 1
            if days < 1:
                raise ValueError("REPORT_PERIOD_INVALID")
            if days > 366:
                raise ValueError("REPORT_PERIOD_TOO_LARGE")
        if self.sales_owner_id is not None and self.unassigned_only:
            raise ValueError("REPORT_FILTER_INCOMPATIBLE")
        key, _ = normalize_segment(self.segment)
        if (self.segment_mode == "value") != (key is not None):
            raise ValueError("REPORT_FILTER_INCOMPATIBLE")
        if self.basis == "delivered_sales" and set(self.status) - {"delivered"}:
            raise ValueError("REPORT_FILTER_INCOMPATIBLE")
        self.currency = self.currency.upper()
        self.segment = key
        self.status = sorted(set(self.status))
        return self


class SalesPeriod(BaseModel):
    date_from: date
    date_to: date
    timezone: str = "Asia/Colombo"
    start_utc: datetime
    end_exclusive_utc: datetime


class SalesCoverage(BaseModel):
    value_complete: bool = True
    quantity_complete: bool = True
    unknown_fulfillment_line_count: int = 0
    unknown_piece_composition_line_count: int = 0
    undated_delivered_order_count: int = 0
    duplicate_delivery_history_order_count: int = 0
    historical_unassigned_order_count: int = 0


class SalesMetrics(BaseModel):
    order_count: int = 0
    delivered_order_count: int = 0
    ordered_value: str | None = None
    commercial_order_value: str | None = None
    ordered_selling_units: str | None = None
    delivered_value: str | None = None
    value_reductions: str | None = None
    net_sales_value: str | None = None
    known_net_sales_value: str | None = None
    net_base_pieces: str | None = None
    known_net_base_pieces: str | None = None
    ordered_base_pieces: str | None = None
    known_ordered_base_pieces: str | None = None


class SalesStaffRow(SalesMetrics):
    sales_owner_id: int | None
    staff_name: str
    account_status: str
    coverage: SalesCoverage


class SalesOrderRow(SalesMetrics):
    order_id: int
    order_number: str
    status: str
    event_at: datetime | None
    sales_owner_id: int | None
    staff_name: str
    account_status: str
    sales_attribution_source: str
    segment_key: str | None
    segment_label: str | None
    buyer_id: int | None = None
    business_name: str | None = None
    coverage: SalesCoverage

    @model_serializer(mode="wrap")
    def serialize_projection(self, handler):
        result = handler(self)
        if self.buyer_id is None:
            result.pop("buyer_id", None)
            result.pop("business_name", None)
        return result


class SalesReport(BaseModel):
    basis: Basis
    as_of_utc: datetime
    currency: str
    period: SalesPeriod
    summary: SalesMetrics
    coverage: SalesCoverage
    rows: list[SalesStaffRow]
    page: int
    limit: int
    total_count: int
    restatement_policy: str = "current_restatement_of_delivery_cohort"


class SalesOrderReport(SalesReport):
    rows: list[SalesOrderRow]  # type: ignore[assignment]


class SalesStaffOption(BaseModel):
    id: int
    display_name: str
    account_status: str
    assignable: bool


class SalesSegmentOption(BaseModel):
    key: str
    label: str


class SalesOptions(BaseModel):
    staff: list[SalesStaffOption]
    segments: list[SalesSegmentOption]
    include_unassigned: bool = True
    include_unclassified: bool = True
    page: int
    limit: int
    staff_total_count: int
    segment_total_count: int


def validate_money(value: object) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or not re.fullmatch(
        r"(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?", value
    ):
        raise ValueError("Money must be a finite positive decimal string with at most two decimals")
    amount = Decimal(value)
    if amount <= 0 or amount > Decimal("999999999999.99"):
        raise ValueError("Money out of range")
    return format(amount, ".2f")


class TargetCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    user_id: PositiveID
    period_kind: PeriodKind
    period_start: date
    currency: Literal["LKR"] = "LKR"
    value_target: str | None = None
    quantity_target_pieces: GoalPieces | None = None
    reason: Reason
    operation_id: UUID
    _money = field_validator("value_target", mode="before")(validate_money)

    @model_validator(mode="after")
    def goals(self) -> Self:
        if self.value_target is None and self.quantity_target_pieces is None:
            raise ValueError("At least one goal is required")
        return self


class TargetPatch(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    expected_version: PositiveID
    value_target: str | None = None
    quantity_target_pieces: GoalPieces | None = None
    target_status: TargetStatus | None = None
    reason: Reason
    _money = field_validator("value_target", mode="before")(validate_money)

    @model_validator(mode="after")
    def changes(self) -> Self:
        if not self.model_fields_set.intersection(
            {"value_target", "quantity_target_pieces", "target_status"}
        ):
            raise ValueError("Empty target patch")
        if "target_status" in self.model_fields_set and self.target_status is None:
            raise ValueError("Target status cannot be null")
        return self


class TargetMetricProgress(BaseModel):
    unit: Literal["LKR", "base_pieces"]
    target: str
    achieved: str | None
    known_achieved: str
    remaining: str | None
    exceeded: str | None
    percent: str | None
    visual_percent: str | None
    complete: bool


class TargetAmendment(BaseModel):
    event_type: str
    actor_id: int | None
    created_at: datetime
    reason: str | None
    previous: dict | None
    new: dict | None


class SalesTargetOut(BaseModel):
    target_id: int
    user_id: int
    staff_name: str
    account_status: str
    period_kind: PeriodKind
    period_start: date
    period_end_exclusive: date
    timezone: str
    start_utc: datetime
    end_exclusive_utc: datetime
    currency: Literal["LKR"]
    value_target: str | None
    quantity_target_pieces: str | None
    version: int
    target_status: TargetStatus
    progress_status: Literal[
        "upcoming", "in_progress", "achieved", "ended_below_target", "incomplete_data", "cancelled"
    ]
    value: TargetMetricProgress | None
    quantity: TargetMetricProgress | None
    coverage: SalesCoverage
    as_of_utc: datetime
    replayed: bool = False
    amendments: list[TargetAmendment] = Field(default_factory=list)
    achievement_scope: str = "all_customer_segments_for_target_staff_period_LKR"
    restatement_policy: str = "current_restatement_of_delivery_cohort"


class SalesTargetList(BaseModel):
    rows: list[SalesTargetOut]
    page: int
    limit: int
    total_count: int
    as_of_utc: datetime

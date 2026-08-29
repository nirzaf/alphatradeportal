from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field


class CockpitModel(BaseModel):
    model_config = ConfigDict(populate_by_name=True)


class CockpitPeriod(CockpitModel):
    date_from: str = Field(alias="dateFrom")
    date_to: str = Field(alias="dateTo")
    mode: str = "custom"


class AttentionItem(CockpitModel):
    code: str
    severity: str
    count: int
    section: str
    label: str


class AttentionSummary(CockpitModel):
    total: int
    critical: int
    warning: int
    info: int
    items: list[AttentionItem]


class BuyerSummary(CockpitModel):
    total: int
    active: int
    pending: int
    suspended: int
    disabled: int
    new_during_period: int = Field(alias="newDuringPeriod")
    with_orders_during_period: int = Field(alias="withOrdersDuringPeriod")
    without_recent_order: int = Field(alias="withoutRecentOrder")
    recent: list["RecentBuyer"] = Field(default_factory=list)


class RecentBuyer(CockpitModel):
    business: str | None
    status: str
    created_at: datetime = Field(alias="createdAt")


class RecentOrder(CockpitModel):
    order_number: str = Field(alias="orderNumber")
    business: str | None
    status: str
    total: Decimal
    created_at: datetime = Field(alias="createdAt")


class OrderSummary(CockpitModel):
    total: int
    during_period: int = Field(alias="duringPeriod")
    created_today: int = Field(alias="createdToday")
    requiring_action: int = Field(alias="requiringAction")
    gross_order_value: Decimal = Field(alias="grossOrderValue")
    period_gross_order_value: Decimal = Field(alias="periodGrossOrderValue")
    average_order_value: Decimal = Field(alias="averageOrderValue")
    status_breakdown: dict[str, int] = Field(alias="statusBreakdown")
    recent: list[RecentOrder]


class CatalogSummary(CockpitModel):
    active_products: int = Field(alias="activeProducts")
    inactive_products: int = Field(alias="inactiveProducts")
    in_stock: int = Field(alias="inStock")
    out_of_stock: int = Field(alias="outOfStock")
    low_stock: int = Field(alias="lowStock")
    inventory_enabled: bool = Field(alias="inventoryEnabled")


class DeliveryQueue(CockpitModel):
    pending: int
    processing: int
    failed: int
    completed: int = 0
    oldest_pending_at: datetime | None = Field(default=None, alias="oldestPendingAt")
    status: str = "unknown"
    status_counts: dict[str, int] = Field(default_factory=dict, alias="statusCounts")
    provider_pending: int = Field(default=0, alias="providerPending")
    oldest_provider_pending_at: datetime | None = Field(
        default=None, alias="oldestProviderPendingAt"
    )
    retrying: int = 0
    terminal_failed: int = Field(default=0, alias="terminalFailed")
    expired_claims: int = Field(default=0, alias="expiredClaims")
    claim_lost: int = Field(default=0, alias="claimLost")
    completion_latency_ms: float | None = Field(default=None, alias="completionLatencyMs")
    provider_latency_ms: float | None = Field(default=None, alias="providerLatencyMs")
    oldest_pending_age_seconds: float | None = Field(default=None, alias="oldestPendingAgeSeconds")
    oldest_provider_pending_age_seconds: float | None = Field(
        default=None, alias="oldestProviderPendingAgeSeconds"
    )
    cleanup_backlog: int = Field(default=0, alias="cleanupBacklog")
    oldest_cleanup_at: datetime | None = Field(default=None, alias="oldestCleanupAt")
    oldest_cleanup_age_seconds: float | None = Field(default=None, alias="oldestCleanupAgeSeconds")
    worker_heartbeat_at: datetime | None = Field(default=None, alias="workerHeartbeatAt")
    worker_heartbeat_age_seconds: float | None = Field(
        default=None, alias="workerHeartbeatAgeSeconds"
    )


class CommunicationSummary(CockpitModel):
    email_sent: int = Field(alias="emailSent")
    sms_sent: int = Field(alias="smsSent")
    total_sent: int = Field(alias="totalSent")
    email: DeliveryQueue
    sms: DeliveryQueue
    data_available_from: str | None = Field(alias="dataAvailableFrom")


class QueueHealthDetail(CockpitModel):
    status: str = "unknown"
    queues: dict[str, str] = Field(default_factory=dict)
    worker_heartbeat_at: datetime | None = Field(default=None, alias="workerHeartbeatAt")
    worker_heartbeats: dict[str, datetime | None] = Field(
        default_factory=dict, alias="workerHeartbeats"
    )


class OperationsSummary(CockpitModel):
    communications: CommunicationSummary
    image_enhancement: DeliveryQueue = Field(alias="imageEnhancement")
    media_processing: DeliveryQueue = Field(alias="mediaProcessing")
    product_upload: DeliveryQueue = Field(alias="productUpload")
    queue_health: str = Field(alias="queueHealth")
    queue_health_detail: QueueHealthDetail = Field(
        default_factory=QueueHealthDetail, alias="queueHealthDetail"
    )


class ObservabilitySummary(CockpitModel):
    status: str
    recent_errors: int = Field(alias="recentErrors")
    recent_warnings: int = Field(alias="recentWarnings")
    latest_critical_at: datetime | None = Field(alias="latestCriticalAt")


class HealthSummary(CockpitModel):
    status: str
    checks: dict[str, str]
    observability: ObservabilitySummary | None = None


class SecuritySummary(CockpitModel):
    failed_logins: int = Field(alias="failedLogins")
    otp_failures: int = Field(alias="otpFailures")
    password_reset_activity: int = Field(alias="passwordResetActivity")
    suspended_disabled_accounts: int = Field(alias="suspendedDisabledAccounts")
    active_sessions: int = Field(alias="activeSessions")
    privileged_actions: int = Field(alias="privilegedActions")


class ActivityEvent(CockpitModel):
    source: str
    event_type: str = Field(alias="eventType")
    outcome: str | None
    created_at: datetime = Field(alias="createdAt")
    section: str


class CockpitSummary(CockpitModel):
    generated_at: datetime = Field(alias="generatedAt")
    period: CockpitPeriod
    attention: AttentionSummary
    buyers: BuyerSummary
    orders: OrderSummary
    catalog: CatalogSummary
    operations: OperationsSummary
    health: HealthSummary
    security: SecuritySummary
    recent_activity: list[ActivityEvent] = Field(alias="recentActivity")

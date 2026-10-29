"""Application composition point for SQLAlchemy model discovery.

Alembic and startup import this module explicitly so platform database code does
not need to know about business modules.
"""

from app.modules.administration.access_models import (
    AccessRole,
    AccessRolePermission,
    UserPermissionOverride,
)
from app.modules.administration.campaign_models import CampaignJob, CampaignRecipient
from app.modules.administration.runtime_settings import SystemSetting
from app.modules.analytics.models import CatalogAnalyticsEvent
from app.modules.buyers.models import BuyerNotificationPreference, DraftCart, SavedProduct, User
from app.modules.catalog.models import (
    Product,
    ProductCategory,
    ProductImage,
    ProductImageEnhancement,
    ProductImageJob,
    StagedProductUpload,
)
from app.modules.feedback.models import FeedbackAttachment, FeedbackEntry
from app.modules.inventory.models import StockAdjustment
from app.modules.media.models import ImageProviderRateLimit, MediaAsset, MediaAssetJob
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.models import (
    CommunicationDeliveryEvent,
    MailTransactionEvent,
    Notification,
    StockAlert,
)
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.orders.models import (
    IdempotencyKey,
    Order,
    OrderClaim,
    OrderClaimAttachment,
    OrderClaimItem,
    OrderItem,
    OrderItemAdjustment,
    OrderStatusHistory,
    SalesPerformanceAdjustment,
)
from app.modules.reporting.models import RetentionSnapshot
from app.modules.reporting.sales_models import SalesTarget
from app.platform.observability.audit import AuditEvent
from app.platform.observability.worker_heartbeat import WorkerHeartbeat
from app.platform.storage.models import DerivedAssetCleanupJob

__all__ = [
    "AccessRole",
    "AccessRolePermission",
    "UserPermissionOverride",
    "AuditEvent",
    "CampaignJob",
    "CampaignRecipient",
    "CatalogAnalyticsEvent",
    "BuyerNotificationPreference",
    "CommunicationDeliveryEvent",
    "DerivedAssetCleanupJob",
    "DraftCart",
    "EmailOutbox",
    "FeedbackAttachment",
    "FeedbackEntry",
    "IdempotencyKey",
    "ImageProviderRateLimit",
    "MailTransactionEvent",
    "MediaAsset",
    "MediaAssetJob",
    "Notification",
    "StockAlert",
    "Order",
    "OrderClaim",
    "OrderClaimAttachment",
    "OrderClaimItem",
    "OrderItem",
    "OrderItemAdjustment",
    "OrderStatusHistory",
    "SalesPerformanceAdjustment",
    "SalesTarget",
    "Product",
    "ProductCategory",
    "ProductImage",
    "ProductImageEnhancement",
    "ProductImageJob",
    "RetentionSnapshot",
    "SavedProduct",
    "SmsOutbox",
    "StagedProductUpload",
    "StockAdjustment",
    "SystemSetting",
    "User",
    "WorkerHeartbeat",
]

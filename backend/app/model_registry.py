"""Application composition point for SQLAlchemy model discovery.

Alembic and startup import this module explicitly so platform database code does
not need to know about business modules.
"""

from app.modules.administration.campaign_models import CampaignJob, CampaignRecipient
from app.modules.administration.runtime_settings import SystemSetting
from app.modules.analytics.models import CatalogAnalyticsEvent
from app.modules.buyers.models import User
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
)
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.orders.models import (
    IdempotencyKey,
    Order,
    OrderItem,
    OrderItemAdjustment,
    OrderStatusHistory,
)
from app.modules.reporting.models import RetentionSnapshot
from app.platform.observability.audit import AuditEvent
from app.platform.observability.worker_heartbeat import WorkerHeartbeat
from app.platform.storage.models import DerivedAssetCleanupJob

__all__ = [
    "AuditEvent",
    "CampaignJob",
    "CampaignRecipient",
    "CatalogAnalyticsEvent",
    "CommunicationDeliveryEvent",
    "DerivedAssetCleanupJob",
    "EmailOutbox",
    "FeedbackAttachment",
    "FeedbackEntry",
    "IdempotencyKey",
    "ImageProviderRateLimit",
    "MailTransactionEvent",
    "MediaAsset",
    "MediaAssetJob",
    "Notification",
    "Order",
    "OrderItem",
    "OrderItemAdjustment",
    "OrderStatusHistory",
    "Product",
    "ProductCategory",
    "ProductImage",
    "ProductImageEnhancement",
    "ProductImageJob",
    "RetentionSnapshot",
    "SmsOutbox",
    "StagedProductUpload",
    "StockAdjustment",
    "SystemSetting",
    "User",
    "WorkerHeartbeat",
]

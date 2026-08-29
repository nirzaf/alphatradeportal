"""Application composition point for SQLAlchemy model discovery.

Alembic and startup import this module explicitly so platform database code does
not need to know about business modules.
"""

from app.platform.auth.admin_client import AuthAuditLog
from app.platform.observability.audit import AuditEvent
from app.platform.observability.worker_heartbeat import WorkerHeartbeat
from app.modules.administration.runtime_settings import SystemSetting
from app.modules.administration.campaign_models import CampaignJob, CampaignRecipient
from app.modules.buyers.models import User
from app.modules.catalog.models import (
    Product,
    ProductCategory,
    ProductImage,
    ProductImageEnhancement,
    ProductImageJob,
    StagedProductUpload,
)
from app.modules.inventory.models import StockAdjustment
from app.modules.media.models import (
    MediaAsset,
    MediaAssetJob,
)
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.models import CommunicationDeliveryEvent, MailTransactionEvent, Notification
from app.modules.orders.models import IdempotencyKey, Order, OrderItem, OrderItemAdjustment, OrderStatusHistory
from app.modules.reporting.models import RetentionSnapshot
from app.modules.analytics.models import CatalogAnalyticsEvent
from app.modules.feedback.models import FeedbackAttachment, FeedbackEntry
from app.platform.storage.models import DerivedAssetCleanupJob

__all__ = [name for name in globals() if not name.startswith("_")]

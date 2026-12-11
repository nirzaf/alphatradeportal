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
from app.modules.administration.facebook_publishing_models import (
    FacebookOAuthState,
    FacebookPageConnection,
    FacebookPublication,
)
from app.modules.administration.promotion_models import (
    PromotionBannerSchedule,
    PromotionDecision,
    PromotionDraft,
    PromotionRevision,
    PromotionScheduleEvent,
    PromotionWorkflowState,
)
from app.modules.administration.runtime_settings import SystemSetting
from app.modules.analytics.models import (
    CatalogAnalyticsEvent,
    PromotionAttributionConsent,
    PromotionAttributionConversion,
    PromotionAttributionDiscard,
    PromotionAttributionObservation,
    PromotionConsentWithdrawalFence,
)
from app.modules.app_updates.public import AppUpdateRequest
from app.modules.buyers.models import BuyerNotificationPreference, DraftCart, SavedProduct, User
from app.modules.catalog.customer_pricing_models import (
    BuyerPriceCategory,
    CustomerCategory,
    CustomerPriceRule,
    PricingOperation,
    PricingRevision,
)
from app.modules.catalog.import_models import CatalogChangePlan, CatalogChangePlanRow
from app.modules.catalog.models import (
    Product,
    ProductCategory,
    ProductImage,
    ProductImageEnhancement,
    ProductImageJob,
    StagedProductUpload,
)
from app.modules.feedback.models import FeedbackAttachment, FeedbackEntry
from app.modules.inventory.ledger_models import (
    InventoryBalance,
    InventoryCommand,
    ReservationAllocation,
    StockMovement,
)
from app.modules.inventory.location_models import InventoryLocation
from app.modules.inventory.low_stock_models import (
    LowStockAlertDelivery,
    LowStockEpisode,
    StaffLowStockAlertConfig,
    StaffLowStockAlertRecipient,
)
from app.modules.inventory.models import StockAdjustment
from app.modules.inventory.workflow_models import (
    InventoryCount,
    InventoryCountLine,
    StockAdjustmentRequest,
    StockAdjustmentRequestLine,
)
from app.modules.media.models import ImageProviderRateLimit, MediaAsset, MediaAssetJob
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.models import (
    CommunicationDeliveryEvent,
    MailTransactionEvent,
    Notification,
    StockAlert,
)
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.orders.activity_models import OrderOperationalNote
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
from app.modules.orders.return_models import (
    PhysicalReturn,
    PhysicalReturnLine,
    ReturnDisposition,
    ReturnOperation,
    ReturnReceipt,
    ReturnReceiptLine,
)
from app.modules.reporting.models import RetentionSnapshot
from app.modules.reporting.sales_models import SalesTarget
from app.modules.tasks.models import (
    InternalTask,
    TaskComment,
    TaskHistory,
    TaskOperation,
    TaskReminderReceipt,
)
from app.modules.whatsapp.models import (
    WhatsAppAction,
    WhatsAppBuyerLink,
    WhatsAppCampaign,
    WhatsAppCampaignRecipient,
    WhatsAppCheckoutIntent,
    WhatsAppConsent,
    WhatsAppConversation,
    WhatsAppInboundEvent,
    WhatsAppLinkChallenge,
    WhatsAppMessage,
    WhatsAppOrderAttribution,
    WhatsAppOutbox,
)
from app.platform.observability.audit import AuditEvent
from app.platform.observability.worker_heartbeat import WorkerHeartbeat
from app.platform.storage.models import DerivedAssetCleanupJob

__all__ = [
    "CatalogChangePlan",
    "CatalogChangePlanRow",
    "AppUpdateRequest",
    "CustomerCategory",
    "CustomerPriceRule",
    "BuyerPriceCategory",
    "PricingRevision",
    "PricingOperation",
    "PhysicalReturn",
    "PhysicalReturnLine",
    "ReturnReceipt",
    "ReturnReceiptLine",
    "ReturnDisposition",
    "ReturnOperation",
    "AccessRole",
    "AccessRolePermission",
    "UserPermissionOverride",
    "AuditEvent",
    "CampaignJob",
    "CampaignRecipient",
    "PromotionBannerSchedule",
    "PromotionDecision",
    "PromotionDraft",
    "PromotionRevision",
    "PromotionScheduleEvent",
    "PromotionWorkflowState",
    "FacebookOAuthState",
    "FacebookPageConnection",
    "FacebookPublication",
    "CatalogAnalyticsEvent",
    "PromotionAttributionConsent",
    "PromotionAttributionConversion",
    "PromotionAttributionDiscard",
    "PromotionAttributionObservation",
    "PromotionConsentWithdrawalFence",
    "BuyerNotificationPreference",
    "CommunicationDeliveryEvent",
    "DerivedAssetCleanupJob",
    "DraftCart",
    "EmailOutbox",
    "FeedbackAttachment",
    "FeedbackEntry",
    "IdempotencyKey",
    "ImageProviderRateLimit",
    "InventoryLocation",
    "LowStockAlertDelivery",
    "LowStockEpisode",
    "InventoryBalance",
    "InventoryCommand",
    "InternalTask",
    "TaskComment",
    "TaskReminderReceipt",
    "ReservationAllocation",
    "StockMovement",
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
    "OrderOperationalNote",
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
    "StaffLowStockAlertConfig",
    "StaffLowStockAlertRecipient",
    "InventoryCount",
    "InventoryCountLine",
    "StockAdjustmentRequest",
    "StockAdjustmentRequestLine",
    "SystemSetting",
    "TaskHistory",
    "TaskOperation",
    "User",
    "WhatsAppAction",
    "WhatsAppBuyerLink",
    "WhatsAppCampaign",
    "WhatsAppCampaignRecipient",
    "WhatsAppCheckoutIntent",
    "WhatsAppConsent",
    "WhatsAppConversation",
    "WhatsAppInboundEvent",
    "WhatsAppLinkChallenge",
    "WhatsAppMessage",
    "WhatsAppOrderAttribution",
    "WhatsAppOutbox",
    "WorkerHeartbeat",
]

"""Application composition point for SQLAlchemy model discovery.

Alembic and startup import this module explicitly so platform database code does
not need to know about business modules. Keep every mapped model imported here
until its owning feature package is relocated.
"""

from app.modules.administration.audit_event import AuditEvent
from app.modules.administration.auth_audit_log import AuthAuditLog
from app.modules.administration.retention import RetentionSnapshot
from app.modules.administration.system_setting import SystemSetting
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
from app.modules.notifications.models import Notification
from app.modules.orders.models import IdempotencyKey, Order, OrderItem, OrderStatusHistory

__all__ = [name for name in globals() if not name.startswith("_")]

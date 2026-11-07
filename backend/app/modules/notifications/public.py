"""Public façade for the notifications module."""

from app.modules.notifications.access import notification_predicate
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.image_enhancement_ready import notify_image_enhancement_ready
from app.modules.notifications.localization import (
    buyer_account_status_sms,
    campaign_sms,
    normalize_locale,
    order_approval_sms,
    order_status_sms,
)
from app.modules.notifications.models import (
    CommunicationDeliveryEvent,
    MailTransactionEvent,
    Notification,
    StockAlert,
)
from app.modules.notifications.order_webhook import queue_order_status_event
from app.modules.notifications.outbox import (
    backlog_snapshot,
    flush_pending,
    queue_email,
    queue_sms,
    try_deliver,
    try_deliver_sms,
)
from app.modules.notifications.realtime import (
    notification_listener as _notification_listener,
)
from app.modules.notifications.realtime import (
    publish_app_update_requested,
    publish_stock_changed,
)
from app.modules.notifications.service import create_notification
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.notifications.usesend_webhook import USESEND_EVENT_TYPES

notification_listener = _notification_listener

__all__ = [
    "notification_predicate",
    "EmailOutbox",
    "CommunicationDeliveryEvent",
    "MailTransactionEvent",
    "Notification",
    "StockAlert",
    "SmsOutbox",
    "backlog_snapshot",
    "buyer_account_status_sms",
    "campaign_sms",
    "flush_pending",
    "queue_email",
    "queue_sms",
    "queue_order_status_event",
    "normalize_locale",
    "order_approval_sms",
    "order_status_sms",
    "try_deliver",
    "try_deliver_sms",
    "create_notification",
    "notify_image_enhancement_ready",
    "publish_stock_changed",
    "publish_app_update_requested",
    "USESEND_EVENT_TYPES",
]

"""Public façade for the notifications module."""
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.models import CommunicationDeliveryEvent, Notification
from app.modules.notifications.sms_outbox import SmsOutbox
from app.modules.notifications.outbox import (
    backlog_snapshot,
    flush_pending,
    queue_email,
    queue_sms,
    try_deliver,
    try_deliver_sms,
)
from app.modules.notifications.localization import campaign_sms, normalize_locale, order_approval_sms
from app.modules.notifications.service import create_notification

__all__ = [
    "EmailOutbox",
    "CommunicationDeliveryEvent",
    "Notification",
    "SmsOutbox",
    "backlog_snapshot",
    "flush_pending",
    "queue_email",
    "queue_sms",
    "try_deliver",
    "try_deliver_sms",
    "create_notification",
]

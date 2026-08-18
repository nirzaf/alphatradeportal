"""Public façade for the notifications module."""
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.models import Notification
from app.modules.notifications.outbox import backlog_snapshot, flush_pending, queue_email

__all__ = [
    "EmailOutbox",
    "Notification",
    "backlog_snapshot",
    "flush_pending",
    "queue_email",
]

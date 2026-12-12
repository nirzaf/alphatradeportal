"""Composition entry point for transactional WhatsApp order updates."""

from .campaign_review import create_review, review_expires_at, review_membership
from .campaigns import (
    CampaignCommit,
    campaign_audience,
    campaign_detail,
    cancel_campaign,
    existing_campaign,
    list_campaigns,
    lock_campaign_operation,
    persist_campaign,
)
from .control import channel_context, current, order_config
from .order_updates import enqueue_order_update
from .qualification import current_evidence
from .qualification import public_contact_number as _verified_number
from .templates import current_inventory

_refreshing = False


async def _refresh_contact(config):
    # Never hold a request transaction over Meta. Check the current deployment
    # and encrypted scope again, even when the original view has gone away.
    global _refreshing
    if _refreshing:
        return
    _refreshing = True
    try:
        async with channel_context():
            return _verified_number(current(config))
    finally:
        _refreshing = False


async def public_contact_number(config, db, background=None):
    if not config.whatsapp_live_enabled:
        return None
    channel = await order_config(db, config)
    if not channel.whatsapp_live_enabled or channel.whatsapp_configuration_issue:
        return None
    if not current_evidence(channel) or not current_inventory(channel):
        if background:
            background.add_task(_refresh_contact, config)
        return None
    return _verified_number(channel)


__all__ = [
    "CampaignCommit",
    "campaign_audience",
    "campaign_detail",
    "cancel_campaign",
    "existing_campaign",
    "list_campaigns",
    "lock_campaign_operation",
    "persist_campaign",
    "create_review",
    "review_expires_at",
    "enqueue_order_update",
    "public_contact_number",
    "review_membership",
]

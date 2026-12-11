"""Aggregate channel facts without loading a conversation, message body or recipient list."""

from datetime import datetime
from decimal import Decimal

from sqlalchemy import and_, distinct, func, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import User
from app.modules.orders.public import Order

from .models import (
    WhatsAppBuyerLink,
    WhatsAppCampaign,
    WhatsAppCampaignRecipient,
    WhatsAppCheckoutIntent,
    WhatsAppConsent,
    WhatsAppConversation,
    WhatsAppMessage,
    WhatsAppOrderAttribution,
    WhatsAppOutbox,
)
from .schemas import Payload


class ChannelOrderAggregate(Payload):
    status: str
    orders: int
    order_value: Decimal


class DeliveryCounts(Payload):
    queued: int = 0
    claimed: int = 0
    sending: int = 0
    accepted: int = 0
    delivered: int = 0
    read: int = 0
    failed: int = 0
    cancelled: int = 0
    unknown: int = 0


class ChannelAnalytics(Payload):
    since: datetime
    until: datetime
    buyers: int
    order_statuses: list[ChannelOrderAggregate]
    active_linked_buyers: int
    order_updates_opt_ins: int
    marketing_opt_ins: int
    campaign_recipients: int
    messages: DeliveryCounts


async def channel_analytics(
    db: AsyncSession, *, number: str, since: datetime, until: datetime
) -> ChannelAnalytics:
    # One grand-total group counts buyers across statuses, not the sum of per-status counts.
    orders = await db.execute(
        select(
            Order.status,
            func.count(),
            func.sum(Order.total_amount),
            func.count(distinct(Order.buyer_id)),
        )
        .select_from(Order)
        .join(WhatsAppOrderAttribution, WhatsAppOrderAttribution.order_id == Order.id)
        .join(
            WhatsAppCheckoutIntent,
            WhatsAppCheckoutIntent.id == WhatsAppOrderAttribution.checkout_intent_id,
        )
        .join(
            WhatsAppConversation, WhatsAppConversation.id == WhatsAppCheckoutIntent.conversation_id
        )
        .where(
            WhatsAppConversation.phone_number_id == number,
            Order.created_at >= since,
            Order.created_at < until,
        )
        .group_by(func.grouping_sets(tuple_(Order.status), tuple_()))
        .order_by(Order.status)
    )
    buyers = 0
    statuses = []
    for status, count, value, distinct_buyers in orders:
        if status is None:
            buyers = distinct_buyers
        else:
            statuses.append(ChannelOrderAggregate(status=status, orders=count, order_value=value))

    # These are current link/permission records, not a claim of provider reachability.
    people = func.count(distinct(WhatsAppBuyerLink.buyer_id))
    links = (
        await db.execute(
            select(
                people,
                people.filter(WhatsAppConsent.purpose == "order_updates"),
                people.filter(WhatsAppConsent.purpose == "marketing"),
            )
            .select_from(WhatsAppBuyerLink)
            .join(User, User.id == WhatsAppBuyerLink.buyer_id)
            .join(
                WhatsAppConversation, WhatsAppConversation.id == WhatsAppBuyerLink.conversation_id
            )
            .outerjoin(
                WhatsAppConsent,
                and_(
                    WhatsAppConsent.buyer_id == WhatsAppBuyerLink.buyer_id,
                    WhatsAppConsent.sender_digest == WhatsAppBuyerLink.sender_digest,
                    WhatsAppConsent.granted_at.is_not(None),
                    WhatsAppConsent.revoked_at.is_(None),
                ),
            )
            .where(
                User.role == "buyer",
                User.status == "active",
                WhatsAppConversation.phone_number_id == number,
                WhatsAppBuyerLink.revoked_at.is_(None),
                WhatsAppBuyerLink.expires_at > until,
            )
        )
    ).one()

    # 078 has no outbox creation timestamp. Use the unique message projection's
    # recorded time; for legacy jobs without one, use their persisted due time.
    recorded_at = func.coalesce(WhatsAppMessage.created_at, WhatsAppOutbox.due_at)
    deliveries = await db.execute(
        select(WhatsAppOutbox.status, func.count())
        .outerjoin(WhatsAppMessage, WhatsAppMessage.outbox_id == WhatsAppOutbox.id)
        .where(WhatsAppOutbox.phone_number_id == number, recorded_at >= since, recorded_at < until)
        .group_by(WhatsAppOutbox.status)
    )
    recipients = await db.scalar(
        select(func.count(distinct(WhatsAppCampaignRecipient.buyer_id)))
        .select_from(WhatsAppCampaignRecipient)
        .join(WhatsAppCampaign, WhatsAppCampaign.id == WhatsAppCampaignRecipient.campaign_id)
        .join(WhatsAppBuyerLink, WhatsAppBuyerLink.id == WhatsAppCampaignRecipient.link_id)
        .join(WhatsAppConversation, WhatsAppConversation.id == WhatsAppBuyerLink.conversation_id)
        .where(
            WhatsAppConversation.phone_number_id == number,
            WhatsAppCampaign.created_at >= since,
            WhatsAppCampaign.created_at < until,
        )
    )
    return ChannelAnalytics(
        since=since,
        until=until,
        buyers=buyers,
        order_statuses=statuses,
        active_linked_buyers=links[0],
        order_updates_opt_ins=links[1],
        marketing_opt_ins=links[2],
        campaign_recipients=recipients or 0,
        messages=DeliveryCounts.model_validate({status: count for status, count in deliveries}),
    )

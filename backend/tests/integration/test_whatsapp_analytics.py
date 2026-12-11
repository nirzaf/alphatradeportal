"""Read-model evidence comes from canonical rows, not duplicated status callbacks."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from app.modules.orders.public import Order
from app.modules.whatsapp.analytics import channel_analytics
from app.modules.whatsapp.models import (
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
from app.platform.database.database import async_session
from sqlalchemy import text

pytestmark = pytest.mark.integration


@pytest.mark.asyncio
async def test_report_counts_current_facts_once_with_half_open_utc_boundaries(
    approved_promotion_revision,
):
    since = datetime(2026, 1, 1, tzinfo=UTC)
    until = since + timedelta(days=1)
    async with async_session() as db, db.begin():
        buyer = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-buyer'")
        )
        admin = await db.scalar(
            text("SELECT id FROM portal_users WHERE auth_user_id='integration-admin'")
        )
        channel = WhatsAppConversation(id=uuid4(), phone_number_id="901", sender_digest="a" * 64)
        db.add(channel)
        await db.flush()
        link = WhatsAppBuyerLink(
            id=uuid4(),
            conversation_id=channel.id,
            buyer_id=buyer,
            auth_subject="integration-buyer",
            sender_digest=channel.sender_digest,
            authorized_at=since,
            expires_at=until + timedelta(days=1),
        )
        db.add(link)
        await db.flush()
        for purpose in ("order_updates", "marketing"):
            db.add(
                WhatsAppConsent(
                    buyer_id=buyer,
                    sender_digest=channel.sender_digest,
                    purpose=purpose,
                    granted_at=since,
                    revoked_at=until if purpose == "marketing" else None,
                    source="buyer_portal",
                    policy_version="1",
                )
            )

        for idx, (created_at, attributed, status) in enumerate(
            (
                (since, True, "approved"),
                (since, True, "submitted"),
                (since, False, "submitted"),
                (until, True, "submitted"),
            )
        ):
            order = Order(
                buyer_id=buyer,
                order_number=f"WA-TEST-{idx}",
                total_amount=Decimal("100.10"),
                created_at=created_at,
                status=status,
            )
            db.add(order)
            await db.flush()
            if attributed:
                intent = WhatsAppCheckoutIntent(
                    id=uuid4(),
                    link_id=link.id,
                    buyer_id=buyer,
                    conversation_id=channel.id,
                    cart_version=1,
                    quote_revision="1",
                    expires_at=until,
                    order_id=order.id,
                    idempotency_key=uuid4(),
                )
                db.add(intent)
                await db.flush()
                db.add(WhatsAppOrderAttribution(order_id=order.id, checkout_intent_id=intent.id))

        revision = await approved_promotion_revision(db, created_by=admin)
        for state in ("cancelled", "completed"):
            campaign = WhatsAppCampaign(
                id=uuid4(),
                revision_id=revision,
                revision_hash="b" * 64,
                template_name="fixture",
                template_locale="en",
                operator_id=admin,
                preview_digest="c" * 64,
                status=state,
                created_at=since,
            )
            db.add(campaign)
            await db.flush()
            db.add(
                WhatsAppCampaignRecipient(
                    campaign_id=campaign.id,
                    buyer_id=buyer,
                    link_id=link.id,
                    link_version=1,
                    status="cancelled" if state == "cancelled" else "unknown",
                )
            )

        for status, recorded_at in (
            ("accepted", since),
            ("read", since),
            ("unknown", since),
            ("failed", until),
        ):
            job = WhatsAppOutbox(
                id=uuid4(),
                delivery_key=uuid4().hex,
                conversation_id=channel.id,
                phone_number_id="901",
                purpose="service",
                payload_kind="text",
                due_at=until,
                expires_at=until,
                status=status,
            )
            db.add(job)
            await db.flush()
            db.add(
                WhatsAppMessage(
                    id=uuid4(),
                    conversation_id=channel.id,
                    phone_number_id="901",
                    direction="outbound",
                    message_type="text",
                    outbox_id=job.id,
                    status="queued",
                    created_at=recorded_at,
                )
            )
        await db.flush()
        report = await channel_analytics(db, number="901", since=since, until=until)
        assert report.buyers == 1
        assert [(row.status, row.orders, row.order_value) for row in report.order_statuses] == [
            ("approved", 1, Decimal("100.10")),
            ("submitted", 1, Decimal("100.10")),
        ]
        assert (
            report.active_linked_buyers,
            report.order_updates_opt_ins,
            report.marketing_opt_ins,
        ) == (1, 1, 0)
        assert report.campaign_recipients == 1
        assert {k: v for k, v in report.messages.model_dump().items() if v} == {
            "accepted": 1,
            "read": 1,
            "unknown": 1,
        }
        other = await channel_analytics(db, number="999", since=since, until=until)
        assert (
            not other.order_statuses
            and other.active_linked_buyers == other.campaign_recipients == other.buyers == 0
        )
        assert sum(other.messages.model_dump().values()) == 0

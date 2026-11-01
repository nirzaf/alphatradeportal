import pytest
from app.modules.administration import campaigns
from app.modules.administration.campaign_models import CampaignJob, CampaignRecipient
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.models import Notification
from app.modules.notifications.sms_outbox import SmsOutbox
from app.platform.database.database import async_session, engine
from sqlalchemy import func, select, text

pytestmark = pytest.mark.integration


@pytest.mark.asyncio
async def test_campaign_fanout_is_resumable_and_deduplicates_recipients(
    monkeypatch, approved_promotion_revision
):
    monkeypatch.setattr(campaigns.settings, "campaign_fanout_batch_size", 10)
    async with engine.begin() as connection:
        await connection.execute(
            text(
                """
                INSERT INTO portal_users
                  (business_name, contact_name, email, phone, auth_user_id, role, status, language_preference)
                SELECT
                  'Campaign Buyer ' || value,
                  'Buyer ' || value,
                  'campaign-' || value || '@example.test',
                  '+9477100' || lpad(value::text, 4, '0'),
                  'campaign-buyer-' || value,
                  'buyer',
                  'active',
                  CASE value % 3 WHEN 0 THEN 'si' WHEN 1 THEN 'ta' ELSE 'en' END
                FROM generate_series(1, 24) AS value
                """
            )
        )

    async with async_session() as session, session.begin():
        admin_id = await session.scalar(
            select(text("id")).select_from(text("portal_users")).where(text("role = 'admin'"))
        )
        revision_id = await approved_promotion_revision(
            session,
            created_by=int(admin_id),
            campaign_type="new_products",
            asset_url="https://cdn.example.test/campaign.webp",
            destination_url="https://alphatradecentre.com/",
        )
        job = await campaigns.create_campaign_job(
            session,
            campaign_type="new_products",
            banner_url="https://cdn.example.test/campaign.webp",
            link_url="https://alphatradecentre.com/",
            created_by=int(admin_id),
            idempotency_key="integration-campaign-0001",
            promotion_revision_id=revision_id,
        )
        job_id = job.id

    first_lease = await campaigns._claim_campaign_job()
    assert first_lease is not None
    assert await campaigns._process_campaign_batch(first_lease) == "processing"
    await campaigns._release_campaign_claim(first_lease)

    resumed_lease = await campaigns._claim_campaign_job()
    assert resumed_lease is not None
    while await campaigns._process_campaign_batch(resumed_lease) == "processing":
        pass

    async with async_session() as session:
        completed = await session.get(CampaignJob, job_id)
        assert completed is not None
        assert completed.status == "completed"
        assert completed.processed_count == 25
        assert completed.notifications_queued == 25
        assert completed.emails_queued == 25
        assert completed.sms_queued == 24
        assert (
            await session.scalar(
                select(func.count())
                .select_from(CampaignRecipient)
                .where(CampaignRecipient.campaign_job_id == job_id)
            )
            == 25
        )
        assert (
            await session.scalar(
                select(func.count())
                .select_from(Notification)
                .where(Notification.entity_id == job_id)
            )
            == 25
        )
        assert (
            await session.scalar(
                select(func.count()).select_from(EmailOutbox).where(EmailOutbox.entity_id == job_id)
            )
            == 25
        )
        assert (
            await session.scalar(
                select(func.count()).select_from(SmsOutbox).where(SmsOutbox.entity_id == job_id)
            )
            == 24
        )

    # A replay with the same key returns the original durable job.
    async with async_session() as session, session.begin():
        admin_id = await session.scalar(
            select(text("id")).select_from(text("portal_users")).where(text("role = 'admin'"))
        )
        replay = await campaigns.create_campaign_job(
            session,
            campaign_type="new_products",
            banner_url="https://cdn.example.test/campaign.webp",
            link_url="https://alphatradecentre.com/",
            created_by=int(admin_id),
            idempotency_key="integration-campaign-0001",
            promotion_revision_id=revision_id,
        )
        assert replay.id == job_id

    async with async_session() as session:
        assert await session.scalar(select(func.count()).select_from(CampaignJob)) == 1

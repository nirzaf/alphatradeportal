from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.administration import campaigns
from app.modules.administration.campaign_models import CampaignJob
from app.modules.buyers.public import User


class Result:
    def __init__(self, *, value=None, rows=None):
        self.value = value
        self.rows = list(rows or [])

    def scalar_one(self):
        return self.value

    def scalar_one_or_none(self):
        return self.value

    def scalars(self):
        return self

    def all(self):
        return self.rows


class Session:
    def __init__(self, results=(), *, objects=None):
        self.results = list(results)
        self.objects = objects or {}
        self.statements = []
        self.added = []
        self.commits = 0

    async def execute(self, statement, *_args, **_kwargs):
        self.statements.append(statement)
        return self.results.pop(0) if self.results else Result()

    async def commit(self):
        self.commits += 1

    async def flush(self):
        pass

    async def get(self, model, object_id):
        return self.objects.get((model, object_id))

    def add(self, instance):
        self.added.append(instance)


class SessionContext:
    def __init__(self, session):
        self.session = session

    async def __aenter__(self):
        return self.session

    async def __aexit__(self, *_args):
        return False


def session_factory(monkeypatch, *sessions):
    remaining = list(sessions)
    monkeypatch.setattr(campaigns, "async_session", lambda: SessionContext(remaining.pop(0)))


def make_job(**overrides):
    values = {
        "id": "campaign-1",
        "idempotency_key": "request-1",
        "campaign_type": "new_products",
        "banner_url": "https://cdn.example.test/banner.webp",
        "link_url": "https://example.test/catalog",
        "created_by": 1,
        "promotion_revision_id": "revision-1",
        "status": "queued",
        "processed_count": 0,
        "notifications_queued": 0,
        "sms_queued": 0,
        "emails_queued": 0,
        "last_buyer_id": 0,
        "attempts": 0,
        "created_at": datetime(2026, 8, 27, tzinfo=timezone.utc),
    }
    values.update(overrides)
    return CampaignJob(**values)


def make_buyer(user_id, *, email="buyer@example.test", phone="+94770000000", language="en"):
    return User(
        id=user_id,
        business_name=f"Business {user_id}",
        contact_name=f"Buyer {user_id}",
        email=email,
        phone=phone,
        auth_user_id=f"auth-{user_id}",
        role="buyer",
        status="active",
        language_preference=language,
    )


@pytest.mark.asyncio
async def test_campaign_creation_lookup_and_serialization(monkeypatch):
    job = make_job(completed_at=datetime(2026, 8, 27, 1, tzinfo=timezone.utc))
    db = Session([Result(), Result(value=job), Result(), Result(value=10), Result(value=job)])
    monkeypatch.setattr(campaigns, "uuid4", lambda: "generated-id")

    created = await campaigns.create_campaign_job(
        db,
        campaign_type="new_products",
        banner_url=job.banner_url,
        link_url=job.link_url,
        created_by=1,
        idempotency_key="request-1",
        promotion_revision_id=job.promotion_revision_id,
    )
    fetched = await campaigns.get_campaign_job(db, job.id)
    payload = campaigns.serialize_campaign(created)

    assert fetched is job
    assert payload["job_id"] == job.id
    assert payload["campaign_type"] == "new_products"
    assert payload["created_at"].startswith("2026-08-27")
    assert payload["completed_at"].startswith("2026-08-27")
    assert len(db.statements) == 5
    assert job.audience_count == 10
    assert job.audience_snapshot_at is not None


@pytest.mark.asyncio
async def test_claim_campaign_handles_empty_queue_and_leases_a_job(monkeypatch):
    empty = Session([Result(value=None)])
    job = make_job()
    claimed = Session([Result(value=job)])
    session_factory(monkeypatch, empty, claimed)
    monkeypatch.setattr(campaigns, "uuid4", lambda: "lease-token")

    assert await campaigns._claim_campaign_job() is None
    lease = await campaigns._claim_campaign_job()

    assert lease == campaigns.CampaignLease(job.id, "lease-token")
    assert job.status == "processing"
    assert job.lock_token == "lease-token"
    assert job.locked_until is not None
    assert claimed.commits == 1


@pytest.mark.asyncio
async def test_process_campaign_completes_when_no_buyers_and_detects_lost_claim(monkeypatch):
    lost = Session([Result(value=None)])
    job = make_job(status="processing", lock_token="token")
    complete = Session([Result(value=job), Result(rows=[])])
    session_factory(monkeypatch, lost, complete)
    monkeypatch.setattr(
        "app.modules.administration.promotion_service.approved_promotion_revision",
        AsyncMock(
            return_value=SimpleNamespace(
                asset_url_snapshot=job.banner_url,
                destination_url=job.link_url,
                campaign_type=job.campaign_type,
            )
        ),
    )
    lease = campaigns.CampaignLease(job.id, "token")

    assert await campaigns._process_campaign_batch(lease) == "claim_lost"
    assert await campaigns._process_campaign_batch(lease) == "completed"
    assert job.status == "completed"
    assert job.completed_at is not None
    assert job.lock_token is None
    assert complete.commits == 1


@pytest.mark.asyncio
async def test_process_campaign_batches_recipients_and_skips_existing_rows(monkeypatch):
    job = make_job(status="processing", lock_token="token", campaign_type="unknown")
    buyer_one = make_buyer(4, language="ta")
    buyer_two = make_buyer(5, email=None, phone=None, language="xx")
    session = Session(
        [
            Result(value=job),
            Result(rows=[buyer_one, buyer_two]),
            Result(rows=[buyer_two.id]),
            Result(),
            Result(),
            Result(),
            Result(),
        ]
    )
    session_factory(monkeypatch, session)
    monkeypatch.setattr(
        "app.modules.administration.promotion_service.approved_promotion_revision",
        AsyncMock(
            return_value=SimpleNamespace(
                asset_url_snapshot=job.banner_url,
                destination_url=job.link_url,
                campaign_type=job.campaign_type,
            )
        ),
    )

    outcome = await campaigns._process_campaign_batch(campaigns.CampaignLease(job.id, "token"))

    assert outcome == "processing"
    assert job.last_buyer_id == buyer_two.id
    assert job.processed_count == 1
    assert job.notifications_queued == 1
    assert job.sms_queued == 1
    assert job.emails_queued == 1
    assert job.last_error is None
    assert session.commits == 1


@pytest.mark.asyncio
async def test_campaign_failure_backoff_terminal_failure_and_release(monkeypatch):
    retry_job = make_job(status="processing", lock_token="token")
    retry_session = Session([Result(value=retry_job)])
    terminal_job = make_job(
        id="campaign-2",
        status="processing",
        lock_token="terminal-token",
        attempts=campaigns.settings.campaign_job_max_attempts - 1,
    )
    terminal_session = Session([Result(value=terminal_job)])
    missing_session = Session([Result(value=None)])
    release_job = make_job(id="campaign-3", status="processing", lock_token="release-token")
    release_session = Session([Result(value=release_job)])
    session_factory(monkeypatch, retry_session, terminal_session, missing_session, release_session)

    await campaigns._record_campaign_failure(
        campaigns.CampaignLease(retry_job.id, "token"), RuntimeError("provider failed")
    )
    await campaigns._record_campaign_failure(
        campaigns.CampaignLease(terminal_job.id, "terminal-token"), RuntimeError("terminal")
    )
    await campaigns._record_campaign_failure(
        campaigns.CampaignLease("missing", "missing-token"), RuntimeError("ignored")
    )
    await campaigns._release_campaign_claim(
        campaigns.CampaignLease(release_job.id, "release-token")
    )

    assert retry_job.status == "queued"
    assert retry_job.next_attempt_at is not None
    assert retry_job.last_error == "provider failed"
    assert terminal_job.status == "failed"
    assert release_job.status == "queued"
    assert release_job.lock_token is None
    assert release_job.locked_until is None
    assert release_session.commits == 1


@pytest.mark.asyncio
async def test_campaign_worker_waits_when_queue_is_empty(monkeypatch):
    monkeypatch.setattr(
        campaigns,
        "_claim_campaign_job",
        pytest.importorskip("unittest.mock").AsyncMock(return_value=None),
    )

    async def stop_after_sleep(_seconds):
        raise asyncio.CancelledError

    import asyncio

    monkeypatch.setattr(campaigns.asyncio, "sleep", stop_after_sleep)
    with pytest.raises(asyncio.CancelledError):
        await campaigns.campaign_fanout_worker_loop()

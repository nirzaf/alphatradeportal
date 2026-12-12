"""Live database proof for revision approvals and scheduled public banners."""

import asyncio
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from app.platform.database.database import engine
from sqlalchemy import text

pytestmark = pytest.mark.integration

PROMOTIONS = "/api/v1/admin/promotions"


async def make_revision(
    api_client, headers, product_id, *, caption="Integration promotion", audience=None
):
    body = {
        "operationId": str(uuid4()),
        "productId": product_id,
        "captionEn": caption,
        "captionTa": "ஒருங்கிணைப்பு விளம்பரம்",
        "captionSi": "ඒකාබද්ධ ප්‍රවර්ධනය",
        "campaignType": "promotional_offers",
        "audience": audience or {},
        "reason": "Create an integration promotion revision",
    }
    response = await api_client.post(PROMOTIONS, headers=headers, json=body)
    assert response.status_code == 200, response.text
    return body, response.json()


@pytest.mark.asyncio
async def test_promotion_audience_round_trips_with_api_aliases(api_client):
    creator = {"Authorization": "Bearer admin-token"}
    products = await api_client.get(f"{PROMOTIONS}/products", headers=creator)
    assert products.status_code == 200, products.text

    _, created = await make_revision(
        api_client,
        creator,
        products.json()[0]["id"],
        audience={"province": "Southern"},
    )
    assert created["audience"] == {"province": "Southern"}

    listed = await api_client.get(PROMOTIONS, headers=creator)
    assert listed.status_code == 200, listed.text
    revision = next(
        row for row in listed.json()["revisions"] if row["revisionId"] == created["revisionId"]
    )
    assert revision["audience"] == {"province": "Southern"}


@pytest.mark.asyncio
async def test_promotion_review_schedule_and_publication_are_revision_bound(
    api_client, monkeypatch
):
    from app.platform.auth import jwt_verifier

    original_verifier = jwt_verifier.verify_access_token
    reviewer_subject = "promotion-reviewer"
    reviewer_session = "promotion-reviewer-session"

    async def verifier(token: str):
        if token == "promotion-reviewer-token":
            return {
                "sub": reviewer_subject,
                "email": "promotion-reviewer@example.test",
                "mfa": True,
                "session_id": reviewer_session,
            }
        return await original_verifier(token)

    monkeypatch.setattr(jwt_verifier, "verify_access_token", verifier)
    async with engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO auth_users(id,name,email,email_verified) VALUES (:id,'Promotion Reviewer',:email,true)"
            ),
            {"id": reviewer_subject, "email": "promotion-reviewer@example.test"},
        )
        reviewer_id = await db.scalar(
            text(
                "INSERT INTO portal_users(business_name,contact_name,email,auth_user_id,role,status,language_preference) "
                "VALUES ('Promotion Reviewer','Reviewer','promotion-reviewer@example.test',:subject,'admin','active','en') RETURNING id"
            ),
            {"subject": reviewer_subject},
        )
        await db.execute(
            text(
                'INSERT INTO auth_sessions(id,user_id,token,expires_at,updated_at,"mfaVerifiedAt") '
                "VALUES (:session,:subject,'synthetic-promotion-reviewer',NOW()+INTERVAL '1 day',NOW(),NOW())"
            ),
            {"session": reviewer_session, "subject": reviewer_subject},
        )

    creator = {"Authorization": "Bearer admin-token"}
    reviewer = {"Authorization": "Bearer promotion-reviewer-token"}
    products = await api_client.get(f"{PROMOTIONS}/products", headers=creator)
    assert products.status_code == 200, products.text
    product_id = products.json()[0]["id"]

    create_body, created = await make_revision(api_client, creator, product_id)
    replay = await api_client.post(PROMOTIONS, headers=creator, json=create_body)
    assert replay.status_code == 200
    assert replay.json()["revisionId"] == created["revisionId"]
    changed_replay = await api_client.post(
        PROMOTIONS, headers=creator, json=create_body | {"captionEn": "Changed replay"}
    )
    assert changed_replay.status_code == 409

    revision_id = created["revisionId"]
    submit_body = {
        "operationId": str(uuid4()),
        "revisionId": revision_id,
    }
    submitted = await api_client.post(
        f"{PROMOTIONS}/revisions/submit", headers=creator, json=submit_body
    )
    assert submitted.status_code == 200 and submitted.json()["status"] == "submitted"
    assert submitted.json()["latestReason"] == ""
    blank_replay = await api_client.post(
        f"{PROMOTIONS}/revisions/submit", headers=creator, json=submit_body | {"reason": "   "}
    )
    assert blank_replay.status_code == 200
    assert (
        await api_client.post(f"{PROMOTIONS}/revisions/submit", headers=creator, json=submit_body)
    ).json()["revisionId"] == revision_id

    self_review = await api_client.post(
        f"{PROMOTIONS}/revisions/review",
        headers=creator,
        json={
            "operationId": str(uuid4()),
            "revisionId": revision_id,
            "action": "approve",
            "reason": "Attempt to review my own promotion revision",
        },
    )
    assert self_review.status_code == 403
    approve_body = {
        "operationId": str(uuid4()),
        "revisionId": revision_id,
        "action": "approve",
        "reason": "Independent review confirms this public promotion",
    }
    approved = await api_client.post(
        f"{PROMOTIONS}/revisions/review", headers=reviewer, json=approve_body
    )
    assert approved.status_code == 200 and approved.json()["status"] == "approved"
    replayed_approval = await api_client.post(
        f"{PROMOTIONS}/revisions/review", headers=reviewer, json=approve_body
    )
    assert replayed_approval.status_code == 200

    preview = await api_client.post(
        "/api/v1/admin/business-content/broadcast/preview",
        headers=creator,
        json={"promotionRevisionId": revision_id},
    )
    assert preview.status_code == 200, preview.text
    campaign_key = "integration-promotion-campaign-001"
    campaign_body = {
        "promotionRevisionId": revision_id,
        "expectedAudienceCount": preview.json()["audience_count"],
    }
    campaign = await api_client.post(
        "/api/v1/admin/business-content/broadcast",
        headers=creator | {"Idempotency-Key": campaign_key},
        json=campaign_body,
    )
    assert campaign.status_code == 202, campaign.text
    campaign_replay = await api_client.post(
        "/api/v1/admin/business-content/broadcast",
        headers=creator | {"Idempotency-Key": campaign_key},
        json=campaign_body,
    )
    assert campaign_replay.status_code == 202
    assert campaign_replay.json()["job_id"] == campaign.json()["job_id"]

    starts_at = datetime.now(timezone.utc) + timedelta(seconds=2)
    ends_at = starts_at + timedelta(minutes=4)
    schedule_body = {
        "operationId": str(uuid4()),
        "revisionId": revision_id,
        "expectedVersion": 0,
        "startsAt": starts_at.isoformat(),
        "endsAt": ends_at.isoformat(),
    }
    scheduled = await api_client.post(
        f"{PROMOTIONS}/schedules", headers=creator, json=schedule_body
    )
    assert scheduled.status_code == 200, scheduled.text
    assert scheduled.json()["active"] is True
    schedule_replay = await api_client.post(
        f"{PROMOTIONS}/schedules", headers=creator, json=schedule_body
    )
    assert schedule_replay.status_code == 200
    assert schedule_replay.json()["id"] == scheduled.json()["id"]
    wait_seconds = max(0.0, (starts_at - datetime.now(timezone.utc)).total_seconds()) + 0.05
    await asyncio.sleep(wait_seconds)
    public_content = await api_client.get("/api/v1/business-content")
    assert public_content.status_code == 200
    assert public_content.json()["content"]["promo_banner_active"] is True
    assert public_content.json()["content"]["promo_banner_url"] == created["assetUrl"]

    _, second = await make_revision(api_client, creator, product_id, caption="Overlap check")
    second_submit = await api_client.post(
        f"{PROMOTIONS}/revisions/submit",
        headers=creator,
        json={
            "operationId": str(uuid4()),
            "revisionId": second["revisionId"],
            "reason": "Submit the second promotion for review",
        },
    )
    assert second_submit.status_code == 200
    second_approved = await api_client.post(
        f"{PROMOTIONS}/revisions/review",
        headers=reviewer,
        json={
            "operationId": str(uuid4()),
            "revisionId": second["revisionId"],
            "action": "approve",
            "reason": "Independently approve the second promotion",
        },
    )
    assert second_approved.status_code == 200
    overlap = await api_client.post(
        f"{PROMOTIONS}/schedules",
        headers=creator,
        json={
            **schedule_body,
            "operationId": str(uuid4()),
            "revisionId": second["revisionId"],
            "expectedVersion": 1,
            "startsAt": (starts_at + timedelta(minutes=1)).isoformat(),
            "endsAt": (ends_at - timedelta(minutes=1)).isoformat(),
        },
    )
    assert overlap.status_code == 409
    assert overlap.json()["detail"] == "PROMOTION_SCHEDULE_OVERLAP"

    cancel_body = {
        "operationId": str(uuid4()),
        "expectedVersion": 1,
    }
    canceled = await api_client.post(
        f"{PROMOTIONS}/schedules/{scheduled.json()['id']}/cancel",
        headers=creator,
        json=cancel_body,
    )
    assert canceled.status_code == 200 and canceled.json()["active"] is False
    cancel_replay = await api_client.post(
        f"{PROMOTIONS}/schedules/{scheduled.json()['id']}/cancel",
        headers=creator,
        json=cancel_body,
    )
    assert cancel_replay.status_code == 200 and cancel_replay.json()["active"] is False

    async with engine.begin() as db:
        row = await db.execute(
            text("SELECT count(*), min(actor_id) FROM promotion_decisions WHERE revision_id=:id"),
            {"id": revision_id},
        )
        count, first_actor = row.one()
        assert count == 2
        assert first_actor != reviewer_id
        notes = await db.scalars(
            text("SELECT reason FROM promotion_schedule_events WHERE schedule_id=:id"),
            {"id": scheduled.json()["id"]},
        )
        assert list(notes) == ["", ""]

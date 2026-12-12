"""Campaign review tokens cannot authorize changed audience, content or authority."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from app.modules.whatsapp.campaign_review import (
    CampaignReview,
    ReviewedRecipient,
    create_review,
    review_membership,
    verify_review,
)
from app.platform.settings.config import Settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret
from fastapi import HTTPException


@pytest.fixture
def review_context():
    return {
        "actor_id": 1,
        "session_id": "synthetic-session",
        "operation_id": uuid4(),
        "revision_id": uuid4(),
        "content_hash": "approved-content",
        "criteria": {"region": "synthetic"},
        "templates": {"en": {"version": 1}},
        "members": [
            ReviewedRecipient(
                buyer_id=buyer,
                link_id=uuid4(),
                link_version=1,
                consent_version=1,
                locale=locale,
            )
            for buyer, locale in enumerate(("en", "ta", "si"), start=1)
        ],
    }


@pytest.fixture
def config():
    return Settings(_env_file=None, runtime_settings_encryption_key="synthetic-campaign-review")


def test_review_is_independent_of_recipient_sort_order(config, review_context):
    token = create_review(config, **review_context)
    replay = {**review_context, "members": list(reversed(review_context["members"]))}
    result = verify_review(config, token, **replay)
    assert result.member_count == 3
    assert result.operation_id == replay["operation_id"]
    assert result.session_digest != replay["session_id"]


def test_review_expiration_matches_the_displayed_deadline(config, review_context):
    from app.modules.whatsapp.campaign_review import review_expires_at

    now = datetime.now(UTC)
    token = create_review(config, **review_context, now=now)
    review = verify_review(config, token, **review_context)
    assert review.expires_at == review_expires_at(now) == now + timedelta(minutes=5)


@pytest.mark.parametrize(
    ("field", "replacement"),
    [
        ("actor_id", 2),
        ("session_id", "other-session"),
        ("operation_id", uuid4()),
        ("revision_id", uuid4()),
        ("content_hash", "new-content"),
        ("criteria", {"region": "other"}),
        ("templates", {"en": {"version": 2}}),
        ("members", []),
    ],
)
def test_review_rejects_changed_inputs(config, review_context, field, replacement):
    token = create_review(config, **review_context)
    with pytest.raises(HTTPException) as rejected:
        verify_review(config, token, **{**review_context, field: replacement})
    assert rejected.value.detail == "WA_CAMPAIGN_PREVIEW_STALE"


@pytest.mark.parametrize(
    "change",
    [
        {"buyer_id": 8},
        {"link_id": uuid4()},
        {"link_version": 2},
        {"consent_version": 2},
        {"locale": "si"},
    ],
)
def test_review_rejects_same_count_with_different_membership(config, review_context, change):
    token = create_review(config, **review_context)
    first, *rest = review_context["members"]
    members = [first.model_copy(update=change), *rest]
    with pytest.raises(HTTPException) as rejected:
        verify_review(config, token, **{**review_context, "members": members})
    assert rejected.value.detail == "WA_CAMPAIGN_PREVIEW_STALE"


@pytest.mark.parametrize("malformed", ["bad", "x" * 4097, "expired", "naive"])
def test_review_rejects_invalid_tokens(config, review_context, malformed):
    if malformed in {"expired", "naive"}:
        review = CampaignReview.model_validate_json(
            decrypt_secret(create_review(config, **review_context)) or ""
        )
        expiry = (
            datetime.now(UTC) - timedelta(seconds=1)
            if malformed == "expired"
            else datetime.now(UTC).replace(tzinfo=None)
        )
        malformed = encrypt_secret(
            review.model_copy(update={"expires_at": expiry}).model_dump_json()
        )
    with pytest.raises(HTTPException) as rejected:
        verify_review(config, malformed, **review_context)
    assert rejected.value.detail == "WA_CAMPAIGN_PREVIEW_STALE"


@pytest.mark.parametrize(
    ("count", "error"),
    [
        (0, "WA_CAMPAIGN_AUDIENCE_EMPTY"),
        (2, "WA_CAMPAIGN_AUDIENCE_CHANGED"),
        (501, "WA_CAMPAIGN_AUDIENCE_TOO_LARGE"),
    ],
)
def test_audience_rejects_empty_duplicate_and_oversize(config, review_context, count, error):
    with pytest.raises(HTTPException) as rejected:
        review_membership(config, review_context["members"][:1] * count)
    assert rejected.value.detail == error


@pytest.mark.asyncio
async def test_commit_persists_only_verified_members(config, review_context):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, Mock

    from app.modules.whatsapp.campaigns import CampaignCommit, persist_campaign
    from app.modules.whatsapp.templates import TemplateSelection

    test_config = Mock(wraps=config)
    test_config.whatsapp_marketing_enabled = True
    test_config.whatsapp_configuration_issue = None
    selections = {
        locale: TemplateSelection(
            name=f"promotion_{locale}",
            language=locale,
            category="MARKETING",
            variables=("promotion_link",),
            mapping_version=1,
            body_digest="a" * 64,
        )
        for locale in ("en", "ta", "si")
    }
    context = {
        **review_context,
        "templates": {locale: item.model_dump(mode="json") for locale, item in selections.items()},
    }
    body = CampaignCommit(
        operation_id=context["operation_id"],
        revision_id=context["revision_id"],
        reason="Reviewed campaign dispatch",
        preview=create_review(test_config, **context),
    )
    arguments = {
        key: context[key]
        for key in ("actor_id", "session_id", "content_hash", "criteria", "members")
    }
    db = SimpleNamespace(add=Mock(), add_all=Mock(), flush=AsyncMock())
    with pytest.raises(HTTPException, match="WA_CAMPAIGN_PREVIEW_STALE"):
        await persist_campaign(
            db,
            test_config,
            body=body,
            templates=selections,
            **{**arguments, "members": context["members"][1:]},
        )
    db.add.assert_not_called()
    db.add_all.assert_not_called()
    campaign = await persist_campaign(db, test_config, body=body, templates=selections, **arguments)
    assert campaign.status == "queued"
    assert campaign.id == body.operation_id
    assert campaign.template_locale == "en"
    snapshots = db.add_all.call_args.args[0]
    assert [row.link_id for row in snapshots] == [member.link_id for member in context["members"]]
    assert [row.consent_version for row in snapshots] == [1, 1, 1]
    assert [row.locale for row in snapshots] == ["en", "ta", "si"]
    assert "synthetic-session" not in (decrypt_secret(campaign.review_ciphertext) or "")


@pytest.mark.asyncio
async def test_cancellation_preserves_started_attempts(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.modules.whatsapp import campaigns

    campaign = SimpleNamespace(id=uuid4(), status="processing", review_ciphertext="review")
    queued = SimpleNamespace(status="queued", outbox_id=None)
    pending = SimpleNamespace(status="enqueued", outbox_id=uuid4())
    started = SimpleNamespace(status="enqueued", outbox_id=uuid4())
    pending_job = SimpleNamespace(status="claimed", send_attempt_id=None)
    started_job = SimpleNamespace(status="sending", send_attempt_id=uuid4())
    db = SimpleNamespace(
        get=AsyncMock(side_effect=[campaign, pending_job, started_job]),
        scalars=AsyncMock(return_value=SimpleNamespace(all=lambda: [queued, pending, started])),
    )
    finalize = AsyncMock()
    monkeypatch.setattr(campaigns, "finish_outbox", finalize)
    assert await campaigns.cancel_campaign(db, campaign.id) == (campaign, True)
    assert campaign.status == queued.status == "cancelled"
    assert campaign.cancelled_at is not None
    finalize.assert_awaited_once_with(db, pending_job, "cancelled", "campaign_cancelled")
    assert started_job.status == "sending"

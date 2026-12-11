"""Bind a reviewed campaign to its exact consented audience and template versions."""

import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import Field, ValidationError

from app.platform.settings.config import Settings
from app.platform.settings.secrets import decrypt_secret, encrypt_secret

from .schemas import Payload


class ReviewedRecipient(Payload):
    buyer_id: Annotated[int, Field(gt=0)]
    link_id: UUID
    link_version: Annotated[int, Field(gt=0)]
    consent_version: Annotated[int, Field(gt=0)]
    locale: Literal["en", "ta", "si"]


class CampaignReview(Payload):
    actor_id: Annotated[int, Field(gt=0)]
    session_digest: str
    operation_id: UUID
    revision_id: UUID
    content_hash: str
    criteria_digest: str
    template_digest: str
    member_digest: str
    member_count: Annotated[int, Field(ge=1, le=500)]
    expires_at: datetime


def _digest(config: Settings, domain: str, value: object) -> str:
    return hmac.new(
        config.runtime_settings_encryption_key.encode(),
        f"whatsapp-campaign/{domain}/v1\0".encode()
        + json.dumps(value, sort_keys=True, separators=(",", ":")).encode(),
        hashlib.sha256,
    ).hexdigest()


def review_membership(config: Settings, members: list[ReviewedRecipient]) -> tuple[str, int]:
    if not members:
        raise HTTPException(409, detail="WA_CAMPAIGN_AUDIENCE_EMPTY")
    if len(members) > 500:
        raise HTTPException(409, detail="WA_CAMPAIGN_AUDIENCE_TOO_LARGE")
    ordered = sorted(members, key=lambda member: member.buyer_id)
    if len({member.buyer_id for member in ordered}) != len(ordered):
        raise HTTPException(409, detail="WA_CAMPAIGN_AUDIENCE_CHANGED")
    return _digest(config, "members", [member.model_dump(mode="json") for member in ordered]), len(
        ordered
    )


def review_expires_at(now: datetime) -> datetime:
    return now + timedelta(minutes=5)


def create_review(
    config: Settings,
    *,
    actor_id: int,
    session_id: str,
    operation_id: UUID,
    revision_id: UUID,
    content_hash: str,
    criteria: dict,
    templates: dict,
    members: list[ReviewedRecipient],
    now: datetime | None = None,
) -> str:
    digest, count = review_membership(config, members)
    review = CampaignReview(
        actor_id=actor_id,
        session_digest=_digest(config, "session", session_id),
        operation_id=operation_id,
        revision_id=revision_id,
        content_hash=content_hash,
        criteria_digest=_digest(config, "criteria", criteria),
        template_digest=_digest(config, "templates", templates),
        member_digest=digest,
        member_count=count,
        expires_at=review_expires_at(now or datetime.now(UTC)),
    )
    return encrypt_secret(review.model_dump_json())


def verify_review(
    config: Settings,
    token: str,
    *,
    actor_id: int,
    session_id: str,
    operation_id: UUID,
    revision_id: UUID,
    content_hash: str,
    criteria: dict,
    templates: dict,
    members: list[ReviewedRecipient],
) -> CampaignReview:
    stale = HTTPException(409, detail="WA_CAMPAIGN_PREVIEW_STALE")
    if len(token) > 4096:
        raise stale
    try:
        review = CampaignReview.model_validate_json(decrypt_secret(token) or "")
    except ValidationError:
        raise stale from None
    if (
        review.expires_at.utcoffset() is None
        or review.expires_at <= datetime.now(UTC)
        or review.actor_id != actor_id
        or not hmac.compare_digest(review.session_digest, _digest(config, "session", session_id))
        or review.operation_id != operation_id
        or review.revision_id != revision_id
        or review.content_hash != content_hash
        or not hmac.compare_digest(review.criteria_digest, _digest(config, "criteria", criteria))
        or not hmac.compare_digest(review.template_digest, _digest(config, "templates", templates))
    ):
        raise stale
    try:
        digest, count = review_membership(config, members)
    except HTTPException:
        raise stale from None
    if review.member_count != count or not hmac.compare_digest(review.member_digest, digest):
        raise stale
    return review

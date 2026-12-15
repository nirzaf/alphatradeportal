from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictBool

MAX_OBSERVATION_AGE_MS = 30 * 24 * 60 * 60 * 1000


ReferralStage = Literal[
    "facebook_product_visit",
    "registration_started",
    "otp_completed",
    "registration_completed",
    "product_reopened",
    "referral_cart_added",
    "referral_checkout_started",
    "delivery_completed",
    "referral_order_submitted",
]


class ReferralProgress(BaseModel):
    model_config = ConfigDict(extra="forbid")
    journey_id: UUID
    product_id: int = Field(strict=True, gt=0, le=2147483647)
    stages: list[ReferralStage] = Field(min_length=1, max_length=9)


class PromotionConsentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    consented: StrictBool
    intent_token: str = Field(min_length=1, max_length=2048)


class PromotionConsent(BaseModel):
    consented: bool
    consent_epoch: UUID | None
    withdrawal_version: UUID | None


class PromotionConsentRead(PromotionConsent):
    state_proof: str = Field(description="Short-lived, session-bound proof of this consent state.")
    state_proof_expires_in: int = Field(
        ge=1, le=900, description="Remaining proof lifetime in seconds at response generation."
    )


class PromotionConsentIntentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    consented: StrictBool
    expected_epoch: UUID | None
    expected_withdrawal_version: UUID | None
    state_proof: str = Field(
        min_length=1,
        max_length=2048,
        description="The proof from the same consent GET as the expected state values.",
    )


class PromotionObservationIntentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision_id: UUID
    age_ms: int = Field(
        strict=True,
        ge=0,
        lt=MAX_OBSERVATION_AGE_MS,
        description=(
            "Approximate, untrusted client-reported milliseconds since the link encounter. "
            "Send only after explicit consent and reuse this exact age on observation retries."
        ),
    )


class PromotionIntentResult(BaseModel):
    intent_token: str
    expires_in: int


class PromotionObservationIntentResult(PromotionIntentResult):
    observation_id: UUID


class PromotionObservation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision_id: UUID
    observation_id: UUID
    intent_token: str = Field(min_length=1, max_length=2048)
    age_ms: int = Field(
        strict=True,
        ge=0,
        lt=MAX_OBSERVATION_AGE_MS,
        description=(
            "Approximate, untrusted client-reported milliseconds since the link encounter; "
            "must match the age supplied when preparing the intent. Send only after explicit consent."
        ),
    )


class PromotionObservationResult(BaseModel):
    accepted: bool


class PromotionAggregate(BaseModel):
    revision_id: UUID
    observations: int
    registrations: int
    orders: int

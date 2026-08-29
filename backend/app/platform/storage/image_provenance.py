"""Safe provenance records for image-provider executions.

The selected model is persisted on the durable queue row before work starts.
Provider adapters then return bounded evidence from the request/response
boundary.  Keeping these small value objects separate from ORM models makes it
possible to verify the model without exposing prompts, credentials, or
provider payloads.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from app.platform.queueing import valid_execution_spec
from app.platform.storage.image_provider_registry import image_provider_for_model

_SAFE_MODEL_PATTERN = re.compile(r"^[A-Za-z0-9._:/-]{1,120}$")

MODEL_VERIFICATION_PENDING = "pending"
MODEL_VERIFICATION_VERIFIED = "verified"
MODEL_VERIFICATION_UNVERIFIED = "unverified"
MODEL_VERIFICATION_MISMATCH = "mismatch"


class ModelProvenanceError(RuntimeError):
    """Raised when provider evidence contradicts the queued model."""

    code = "IMAGE_MODEL_PROVENANCE_MISMATCH"


@dataclass(frozen=True)
class ImageProviderResult:
    """Provider output plus optional model metadata returned by the provider."""

    image: bytes
    provider_model: str | None = None


@dataclass(frozen=True)
class ImageGenerationEvidence:
    """Evidence captured at the provider call boundary."""

    provider: str
    executed_model: str
    provider_model: str | None = None

    @property
    def verification_methods(self) -> tuple[str, ...]:
        methods = ["queue_model", "provider_request"]
        if self.provider_model:
            methods.append("provider_response")
        return tuple(methods)


def safe_provider_model(value: Any) -> str | None:
    """Return only a bounded provider model identifier from response metadata."""

    if not isinstance(value, str):
        return None
    normalized = value.strip()
    return normalized if _SAFE_MODEL_PATTERN.fullmatch(normalized) else None


def provider_id_for_model(model: str) -> str | None:
    try:
        return image_provider_for_model(model).id
    except (TypeError, ValueError):
        return None


def provider_model_matches(requested_model: str, provider_model: str | None) -> bool:
    """Accept exact model echoes and documented versioned model identifiers."""

    if not provider_model:
        return True
    return provider_model in {
        requested_model,
        f"models/{requested_model}",
    } or provider_model.startswith(f"{requested_model}-")


def execution_spec_matches_provider(
    spec: object,
    *,
    persisted_model: str | None = None,
    persisted_provider: str | None = None,
) -> bool:
    """Verify that a queued execution contract names its real provider.

    The execution hash protects the serialized contract from accidental or
    partial edits, but it does not by itself prove that the provider field is
    compatible with the model.  Check both the contract and the durable queue
    columns before a worker performs paid provider I/O.
    """

    if not valid_execution_spec(spec):
        return False
    assert isinstance(spec, Mapping)
    requested_model = str(spec["model"]).strip()
    expected_provider = provider_id_for_model(requested_model)
    if expected_provider is None or spec.get("provider") != expected_provider:
        return False
    if persisted_model is not None and persisted_model.strip() != requested_model:
        return False
    if persisted_provider is not None and persisted_provider != expected_provider:
        return False
    return True


def apply_model_provenance(
    job: Any,
    *,
    requested_model: str,
    evidence: ImageGenerationEvidence | None,
    verified_at: datetime,
) -> bool:
    """Persist evidence and return whether the execution is fully verified.

    A missing evidence object is deliberately represented as ``unverified``;
    it is never promoted to a false positive.  A contradictory provider model
    raises before the generated output can be attached to a catalog/media
    record.
    """

    if not requested_model:
        job.model_verification_status = MODEL_VERIFICATION_UNVERIFIED
        job.model_verified_at = None
        return False

    job.model = requested_model
    if evidence is None:
        job.provider = provider_id_for_model(requested_model)
        job.executed_model = None
        job.provider_model = None
        job.model_verification_status = MODEL_VERIFICATION_UNVERIFIED
        job.model_verified_at = None
        return False

    expected_provider = provider_id_for_model(requested_model)
    observed_provider_model = safe_provider_model(evidence.provider_model)
    provider_model_is_safe = not evidence.provider_model or observed_provider_model is not None
    provider_matches = expected_provider is not None and evidence.provider == expected_provider
    if (
        expected_provider is None
        or not provider_matches
        or evidence.executed_model != requested_model
        or not provider_model_is_safe
        or not provider_model_matches(requested_model, observed_provider_model)
    ):
        job.provider = evidence.provider or provider_id_for_model(requested_model)
        job.executed_model = evidence.executed_model
        job.provider_model = observed_provider_model
        job.model_verification_status = MODEL_VERIFICATION_MISMATCH
        job.model_verified_at = None
        raise ModelProvenanceError(ModelProvenanceError.code)

    job.provider = evidence.provider or provider_id_for_model(requested_model)
    job.executed_model = evidence.executed_model
    job.provider_model = observed_provider_model
    job.model_verification_status = MODEL_VERIFICATION_VERIFIED
    job.model_verified_at = verified_at
    return True


def verification_methods_for_job(job: Any) -> list[str]:
    """Return safe, explainable evidence labels for operator-facing views."""

    if getattr(job, "model_verification_status", None) != MODEL_VERIFICATION_VERIFIED:
        return []
    methods = ["queue_model", "provider_request"]
    if getattr(job, "provider_model", None):
        methods.append("provider_response")
    return methods


__all__ = [
    "ImageGenerationEvidence",
    "ImageProviderResult",
    "MODEL_VERIFICATION_MISMATCH",
    "MODEL_VERIFICATION_PENDING",
    "MODEL_VERIFICATION_UNVERIFIED",
    "MODEL_VERIFICATION_VERIFIED",
    "ModelProvenanceError",
    "apply_model_provenance",
    "execution_spec_matches_provider",
    "provider_id_for_model",
    "provider_model_matches",
    "safe_provider_model",
    "verification_methods_for_job",
]

"""Small, dependency-free primitives shared by durable background queues.

The helpers in this module deliberately know nothing about a provider or an
ORM model. Queue owners remain responsible for state transitions; this module
only standardizes claim tokens, immutable execution specifications, and safe
worker identities.
"""

from __future__ import annotations

import hashlib
import json
import os
import random
import secrets
import socket
from collections.abc import Mapping
from datetime import datetime
from typing import Any


def new_claim_token() -> str:
    """Return an unguessable token suitable for conditional queue writes."""
    return secrets.token_urlsafe(32)


def worker_identity(queue_name: str) -> str:
    """Return a bounded diagnostic identity without exposing process details broadly."""
    configured = os.environ.get("WORKER_ID", "").strip()
    host = socket.gethostname().strip()[:48] or "worker"
    suffix = configured[:48] if configured else host
    return f"{queue_name}:{suffix}"[:120]


def canonical_json(value: Mapping[str, Any]) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def execution_spec_hash(spec: Mapping[str, Any]) -> str:
    """Hash only the persisted execution contract, never provider credentials."""
    return hashlib.sha256(canonical_json(spec).encode("utf-8")).hexdigest()


def build_image_execution_spec(
    *,
    model: str,
    provider: str | None,
    prompt: str,
    prompt_version: str,
    source_url: str,
    source_sha256: str | None,
    input_max_dimension: int,
    output_size: int,
    quality: int,
    batch_enabled: bool,
    generation: int,
) -> dict[str, Any]:
    """Build the immutable image-job contract persisted at enqueue time."""
    return {
        "schemaVersion": 2,
        "model": model,
        "provider": provider,
        "prompt": prompt,
        "promptVersion": prompt_version,
        "sourceUrl": source_url,
        # URL identity is deliberately separate from the bytes checksum. A
        # URL can remain stable while its content changes, so it is useful for
        # idempotency/fencing but must never be presented as a content hash.
        "sourceUrlSha256": hashlib.sha256(source_url.encode("utf-8")).hexdigest(),
        "sourceSha256": source_sha256,
        "inputMaxDimension": int(input_max_dimension),
        "outputSize": int(output_size),
        "quality": int(quality),
        "batchEnabled": bool(batch_enabled),
        "generation": int(generation),
    }


def valid_execution_spec(spec: object) -> bool:
    """Reject malformed or credential-bearing specs before a worker uses them."""
    if not isinstance(spec, dict) or spec.get("schemaVersion") != 2:
        return False
    required = {
        "schemaVersion",
        "model",
        "provider",
        "prompt",
        "promptVersion",
        "sourceUrl",
        "sourceUrlSha256",
        "sourceSha256",
        "inputMaxDimension",
        "outputSize",
        "quality",
        "batchEnabled",
        "generation",
    }
    if set(spec) != required:
        return False
    if not isinstance(spec["model"], str) or not 1 <= len(spec["model"]) <= 120:
        return False
    if spec["provider"] is not None and (
        not isinstance(spec["provider"], str) or not 1 <= len(spec["provider"]) <= 80
    ):
        return False
    if not isinstance(spec["prompt"], str) or not 1 <= len(spec["prompt"]) <= 4000:
        return False
    if not isinstance(spec["promptVersion"], str) or not 1 <= len(spec["promptVersion"]) <= 80:
        return False
    if not isinstance(spec["sourceUrl"], str) or not 1 <= len(spec["sourceUrl"]) <= 2048:
        return False
    if (
        not isinstance(spec["sourceUrlSha256"], str)
        or len(spec["sourceUrlSha256"]) != 64
        or any(character not in "0123456789abcdefABCDEF" for character in spec["sourceUrlSha256"])
        or spec["sourceUrlSha256"] != hashlib.sha256(spec["sourceUrl"].encode("utf-8")).hexdigest()
    ):
        return False
    source_sha256 = spec["sourceSha256"]
    if source_sha256 is not None and (
        not isinstance(source_sha256, str)
        or len(source_sha256) != 64
        or any(character not in "0123456789abcdefABCDEF" for character in source_sha256)
    ):
        return False
    if not isinstance(spec["inputMaxDimension"], int) or not 1 <= spec["inputMaxDimension"] <= 4096:
        return False
    if not isinstance(spec["outputSize"], int) or not 1 <= spec["outputSize"] <= 4096:
        return False
    if not isinstance(spec["quality"], int) or not 1 <= spec["quality"] <= 100:
        return False
    return (
        isinstance(spec["batchEnabled"], bool)
        and isinstance(spec["generation"], int)
        and spec["generation"] >= 1
    )


def source_content_hash_matches(spec: Mapping[str, Any], source_sha256: str) -> bool:
    """Verify a fetched byte hash against the optional enqueue-time snapshot."""
    if (
        not isinstance(source_sha256, str)
        or len(source_sha256) != 64
        or any(character not in "0123456789abcdefABCDEF" for character in source_sha256)
    ):
        return False
    expected = spec.get("sourceSha256")
    if expected is None:
        return True
    return expected.lower() == source_sha256.lower()


def record_job_failure(job: Any, when: datetime, *, terminal: bool) -> None:
    """Persist bounded failure history on any durable queue job.

    Queue implementations intentionally own their state transitions, while
    this helper keeps the audit timestamps consistent across product and
    media jobs. ``dead_lettered_at`` is set only when the attempt is no longer
    eligible for automatic retry (including an uncertain provider dispatch).
    """
    if getattr(job, "first_failed_at", None) is None:
        job.first_failed_at = when
    job.last_failed_at = when
    if terminal:
        job.terminal_at = when
        job.dead_lettered_at = when


def record_job_terminal(job: Any, when: datetime, *, dead_lettered: bool = False) -> None:
    """Record terminal completion/supersession without changing queue status."""
    job.terminal_at = when
    if dead_lettered:
        job.dead_lettered_at = when


def bind_source_content_hash(
    spec: Mapping[str, Any],
    source_sha256: str,
) -> dict[str, Any] | None:
    """Return a validated execution spec bound to the fetched source bytes.

    Queue rows may be created before the worker has read the source, so the
    initial ``sourceSha256`` is allowed to be null. Once bytes are fetched,
    the worker replaces that null with the actual digest and persists the
    resulting spec hash. This makes the source identity part of the same
    immutable execution contract that is used for finalization.
    """
    if not isinstance(spec, Mapping) or not source_content_hash_matches(spec, source_sha256):
        return None
    bound = dict(spec)
    bound["sourceSha256"] = source_sha256.lower()
    return bound


def retry_delay_seconds(
    attempt: int,
    *,
    base_seconds: float = 15.0,
    max_seconds: float = 300.0,
    jitter_ratio: float = 0.25,
) -> float:
    """Return bounded exponential backoff with worker-local jitter.

    Jitter prevents multiple workers that observed the same provider outage
    from retrying in lockstep. The returned value is always finite and never
    exceeds the configured cap, even when a persisted attempt count is bad.
    """
    safe_attempt = max(1, min(int(attempt or 1), 31))
    base = max(0.0, float(base_seconds))
    maximum = max(base, float(max_seconds))
    ratio = max(0.0, min(float(jitter_ratio), 1.0))
    delay = min(maximum, base * (2 ** (safe_attempt - 1)))
    if ratio == 0 or delay == 0:
        return delay
    lower = max(0.0, delay * (1.0 - ratio))
    upper = min(maximum, delay * (1.0 + ratio))
    return random.SystemRandom().uniform(lower, upper)


# These responses prove the request was rejected before an asynchronous
# provider job could be accepted. Network failures and 5xx responses are not
# in this set because the provider may have accepted the request.
DISPATCH_CONFIRMED_NOT_SENT_CODES = frozenset(
    {
        "GEMINI_AUTH_FAILED",
        "GEMINI_NOT_CONFIGURED",
        "GEMINI_RATE_LIMITED",
        "GEMINI_REQUEST_REJECTED",
        "GEMINI_BATCH_SUBMISSION_FAILED",
        "MAI_AUTH_FAILED",
        "MAI_NOT_CONFIGURED",
        "MAI_RATE_LIMITED",
        "MAI_REQUEST_REJECTED",
        "MAI_MODEL_NOT_ALLOWED",
        "OPENAI_AUTH_FAILED",
        "OPENAI_NOT_CONFIGURED",
        "OPENAI_RATE_LIMITED",
        "OPENAI_REQUEST_REJECTED",
        "OPENAI_MODEL_NOT_ALLOWED",
        "IMAGE_MODEL_NOT_ALLOWED",
    }
)


__all__ = [
    "build_image_execution_spec",
    "canonical_json",
    "DISPATCH_CONFIRMED_NOT_SENT_CODES",
    "execution_spec_hash",
    "new_claim_token",
    "retry_delay_seconds",
    "bind_source_content_hash",
    "source_content_hash_matches",
    "record_job_failure",
    "record_job_terminal",
    "valid_execution_spec",
    "worker_identity",
]

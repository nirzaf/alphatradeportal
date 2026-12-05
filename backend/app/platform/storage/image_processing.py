"""Platform image processing and Gemini transformation infrastructure."""

from __future__ import annotations

import asyncio
import base64
import binascii
import inspect
import io
import ipaddress
import math
import re
import socket
import uuid
import warnings
from collections.abc import Mapping
from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Any, AsyncContextManager, Literal, TypedDict, cast
from urllib.parse import unquote, urlparse

import httpx
from botocore.exceptions import BotoCoreError, ClientError
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from starlette.concurrency import run_in_threadpool

from app.platform.concurrency import run_cpu_bound
from app.platform.http.client import get_http_client
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.storage.gemini_image import (
    BatchImagePoll,
    GeminiImageProviderError,
    generate_image_with_evidence,
    poll_batch_image,
    prepare_model_input,
    submit_batch_image,
)
from app.platform.storage.image_provenance import ImageGenerationEvidence
from app.platform.storage.image_provider_registry import image_provider_for_model
from app.platform.storage.mai_image import MaiImageProviderError, edit_image_with_evidence
from app.platform.storage.models import DerivedAssetCleanupJob
from app.platform.storage.object_storage import get_s3_client, read_storage_object
from app.platform.storage.openai_image import (
    OpenAIImageProviderError,
)
from app.platform.storage.openai_image import (
    edit_image_with_evidence as edit_openai_image_with_evidence,
)

try:
    from pillow_heif.as_plugin import register_heif_opener

    register_heif_opener()
except Exception:
    pass

MAX_SOURCE_BYTES = 15 * 1024 * 1024
MAX_MODEL_BYTES = 25 * 1024 * 1024
MAX_DECODED_PIXELS = 36_000_000
MAX_ANIMATED_FRAMES = 16
SOURCE_URL_MAX_LENGTH = 2048
SOURCE_FETCH_TIMEOUT_SECONDS = 15.0
SOURCE_CONNECT_TIMEOUT_SECONDS = 5.0
NON_RETRYABLE_ERROR_CODES = {
    "GEMINI_AUTH_FAILED",
    "GEMINI_REQUEST_REJECTED",
    "MAI_AUTH_FAILED",
    "MAI_REQUEST_REJECTED",
    "OPENAI_AUTH_FAILED",
    "OPENAI_NOT_CONFIGURED",
    "OPENAI_REQUEST_REJECTED",
    "OPENAI_MODEL_NOT_ALLOWED",
    "SOURCE_IMAGE_INVALID",
    "SOURCE_IMAGE_UNSUPPORTED_FORMAT",
    "MODEL_RETURNED_INVALID_IMAGE",
    "IMAGE_MODEL_PROVENANCE_MISMATCH",
    "IMAGE_SOURCE_CHANGED",
    "IMAGE_EXECUTION_SPEC_INVALID",
    "IMAGE_DISPATCH_UNCERTAIN",
}


class ImageEnhancementError(RuntimeError):
    """A safe, user-facing processing failure without provider details."""

    def __init__(self, code: str, diagnostics: dict[str, object] | None = None):
        super().__init__(code)
        self.code = code
        self.diagnostics = diagnostics or {}


MAX_RETAINED_IMAGE_FAILURE_DIAGNOSTICS = 10
_SAFE_DIAGNOSTIC_TOKEN = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
_IMAGE_FAILURE_STAGES = {
    "provider_request",
    "source_validation",
    "output_validation",
    "processing_pipeline",
}


class ImageFailureDiagnosticLogFields(TypedDict, total=False):
    failure_stage: str
    provider: str
    provider_http_status: int
    provider_request_id: str
    provider_error_code: str
    provider_duration_ms: int
    attempt_duration_ms: int


def build_image_failure_diagnostic(
    error: Exception,
    *,
    error_code: str,
    attempt: int,
    attempt_duration_ms: float,
) -> dict[str, object]:
    """Create a bounded, non-content diagnostic safe to retain with a queue job."""
    provider_details = getattr(error, "diagnostics", None)
    if not isinstance(provider_details, dict):
        provider_details = {}

    def safe_token(value: object) -> str | None:
        if not isinstance(value, str):
            return None
        normalized = value.strip()
        return normalized if _SAFE_DIAGNOSTIC_TOKEN.fullmatch(normalized) else None

    stage = provider_details.get("stage")
    if not isinstance(stage, str) or stage not in _IMAGE_FAILURE_STAGES:
        if error_code.startswith(("SOURCE_IMAGE_", "SOURCE_")):
            stage = "source_validation"
        elif error_code.startswith("MODEL_RETURNED_"):
            stage = "output_validation"
        else:
            stage = "processing_pipeline"

    http_status = provider_details.get("provider_http_status")
    if type(http_status) is not int or not 100 <= http_status <= 599:
        http_status = None
    provider_duration = provider_details.get("provider_duration_ms")
    provider_duration_ms: int | None = None
    if isinstance(provider_duration, (int, float)) and not isinstance(provider_duration, bool):
        if math.isfinite(provider_duration) and 0 <= provider_duration <= 600_000:
            provider_duration_ms = round(provider_duration)
    provider_name = safe_token(provider_details.get("provider"))
    if provider_name not in {"azure-mai", "google-gemini", "openai"}:
        provider_name = None

    return {
        "attempt": max(1, int(attempt)),
        "occurredAt": datetime.now(timezone.utc).isoformat(),
        "stage": stage,
        "errorCode": safe_token(error_code) or "IMAGE_ENHANCEMENT_FAILED",
        "attemptDurationMs": min(600_000, max(0, round(attempt_duration_ms))),
        "provider": provider_name,
        "providerHttpStatus": http_status,
        "providerRequestId": safe_token(provider_details.get("provider_request_id")),
        "providerErrorCode": safe_token(provider_details.get("provider_error_code")),
        "providerDurationMs": provider_duration_ms,
    }


def append_image_failure_diagnostic(
    history: object, diagnostic: dict[str, object]
) -> list[dict[str, object]]:
    """Retain only the latest bounded set of sanitized failed attempts."""
    previous = history if isinstance(history, list) else []
    valid_previous = [item for item in previous if isinstance(item, dict)]
    return [*valid_previous[-(MAX_RETAINED_IMAGE_FAILURE_DIAGNOSTICS - 1) :], diagnostic]


def image_failure_diagnostic_log_fields(
    diagnostic: dict[str, object],
) -> ImageFailureDiagnosticLogFields:
    """Project the retained safe fields into structured worker logs."""
    fields: ImageFailureDiagnosticLogFields = {}
    stage = diagnostic.get("stage")
    if isinstance(stage, str):
        fields["failure_stage"] = stage
    provider = diagnostic.get("provider")
    if isinstance(provider, str):
        fields["provider"] = provider
    http_status = diagnostic.get("providerHttpStatus")
    if isinstance(http_status, int) and not isinstance(http_status, bool):
        fields["provider_http_status"] = http_status
    request_id = diagnostic.get("providerRequestId")
    if isinstance(request_id, str):
        fields["provider_request_id"] = request_id
    error_code = diagnostic.get("providerErrorCode")
    if isinstance(error_code, str):
        fields["provider_error_code"] = error_code
    provider_duration = diagnostic.get("providerDurationMs")
    if isinstance(provider_duration, int) and not isinstance(provider_duration, bool):
        fields["provider_duration_ms"] = provider_duration
    attempt_duration = diagnostic.get("attemptDurationMs")
    if isinstance(attempt_duration, int) and not isinstance(attempt_duration, bool):
        fields["attempt_duration_ms"] = attempt_duration
    return fields


_get_s3_client = get_s3_client
_image_generation_evidence: ContextVar[ImageGenerationEvidence | None] = ContextVar(
    "image_generation_evidence", default=None
)

ALLOWED_DERIVED_PREFIXES = (
    "products/optimized/",
    "products/variants/",
    "media/optimized/",
)
ALLOWED_ORIGINAL_PREFIXES = (
    "media/",
    "catalog/",
    "products/",
)
CleanupQueueStatus = Literal["pending", "reserved"]


def derived_object_key(
    url: str, *, allowed_prefixes: tuple[str, ...] = ALLOWED_DERIVED_PREFIXES
) -> str | None:
    """Extract only a same-origin, known-derived object key for cleanup."""
    if not isinstance(url, str) or not url.strip():
        return None
    try:
        expected = urlparse(settings.rustfs_public_url.rstrip("/"))
        candidate = urlparse(url.strip())
        candidate_hostname = candidate.hostname
    except ValueError:
        return None
    if (
        candidate.scheme != expected.scheme
        or candidate.netloc != expected.netloc
        or candidate_hostname is None
        or candidate.query
        or candidate.fragment
    ):
        return None
    key = candidate.path.lstrip("/")
    decoded_key = unquote(key)
    if any(
        decoded_key.startswith(prefix) for prefix in allowed_prefixes
    ) and is_safe_derived_object_key(decoded_key, allowed_prefixes=allowed_prefixes):
        return decoded_key
    return None


def is_safe_image_source_url(url: str) -> bool:
    """Reject local, private, credential-bearing, or non-HTTP image sources.

    The worker never follows redirects.  Literal-address checks here prevent
    the common SSRF cases without performing DNS inside the event loop; an
    operator can additionally restrict source hosts at the proxy boundary.
    """
    if not isinstance(url, str) or not url.strip() or len(url.strip()) > SOURCE_URL_MAX_LENGTH:
        return False
    try:
        parsed = urlparse(url.strip())
        hostname = parsed.hostname
    except ValueError:
        return False
    if parsed.scheme not in {"http", "https"} or not hostname or not parsed.path:
        return False
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        return False
    hostname = hostname.rstrip(".").lower()
    if hostname in {"localhost", "localhost.localdomain", "metadata.google.internal"}:
        return False
    if hostname.endswith((".localhost", ".local", ".internal", ".lan")):
        return False
    try:
        address = ipaddress.ip_address(hostname)
    except ValueError:
        return True
    return not (
        address.is_private
        or address.is_loopback
        or address.is_link_local
        or address.is_reserved
        or address.is_multicast
        or address.is_unspecified
    )


def _is_public_ip(value: str) -> bool:
    """Return whether a resolved address is safe for an outbound fetch."""
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return False
    return not (
        address.is_private
        or address.is_loopback
        or address.is_link_local
        or address.is_reserved
        or address.is_multicast
        or address.is_unspecified
    )


def _resolved_addresses(hostname: str, port: int) -> list[str]:
    """Resolve a host synchronously so DNS work never blocks the event loop."""
    results = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    addresses: list[str] = []
    for _family, _socktype, _protocol, _canonname, sockaddr in results:
        address = str(sockaddr[0])
        if address not in addresses:
            addresses.append(address)
    return addresses


def _is_development_fixture_host(hostname: str) -> bool:
    """Keep deterministic local tests from requiring a real DNS resolver."""
    normalized = hostname.rstrip(".").lower()
    return normalized.endswith((".test", ".example")) or normalized == "example.com"


async def _validate_resolved_source_host(url: str) -> bool:
    """Defend against DNS rebinding and private-network SSRF targets."""
    parsed = urlparse(url)
    hostname = (parsed.hostname or "").rstrip(".").lower()
    if _is_development_fixture_host(hostname) and settings.environment.lower() != "production":
        return True
    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        addresses = await asyncio.to_thread(_resolved_addresses, hostname, port)
    except (OSError, socket.gaierror, ValueError):
        return False
    return bool(addresses) and all(_is_public_ip(address) for address in addresses)


def _same_origin_source_object_key(url: str) -> str | None:
    """Return a safe key only for an object URL owned by configured RustFS."""
    try:
        expected = urlparse(settings.rustfs_public_url.rstrip("/"))
        candidate = urlparse(url.strip())
    except ValueError:
        return None
    if (
        candidate.scheme != expected.scheme
        or candidate.netloc != expected.netloc
        or candidate.query
        or candidate.fragment
    ):
        return None
    key = unquote(candidate.path.lstrip("/"))
    if (
        not key
        or len(key) > 255
        or any(ord(character) < 32 or ord(character) == 127 for character in key)
    ):
        return None
    if key.startswith("/") or "\\" in key or ".." in key.split("/"):
        return None
    return key


def _mime_type_for_image_format(detected_format: str) -> str | None:
    return {
        "JPEG": "image/jpeg",
        "PNG": "image/png",
        "WEBP": "image/webp",
        "AVIF": "image/avif",
    }.get(detected_format)


def _bounded_content_length(headers: Mapping[str, Any]) -> int | None:
    value = headers.get("content-length") or headers.get("Content-Length")
    if value is None:
        return None
    try:
        length = int(str(value))
    except (TypeError, ValueError):
        return -1
    return length if length >= 0 else -1


async def _read_streamed_response(response: Any) -> bytes:
    """Read an HTTP response without allowing an unbounded body into memory."""
    headers = getattr(response, "headers", {}) or {}
    content_length = _bounded_content_length(headers)
    if content_length is not None and (content_length < 0 or content_length > MAX_SOURCE_BYTES):
        raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
    iterator = getattr(response, "aiter_bytes", None)
    if iterator is None:
        content = getattr(response, "content", b"")
        if not isinstance(content, bytes) or len(content) > MAX_SOURCE_BYTES:
            raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
        return content
    chunks: list[bytes] = []
    total = 0
    async for chunk in iterator(chunk_size=64 * 1024):
        if not isinstance(chunk, bytes):
            raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
        total += len(chunk)
        if total > MAX_SOURCE_BYTES:
            raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
        chunks.append(chunk)
    return b"".join(chunks)


async def _fetch_http_source(url: str, *, client_name: str, client_getter: Any) -> bytes:
    client = await client_getter(
        client_name,
        timeout=httpx.Timeout(SOURCE_FETCH_TIMEOUT_SECONDS, connect=SOURCE_CONNECT_TIMEOUT_SECONDS),
        follow_redirects=False,
    )
    stream_method = getattr(client, "stream", None)
    if stream_method is not None:
        context = stream_method("GET", url)
        # Small test doubles often expose AsyncMock.stream (an awaitable) but
        # only implement get. Use the bounded compatibility path without
        # producing an un-awaited coroutine warning.
        if inspect.isawaitable(context) and not hasattr(context, "__aenter__"):
            close = getattr(context, "close", None)
            if close is not None:
                close()
            context = None
    else:
        context = None
    if context is not None and hasattr(context, "__aenter__"):
        async with cast(AsyncContextManager[Any], context) as response:
            if getattr(response, "status_code", 0) != 200:
                raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
            return await _read_streamed_response(response)

    get_method = getattr(client, "get", None)
    if get_method is None:
        raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
    response = await get_method(url)
    if getattr(response, "status_code", 0) != 200:
        raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
    return await _read_streamed_response(response)


async def fetch_image_source(
    url: str,
    *,
    client_name: str,
    client_getter: Any | None = None,
) -> tuple[bytes, str]:
    """Fetch and validate an original image through bounded safe paths.

    Same-origin RustFS URLs use the S3 client directly. External sources are
    DNS-validated, never redirected, streamed with a hard byte limit, and
    decoded before their MIME type is trusted.
    """
    object_key = _same_origin_source_object_key(url)
    if object_key is not None:
        if len(url.strip()) > SOURCE_URL_MAX_LENGTH:
            raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
        try:
            content, _stored_content_type = await read_storage_object(
                object_key,
                bucket=settings.rustfs_bucket,
                max_bytes=MAX_SOURCE_BYTES,
            )
        except Exception as exc:  # noqa: BLE001 - normalize storage details
            raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE") from exc
    else:
        if not is_safe_image_source_url(url):
            raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
        if not await _validate_resolved_source_host(url):
            raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
        try:
            async with asyncio.timeout(SOURCE_FETCH_TIMEOUT_SECONDS):
                content = await _fetch_http_source(
                    url,
                    client_name=client_name,
                    client_getter=client_getter or get_http_client,
                )
        except ImageEnhancementError:
            raise
        except (asyncio.TimeoutError, httpx.HTTPError, OSError, ValueError) as exc:
            raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE") from exc

    if not content:
        raise ImageEnhancementError("SOURCE_IMAGE_UNAVAILABLE")
    detected_format = await run_cpu_bound(detect_image_format, content)
    mime_type = _mime_type_for_image_format(detected_format)
    if mime_type is None:
        raise ImageEnhancementError("SOURCE_IMAGE_UNSUPPORTED_FORMAT")
    return content, mime_type


def is_safe_derived_object_key(
    object_key: str,
    *,
    allowed_prefixes: tuple[str, ...] = ALLOWED_DERIVED_PREFIXES,
) -> bool:
    """Validate a storage key before any worker can delete it."""
    if not isinstance(object_key, str) or not object_key or object_key.startswith("/"):
        return False
    decoded_key = unquote(object_key)
    if decoded_key != object_key or any(
        ord(character) < 32 or ord(character) == 127 for character in object_key
    ):
        return False
    if ".." in object_key.split("/") or "\\" in object_key:
        return False
    return any(object_key.startswith(prefix) for prefix in allowed_prefixes)


def is_safe_storage_object_key(
    object_key: str,
    *,
    object_kind: Literal["derived", "original"] = "derived",
) -> bool:
    """Validate a cleanup key against the narrow allowlist for its lifecycle."""
    if object_kind == "derived":
        return is_safe_derived_object_key(object_key)
    if object_kind != "original":
        return False
    if not isinstance(object_key, str) or not object_key or object_key.startswith("/"):
        return False
    decoded_key = unquote(object_key)
    if decoded_key != object_key or any(
        ord(character) < 32 or ord(character) == 127 for character in object_key
    ):
        return False
    if "\\" in object_key or any(part in {"", ".", ".."} for part in object_key.split("/")):
        return False
    # Derived namespaces intentionally overlap the broad legacy original
    # prefixes (for example ``products/optimized`` starts with ``products/``).
    # Never let an original-cleanup caller widen its authority to a derivative.
    return any(
        object_key.startswith(prefix) for prefix in ALLOWED_ORIGINAL_PREFIXES
    ) and not is_safe_derived_object_key(object_key)


def storage_object_key_from_url(
    value: str,
    *,
    object_kind: Literal["derived", "original"] = "derived",
) -> str | None:
    """Resolve a same-origin public URL or validated key for cleanup."""
    if not isinstance(value, str) or not value.strip():
        return None
    candidate = value.strip()
    if candidate.startswith(("http://", "https://")):
        key = _same_origin_source_object_key(candidate)
    else:
        key = candidate
    return key if key and is_safe_storage_object_key(key, object_kind=object_kind) else None


def clear_image_generation_evidence() -> None:
    """Clear provider evidence before a worker starts a new direct request."""
    _image_generation_evidence.set(None)


def get_image_generation_evidence() -> ImageGenerationEvidence | None:
    """Return only the current async task's bounded provider evidence."""
    return _image_generation_evidence.get()


def detect_image_format(data: bytes) -> str:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as image:
                if image.width * image.height > MAX_DECODED_PIXELS:
                    raise ImageEnhancementError("SOURCE_IMAGE_PIXEL_LIMIT_EXCEEDED")
                if getattr(image, "n_frames", 1) > MAX_ANIMATED_FRAMES:
                    raise ImageEnhancementError("SOURCE_IMAGE_FRAME_LIMIT_EXCEEDED")
                image.load()
                return (image.format or "").upper()
    except (
        ImageEnhancementError,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        OSError,
        ValueError,
    ) as exc:
        raise ImageEnhancementError("SOURCE_IMAGE_INVALID") from exc


async def download_original_image(url: str) -> tuple[bytes, str]:
    return await fetch_image_source(
        url,
        client_name="media-image-download",
        client_getter=get_http_client,
    )


_download_original = download_original_image


def extract_generated_image(response: Any) -> bytes:
    for candidate in response.candidates or []:
        content = getattr(candidate, "content", None)
        for part in getattr(content, "parts", []) or []:
            inline_data = getattr(part, "inline_data", None)
            data = getattr(inline_data, "data", None) if inline_data else None
            if data:
                try:
                    generated = (
                        base64.b64decode(data, validate=True) if isinstance(data, str) else data
                    )
                except (binascii.Error, TypeError, ValueError) as exc:
                    raise ImageEnhancementError("MODEL_RETURNED_INVALID_IMAGE") from exc
                if not generated or len(generated) > MAX_MODEL_BYTES:
                    raise ImageEnhancementError("MODEL_RETURNED_INVALID_IMAGE")
                return generated
    raise ImageEnhancementError("MODEL_RETURNED_NO_IMAGE")


def prepare_web_image(data: bytes, output_size: int, quality: int) -> tuple[bytes, int, int]:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as image:
                if image.width * image.height > MAX_DECODED_PIXELS:
                    raise ImageEnhancementError("MODEL_IMAGE_PIXEL_LIMIT_EXCEEDED")
                if getattr(image, "n_frames", 1) > MAX_ANIMATED_FRAMES:
                    raise ImageEnhancementError("MODEL_IMAGE_FRAME_LIMIT_EXCEEDED")
                image.load()
                rgb_image = image.convert("RGBA")
    except (
        ImageEnhancementError,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        OSError,
        ValueError,
    ) as exc:
        raise ImageEnhancementError("MODEL_RETURNED_INVALID_IMAGE") from exc

    background = Image.new("RGBA", rgb_image.size, (255, 255, 255, 255))
    if "A" in rgb_image.getbands():
        background.alpha_composite(rgb_image)
    else:
        background.paste(rgb_image)
    square = ImageOps.contain(
        background.convert("RGB"), (output_size, output_size), Image.Resampling.LANCZOS
    )
    canvas = Image.new("RGB", (output_size, output_size), "white")
    canvas.paste(square, ((output_size - square.width) // 2, (output_size - square.height) // 2))
    output = io.BytesIO()
    canvas.save(output, format="WEBP", quality=quality, method=6)
    return output.getvalue(), output_size, output_size


_prepare_web_image = prepare_web_image


async def upload_optimized_image(
    data: bytes,
    prefix: str = "products/optimized",
    *,
    object_key: str | None = None,
) -> str:
    normalized_prefix = prefix.strip("/") + "/"
    key = object_key or f"{normalized_prefix}{uuid.uuid4()}.webp"
    if not is_safe_derived_object_key(key) or not key.startswith(normalized_prefix):
        raise ImageEnhancementError("UNSAFE_DERIVED_OBJECT_KEY")
    try:
        await run_in_threadpool(
            _get_s3_client().put_object,
            Bucket=settings.rustfs_bucket,
            Key=key,
            Body=data,
            ContentType="image/webp",
            CacheControl="public, max-age=31536000, immutable",
        )
    except (BotoCoreError, ClientError) as exc:
        raise ImageEnhancementError("OPTIMIZED_IMAGE_STORAGE_FAILED") from exc
    return f"{settings.rustfs_public_url.rstrip('/')}/{key}"


_upload_optimized = upload_optimized_image


async def enqueue_derived_asset_cleanup(
    db: Any,
    url: str,
    *,
    allowed_prefixes: tuple[str, ...] = ALLOWED_DERIVED_PREFIXES,
    status: CleanupQueueStatus = "pending",
) -> bool:
    """Durably record a derived object for post-commit cleanup.

    The insert is idempotent and rejects arbitrary URLs before they can become
    storage keys. The lifecycle model is owned by the storage platform so this
    helper does not import feature-module ORM classes.
    """
    object_key = derived_object_key(url, allowed_prefixes=allowed_prefixes)
    if object_key is None:
        return False
    return await enqueue_storage_object_cleanup(
        db,
        object_key,
        object_kind="derived",
        status=status,
    )


async def enqueue_storage_object_cleanup(
    db: Any,
    object_key: str,
    *,
    object_kind: Literal["derived", "original"],
    status: CleanupQueueStatus = "pending",
) -> bool:
    """Reserve or enqueue one allowlisted object for durable cleanup.

    ``reserved`` is used before an upload starts. It is intentionally not
    claimable by the sweeper, preventing a slow upload from racing its own
    cleanup. Once the object is published, callers mark it ``attached``;
    when it is superseded or deleted, callers enqueue it as ``pending``.
    """
    if status not in {"pending", "reserved"}:
        return False
    normalized_key = storage_object_key_from_url(object_key, object_kind=object_kind)
    if normalized_key is None:
        return False
    dialect_name = getattr(getattr(getattr(db, "bind", None), "dialect", None), "name", "")
    insert = sqlite_insert if dialect_name == "sqlite" else pg_insert
    now = datetime.now(timezone.utc)
    statement = (
        insert(DerivedAssetCleanupJob)
        .values(
            object_key=normalized_key,
            object_kind=object_kind,
            status=status,
            available_at=now,
        )
        .on_conflict_do_update(
            index_elements=[DerivedAssetCleanupJob.object_key],
            set_={
                "object_kind": object_kind,
                "status": status,
                "available_at": now,
                "claimed_at": None,
                "claimed_by": None,
                "claim_token": None,
                "heartbeat_at": None,
                "last_error": None,
            },
            # A worker that has entered deletion owns the current attempt. A
            # concurrent enqueue must not resurrect or mutate that attempt.
            where=(
                (DerivedAssetCleanupJob.object_kind == object_kind)
                & DerivedAssetCleanupJob.status.not_in(("processing", "deleting"))
            ),
        )
    )
    await db.execute(statement)
    return True


async def mark_derived_asset_attached(
    db: Any,
    url: str,
    *,
    allowed_prefixes: tuple[str, ...] = ALLOWED_DERIVED_PREFIXES,
) -> bool:
    """Mark a cleanup reservation attached after durable publication.

    The row remains as an auditable lifecycle record. Cleanup workers only
    claim ``pending``/stale ``processing`` rows, so an attached object can
    never be deleted by the derived-object sweeper. A later metadata-retention
    pass may remove old ``attached`` rows without touching object storage.
    """
    object_key = derived_object_key(url, allowed_prefixes=allowed_prefixes)
    if object_key is None:
        return False
    return await mark_storage_object_attached(db, object_key, object_kind="derived")


async def mark_storage_object_attached(
    db: Any,
    object_key: str,
    *,
    object_kind: Literal["derived", "original"],
) -> bool:
    """Record that a reserved object was successfully published."""
    normalized_key = storage_object_key_from_url(object_key, object_kind=object_kind)
    if normalized_key is None:
        return False
    dialect_name = getattr(getattr(getattr(db, "bind", None), "dialect", None), "name", "")
    insert = sqlite_insert if dialect_name == "sqlite" else pg_insert
    now = datetime.now(timezone.utc)
    statement = (
        insert(DerivedAssetCleanupJob)
        .values(
            object_key=normalized_key,
            object_kind=object_kind,
            status="attached",
            available_at=now,
        )
        .on_conflict_do_update(
            index_elements=[DerivedAssetCleanupJob.object_key],
            set_={
                "status": "attached",
                "object_kind": object_kind,
                "claimed_at": None,
                "claimed_by": None,
                "claim_token": None,
                "heartbeat_at": None,
                "last_error": None,
            },
            # Never mark an object attached after a cleanup worker has started
            # deleting it. New publish attempts receive a different UUID key.
            where=(
                (DerivedAssetCleanupJob.object_kind == object_kind)
                & DerivedAssetCleanupJob.status.in_(("reserved", "pending"))
            ),
        )
    )
    await db.execute(statement)
    return True


async def storage_object_is_referenced(
    db: Any,
    object_key: str,
    object_url: str,
    *,
    object_kind: Literal["derived", "original"],
) -> bool:
    """Check non-platform references without importing feature ORM models.

    The storage platform owns the cleanup safety boundary.  These fixed SQL
    projections intentionally use table/column names rather than importing
    the Media Gallery module, which would create a catalog/media dependency
    cycle.  No caller-controlled SQL or identifiers are accepted.
    """
    if object_kind == "derived":
        statement = text(
            """
            SELECT 1
            FROM media_assets
            WHERE status = 'active'
              AND (
                approved_url = :object_url
                OR candidate_url = :object_url
                OR enhanced_url = :object_url
            )
            UNION ALL
            SELECT 1
            FROM product_image_enhancements AS enhancements
            JOIN product_images AS images ON images.id = enhancements.product_image_id
            WHERE images.deleted_at IS NULL
              AND (
                enhancements.optimized_url = :object_url
                OR enhancements.candidate_url = :object_url
              )
            LIMIT 1
            """
        )
    elif object_kind == "original":
        statement = text(
            """
            SELECT 1
            FROM media_assets
            WHERE status = 'active' AND object_key = :object_key
            UNION ALL
            SELECT 1
            FROM product_images
            WHERE deleted_at IS NULL
              AND (url = :object_url OR url = :object_key)
            UNION ALL
            SELECT 1 FROM products
            WHERE image_url = :object_url OR image_url = :object_key
            LIMIT 1
            """
        )
    else:
        return False
    result = await db.execute(
        statement,
        {"object_key": object_key, "object_url": object_url},
    )
    return result.scalar_one_or_none() is not None


async def delete_derived_asset(
    url: str,
    prefix_folder: str = "products/optimized/",
) -> None:
    """Best-effort cleanup for a superseded or rejected generated object."""
    key = derived_object_key(url, allowed_prefixes=(prefix_folder,))
    if key is None:
        return
    try:
        await run_in_threadpool(
            _get_s3_client().delete_object, Bucket=settings.rustfs_bucket, Key=key
        )
    except Exception as exc:  # noqa: BLE001 - cleanup must never fail the review or worker
        log_event(
            action="storage.derived_asset.delete_failed",
            status=503,
            level="WARN",
            component="object_storage",
            dependency="rustfs",
            operation="delete_object",
            object_key=key,
            error_type=type(exc).__name__,
            message="Derived asset cleanup failed",
        )
        return


async def generate_gemini_image(
    data: bytes, mime_type: str, model: str, api_key: str, prompt: str
) -> bytes:
    clear_image_generation_evidence()
    try:
        try:
            provider_id = image_provider_for_model(model).id
        except ValueError as error:
            raise ImageEnhancementError("IMAGE_MODEL_NOT_ALLOWED") from error
        if provider_id == "azure-mai":
            result = await edit_image_with_evidence(data, mime_type, model, api_key, prompt)
        elif provider_id == "openai":
            result = await edit_openai_image_with_evidence(data, mime_type, model, api_key, prompt)
        elif provider_id == "google-gemini":
            result = await generate_image_with_evidence(data, mime_type, model, api_key, prompt)
        else:
            raise ImageEnhancementError("IMAGE_PROVIDER_NOT_IMPLEMENTED")
        _image_generation_evidence.set(
            ImageGenerationEvidence(
                provider=provider_id,
                executed_model=model,
                provider_model=result.provider_model,
            )
        )
        return result.image
    except (GeminiImageProviderError, MaiImageProviderError, OpenAIImageProviderError) as error:
        raise ImageEnhancementError(error.code, getattr(error, "diagnostics", None)) from error


_generate_image = generate_gemini_image


def prepare_gemini_input(data: bytes, max_dimension: int) -> tuple[bytes, str]:
    try:
        return prepare_model_input(data, max_dimension)
    except GeminiImageProviderError as error:
        raise ImageEnhancementError(error.code, getattr(error, "diagnostics", None)) from error


def prepare_image_provider_input(data: bytes, max_dimension: int, model: str) -> tuple[bytes, str]:
    prepared, mime_type = prepare_gemini_input(data, max_dimension)
    try:
        provider_id = image_provider_for_model(model).id
    except ValueError as error:
        raise ImageEnhancementError("IMAGE_MODEL_NOT_ALLOWED") from error
    if provider_id != "azure-mai":
        return prepared, mime_type
    try:
        with Image.open(io.BytesIO(prepared)) as image:
            image.load()
            output = io.BytesIO()
            image.convert("RGB").save(output, format="PNG", optimize=True)
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as error:
        raise ImageEnhancementError("SOURCE_IMAGE_INVALID") from error
    return output.getvalue(), "image/png"


async def submit_gemini_batch(
    data: bytes,
    mime_type: str,
    model: str,
    api_key: str,
    prompt: str,
    *,
    display_name: str,
) -> str:
    try:
        return await submit_batch_image(
            data,
            mime_type,
            model,
            api_key,
            prompt,
            display_name=display_name,
        )
    except GeminiImageProviderError as error:
        raise ImageEnhancementError(error.code, getattr(error, "diagnostics", None)) from error


async def poll_gemini_batch(batch_name: str, api_key: str) -> BatchImagePoll:
    try:
        return await poll_batch_image(batch_name, api_key)
    except GeminiImageProviderError as error:
        raise ImageEnhancementError(error.code, getattr(error, "diagnostics", None)) from error

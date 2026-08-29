"""Shared RustFS/S3 client construction and generic storage operations.

Botocore clients are thread-safe for concurrent request use. Reusing one client
also reuses its HTTP connection pool instead of opening a new pool per upload.
"""

from dataclasses import dataclass
from functools import lru_cache
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from starlette.concurrency import run_in_threadpool

from app.platform.observability.observability import log_event
from app.platform.settings.config import settings


@dataclass(frozen=True)
class StorageObjectPage:
    items: list[dict[str, Any]]
    next_continuation_token: str | None


@lru_cache(maxsize=1)
def get_s3_client():
    return boto3.client(
        "s3",
        endpoint_url=settings.rustfs_endpoint,
        aws_access_key_id=settings.rustfs_access_key,
        aws_secret_access_key=settings.rustfs_secret_key,
        config=Config(
            connect_timeout=settings.object_storage_connect_timeout_seconds,
            read_timeout=settings.object_storage_read_timeout_seconds,
            retries={
                "mode": "standard",
                "total_max_attempts": settings.object_storage_max_attempts,
            },
        ),
    )


async def delete_storage_object(object_key: str, bucket: str | None = None) -> bool:
    """Delete an object from RustFS/S3 storage. Returns True if successful or not found, False on error."""
    target_bucket = bucket or settings.rustfs_bucket
    try:
        await run_in_threadpool(get_s3_client().delete_object, Bucket=target_bucket, Key=object_key)
        return True
    except (BotoCoreError, ClientError) as exc:
        log_event(
            action="storage.object.delete_failed",
            status=503,
            level="WARN",
            component="object_storage",
            dependency="rustfs",
            operation="delete_object",
            error_type=type(exc).__name__,
            message="Object storage delete failed",
        )
        return False


async def put_storage_object(
    content: bytes, object_key: str, *, bucket: str, content_type: str
) -> bool:
    try:
        await run_in_threadpool(
            get_s3_client().put_object,
            Bucket=bucket,
            Key=object_key,
            Body=content,
            ContentType=content_type,
        )
        return True
    except (BotoCoreError, ClientError) as exc:
        log_event(
            action="storage.object.put_failed",
            status=503,
            level="WARN",
            component="object_storage",
            dependency="rustfs",
            operation="put_object",
            bucket=bucket,
            error_type=type(exc).__name__,
            message="Object storage upload failed",
        )
        return False


async def read_storage_object(
    object_key: str, *, bucket: str, max_bytes: int = 8 * 1024 * 1024
) -> tuple[bytes, str | None]:
    def _read(response: dict) -> bytes:
        body = response["Body"]
        chunks: list[bytes] = []
        total = 0
        try:
            while True:
                chunk = body.read(min(64 * 1024, max_bytes + 1 - total))
                if not chunk:
                    break
                chunks.append(chunk)
                total += len(chunk)
                if total > max_bytes:
                    raise ValueError("STORAGE_OBJECT_TOO_LARGE")
            return b"".join(chunks)
        finally:
            body.close()

    try:
        response = await run_in_threadpool(
            get_s3_client().get_object, Bucket=bucket, Key=object_key
        )
        content = await run_in_threadpool(_read, response)
        return content, response.get("ContentType")
    except (BotoCoreError, ClientError, ValueError) as exc:
        log_event(
            action="storage.object.read_failed",
            status=404,
            level="WARN",
            component="object_storage",
            operation="get_object",
            bucket=bucket,
            error_type=type(exc).__name__,
            message="Object storage read failed",
        )
        raise


async def list_storage_objects(
    prefix: str, *, bucket: str, max_items: int | None = None
) -> list[dict]:
    objects: list[dict] = []
    continuation_token: str | None = None
    while True:
        page = await list_storage_objects_page(
            prefix,
            bucket=bucket,
            continuation_token=continuation_token,
            page_size=min(max_items, 1000) if max_items is not None else 1000,
        )
        objects.extend(page.items)
        if max_items is not None and len(objects) >= max_items:
            return objects[:max_items]
        if page.next_continuation_token is None:
            return objects
        continuation_token = page.next_continuation_token


async def list_storage_objects_page(
    prefix: str,
    *,
    bucket: str,
    continuation_token: str | None = None,
    page_size: int = 1000,
) -> StorageObjectPage:
    """List one S3 page without hiding continuation state from callers."""
    clamped_page_size = max(1, min(page_size, 1000))

    def _list() -> StorageObjectPage:
        request: dict[str, Any] = {
            "Bucket": bucket,
            "Prefix": prefix,
            "MaxKeys": clamped_page_size,
        }
        if continuation_token:
            request["ContinuationToken"] = continuation_token
        response = get_s3_client().list_objects_v2(**request)
        is_truncated = response.get("IsTruncated") is True
        next_token = response.get("NextContinuationToken")
        if is_truncated and (not isinstance(next_token, str) or not next_token.strip()):
            raise RuntimeError("STORAGE_PAGINATION_ERROR")
        return StorageObjectPage(
            items=response.get("Contents") or [],
            next_continuation_token=next_token if is_truncated else None,
        )

    return await run_in_threadpool(_list)

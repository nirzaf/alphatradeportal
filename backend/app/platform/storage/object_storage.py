"""Shared RustFS/S3 client construction and generic storage operations.

Botocore clients are thread-safe for concurrent request use. Reusing one client
also reuses its HTTP connection pool instead of opening a new pool per upload.
"""
from functools import lru_cache

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from starlette.concurrency import run_in_threadpool

from app.platform.settings.config import settings
from app.platform.observability.observability import log_event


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
            object_key=object_key,
            error_type=type(exc).__name__,
            message="Object storage delete failed",
        )
        return False

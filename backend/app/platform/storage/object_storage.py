"""Shared RustFS/S3 client construction.

Botocore clients are thread-safe for concurrent request use. Reusing one client
also reuses its HTTP connection pool instead of opening a new pool per upload.
"""
from functools import lru_cache

import boto3

from app.platform.settings.config import settings


@lru_cache(maxsize=1)
def get_s3_client():
    return boto3.client(
        "s3",
        endpoint_url=settings.rustfs_endpoint,
        aws_access_key_id=settings.rustfs_access_key,
        aws_secret_access_key=settings.rustfs_secret_key,
    )

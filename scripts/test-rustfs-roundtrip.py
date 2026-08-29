#!/usr/bin/env python3
"""Exercise a RustFS object backup/restore round trip for the operational drill."""

from __future__ import annotations

import hashlib
import os
import tempfile
from pathlib import Path

import boto3


def main() -> int:
    client = boto3.client(
        "s3",
        endpoint_url=os.environ["TEST_RUSTFS_ENDPOINT"],
        aws_access_key_id=os.environ["TEST_RUSTFS_ACCESS_KEY"],
        aws_secret_access_key=os.environ["TEST_RUSTFS_SECRET_KEY"],
    )
    bucket = os.getenv("TEST_RUSTFS_BUCKET", "products")
    objects = {
        "products/staged/restore-drill/original.jpg": b"alpha-trade-original-media",
        "products/optimized/restore-drill/optimized.webp": b"alpha-trade-optimized-media",
    }
    for key, body in objects.items():
        client.put_object(Bucket=bucket, Key=key, Body=body, ContentType="image/*")

    with tempfile.TemporaryDirectory(prefix="alphatrade-media-drill-") as temp_dir:
        backup_dir = Path(temp_dir) / "backup"
        backup_dir.mkdir()
        for key, expected in objects.items():
            target = backup_dir / key
            target.parent.mkdir(parents=True, exist_ok=True)
            client.download_file(bucket, key, str(target))
            if (
                hashlib.sha256(target.read_bytes()).digest()
                != hashlib.sha256(expected).digest()
            ):
                raise RuntimeError(f"backup checksum mismatch for {key}")
            client.delete_object(Bucket=bucket, Key=key)
        for key in objects:
            client.put_object(
                Bucket=bucket,
                Key=key,
                Body=(backup_dir / key).read_bytes(),
                ContentType="image/*",
            )
            client.head_object(Bucket=bucket, Key=key)
    print("media=passed")
    print(f"original_key={next(key for key in objects if '/staged/' in key)}")
    print(f"optimized_key={next(key for key in objects if '/optimized/' in key)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

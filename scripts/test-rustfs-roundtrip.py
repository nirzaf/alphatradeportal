#!/usr/bin/env python3
"""Exercise a RustFS object backup/restore round trip for the operational drill."""

from __future__ import annotations

import hashlib
import os
import tempfile
from uuid import uuid4
from pathlib import Path

import boto3
from botocore.exceptions import ClientError


def main() -> int:
    client = boto3.client(
        "s3",
        endpoint_url=os.environ["TEST_RUSTFS_ENDPOINT"],
        aws_access_key_id=os.environ["TEST_RUSTFS_ACCESS_KEY"],
        aws_secret_access_key=os.environ["TEST_RUSTFS_SECRET_KEY"],
    )
    bucket = os.getenv("TEST_RUSTFS_BUCKET", "products")
    claims_bucket = os.getenv("TEST_CLAIM_STORAGE_BUCKET", "claims-private")
    try:
        client.create_bucket(Bucket=claims_bucket)
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") not in {
            "BucketAlreadyOwnedByYou",
            "BucketAlreadyExists",
        }:
            raise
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
        claim_key = f"claims/restore-drill/{uuid4()}.webp"
        claim_content = b"alpha-trade-private-claim-evidence"
        claim_backup = backup_dir / "claim-evidence.webp"
        client.put_object(Bucket=claims_bucket, Key=claim_key, Body=claim_content)
        client.download_file(claims_bucket, claim_key, str(claim_backup))
        if (
            hashlib.sha256(claim_backup.read_bytes()).digest()
            != hashlib.sha256(claim_content).digest()
        ):
            raise RuntimeError("claim backup checksum mismatch")
        client.delete_object(Bucket=claims_bucket, Key=claim_key)
        client.upload_file(str(claim_backup), claims_bucket, claim_key)
        restored = client.get_object(Bucket=claims_bucket, Key=claim_key)["Body"].read()
        if restored != claim_content:
            raise RuntimeError("claim restore checksum mismatch")
        client.delete_object(Bucket=claims_bucket, Key=claim_key)
    print("media=passed")
    print("claims=passed")
    print(f"original_key={next(key for key in objects if '/staged/' in key)}")
    print(f"optimized_key={next(key for key in objects if '/optimized/' in key)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

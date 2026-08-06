#!/usr/bin/env python3
"""Initialize RustFS bucket for product image storage.

Creates the bucket and sets a public-read policy so the CDN can serve
objects without signed URLs.  Safe to run multiple times.
"""
import json
import os
import sys

import boto3
from botocore.exceptions import ClientError


def main() -> None:
    endpoint = os.getenv("RUSTFS_ENDPOINT", "http://rustfs:9000")
    access_key = os.getenv("RUSTFS_ACCESS_KEY", "alphatrade")
    secret_key = os.getenv("RUSTFS_SECRET_KEY", "alphatrade-secret")
    bucket = os.getenv("RUSTFS_BUCKET", "products")

    print(f"Connecting to RustFS at {endpoint}...")
    s3 = boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
    )

    # ── create bucket ──────────────────────────────────────────────
    try:
        s3.create_bucket(Bucket=bucket)
        print(f"Bucket '{bucket}' created successfully")
    except ClientError as e:
        error_code = e.response["Error"]["Code"]
        if error_code in ("BucketAlreadyExists", "BucketAlreadyOwnedByYou"):
            print(f"Bucket '{bucket}' already exists")
        else:
            print(f"Error creating bucket: {e}", file=sys.stderr)
            sys.exit(1)

    # ── set public-read policy ─────────────────────────────────────
    policy = {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Sid": "PublicRead",
                "Effect": "Allow",
                "Principal": "*",
                "Action": ["s3:GetObject"],
                "Resource": [f"arn:aws:s3:::{bucket}/*"],
            }
        ],
    }
    try:
        s3.put_bucket_policy(Bucket=bucket, Policy=json.dumps(policy))
        print("Public-read bucket policy set")
    except ClientError as e:
        print(f"Warning: could not set bucket policy: {e}", file=sys.stderr)


if __name__ == "__main__":
    main()

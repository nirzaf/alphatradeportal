#!/usr/bin/env python3
"""Initialize the public product bucket and private feedback bucket."""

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
    feedback_bucket = os.getenv("FEEDBACK_STORAGE_BUCKET", "feedback-private")
    claim_bucket = os.getenv("CLAIM_STORAGE_BUCKET", "claims-private")
    feedback_retention_days = int(os.getenv("FEEDBACK_ARTIFACT_RETENTION_DAYS", "14"))
    if not 1 <= feedback_retention_days <= 14:
        print(
            "FEEDBACK_ARTIFACT_RETENTION_DAYS must be between 1 and 14", file=sys.stderr
        )
        sys.exit(1)
    private_buckets = {feedback_bucket, claim_bucket}
    if bucket in private_buckets or len(private_buckets) != 2:
        print(
            "Private storage buckets must be distinct from each other and RUSTFS_BUCKET",
            file=sys.stderr,
        )
        sys.exit(1)

    print(f"Connecting to RustFS at {endpoint}...")
    s3 = boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
    )

    def ensure_bucket(name: str) -> None:
        try:
            s3.create_bucket(Bucket=name)
            print(f"Bucket '{name}' created successfully")
        except ClientError as e:
            error_code = e.response["Error"]["Code"]
            if error_code in ("BucketAlreadyExists", "BucketAlreadyOwnedByYou"):
                print(f"Bucket '{name}' already exists")
            else:
                print(f"Error creating bucket '{name}': {error_code}", file=sys.stderr)
                sys.exit(1)

    ensure_bucket(bucket)
    ensure_bucket(feedback_bucket)
    ensure_bucket(claim_bucket)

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
        print(
            f"Warning: could not set public bucket policy: {e.response['Error'].get('Code', 'error')}",
            file=sys.stderr,
        )

    for private_bucket in (feedback_bucket, claim_bucket):
        try:
            s3.delete_bucket_policy(Bucket=private_bucket)
            print(f"Private bucket policy removed: {private_bucket}")
        except ClientError as e:
            code = e.response["Error"].get("Code", "error")
            if code in {
                "NoSuchBucketPolicy",
                "NoSuchBucketPolicyConfiguration",
                "NoSuchBucket",
            }:
                print(f"Private bucket has no public policy: {private_bucket}")
            else:
                print(
                    f"Warning: could not remove private bucket policy for {private_bucket}: {code}",
                    file=sys.stderr,
                )

    try:
        s3.put_bucket_lifecycle_configuration(
            Bucket=feedback_bucket,
            LifecycleConfiguration={
                "Rules": [
                    {
                        "ID": "expire-feedback-artifacts",
                        "Status": "Enabled",
                        "Filter": {"Prefix": "feedback/"},
                        "Expiration": {"Days": feedback_retention_days},
                    }
                ],
            },
        )
        print(f"Private feedback retention set to {feedback_retention_days} days")
    except ClientError as e:
        print(
            f"Error setting private feedback retention: {e.response['Error'].get('Code', 'error')}",
            file=sys.stderr,
        )
        sys.exit(1)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Verify database image references resolve to objects in RustFS.

This is intentionally read-only. It checks direct object keys first, then
derives keys from the public URL format used by the application.
"""

from __future__ import annotations

import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine


MAX_HEAD_WORKERS = 8


def key_from_url(value: str, bucket: str, public_url: str | None = None) -> str | None:
    parsed = urlparse(value)
    path = parsed.path.lstrip("/")
    if public_url:
        base = urlparse(public_url)
        if parsed.scheme == base.scheme and parsed.netloc == base.netloc:
            prefix = base.path.rstrip("/")
            if not prefix:
                return path or None
            if parsed.path.startswith(prefix + "/"):
                return parsed.path[len(prefix) + 1 :] or None
            return None
    if not path:
        return None
    if path == bucket:
        return None
    if path.startswith(bucket + "/"):
        return path[len(bucket) + 1 :]
    if path.startswith(("products/", "media/")):
        return path
    marker = bucket + "/"
    if marker in path:
        return path.split(marker, 1)[1]
    return None


async def collect_references(session: AsyncSession) -> list[dict[str, str]]:
    queries = {
        "media_asset": "SELECT object_key AS value FROM media_assets WHERE status <> 'deleted'",
        "staged_upload": "SELECT object_key AS value FROM staged_product_uploads WHERE status IN ('pending', 'claimed')",
        "product_image": "SELECT url AS value FROM product_images WHERE url IS NOT NULL AND deleted_at IS NULL",
        "product_image_url": "SELECT image_url AS value FROM products WHERE image_url IS NOT NULL",
        "optimized_url": "SELECT e.optimized_url AS value FROM product_image_enhancements e JOIN product_images i ON i.id=e.product_image_id WHERE e.optimized_url IS NOT NULL AND i.deleted_at IS NULL",
        "candidate_url": "SELECT e.candidate_url AS value FROM product_image_enhancements e JOIN product_images i ON i.id=e.product_image_id WHERE e.candidate_url IS NOT NULL AND i.deleted_at IS NULL",
        "media_enhanced_url": "SELECT enhanced_url AS value FROM media_assets WHERE enhanced_url IS NOT NULL AND status <> 'deleted'",
    }
    references: list[dict[str, str]] = []
    for source, query in queries.items():
        for row in (await session.execute(text(query))).mappings():
            value = str(row["value"]).strip()
            if value:
                references.append({"source": source, "value": value})
    for row in (
        await session.execute(
            text("SELECT object_key, bucket_name FROM order_claim_attachments")
        )
    ).mappings():
        references.append(
            {
                "source": "claim_attachment",
                "value": row["object_key"],
                "bucket": row["bucket_name"],
            }
        )
    return references


def verify_object_references(
    client,
    references: list[dict[str, str]],
    bucket: str,
    public_url: str | None,
    max_workers: int = MAX_HEAD_WORKERS,
) -> tuple[int, list[dict[str, str]], list[dict[str, str]]]:
    if not 1 <= max_workers <= MAX_HEAD_WORKERS:
        raise ValueError(f"max_workers must be between 1 and {MAX_HEAD_WORKERS}")

    seen: set[tuple[str, str]] = set()
    objects: list[tuple[str, str, dict[str, str]]] = []
    unresolved: list[dict[str, str]] = []
    for reference in references:
        reference_bucket = reference.get("bucket", bucket)
        value = reference["value"]
        key = (
            value
            if "://" not in value
            else key_from_url(value, reference_bucket, public_url)
        )
        if not key:
            unresolved.append(reference)
            continue
        identity = (reference_bucket, key)
        if identity not in seen:
            seen.add(identity)
            objects.append((reference_bucket, key, reference))

    def head_object(item: tuple[str, str, dict[str, str]]) -> dict[str, str] | None:
        reference_bucket, key, reference = item
        try:
            client.head_object(Bucket=reference_bucket, Key=key)
        except (BotoCoreError, ClientError) as exc:
            code = getattr(exc, "response", {}).get("Error", {}).get("Code", "unknown")
            return {**reference, "key": key, "error": str(code)}
        return None

    if len(objects) < 2 or max_workers == 1:
        missing = [
            result for item in objects if (result := head_object(item)) is not None
        ]
    else:
        with ThreadPoolExecutor(max_workers=min(max_workers, len(objects))) as executor:
            missing = [
                result
                for result in executor.map(head_object, objects)
                if result is not None
            ]
    return len(seen), missing, unresolved


async def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--status-file",
        default=os.getenv("BACKUP_STATUS_DIR", "/var/lib/ckc-backup")
        + "/media-reference-last-success.json",
    )
    args = parser.parse_args()
    database_url = os.environ["DATABASE_URL"]
    bucket = os.getenv("RUSTFS_BUCKET", "products")
    client = boto3.client(
        "s3",
        endpoint_url=os.getenv("RUSTFS_ENDPOINT", "http://rustfs:9000"),
        aws_access_key_id=os.environ["RUSTFS_ACCESS_KEY"],
        aws_secret_access_key=os.environ["RUSTFS_SECRET_KEY"],
        config=Config(max_pool_connections=MAX_HEAD_WORKERS),
    )
    engine = create_async_engine(database_url)
    try:
        async with async_sessionmaker(
            engine, class_=AsyncSession, expire_on_commit=False
        )() as session:
            references = await collect_references(session)
    finally:
        await engine.dispose()

    object_count, missing, unresolved = verify_object_references(
        client,
        references,
        bucket,
        os.getenv("RUSTFS_PUBLIC_URL"),
    )

    manifest_sha256 = os.getenv("MEDIA_MANIFEST_SHA256")
    if manifest_sha256 and not re.fullmatch(r"[0-9a-f]{64}", manifest_sha256):
        raise ValueError("media manifest identity is invalid")
    report = {
        "status": "success" if not missing and not unresolved else "failed",
        "completedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "databaseReferences": len(references),
        "rustfsReferencedObjects": object_count,
        "missing": missing,
        "unresolved": unresolved,
    }
    if manifest_sha256:
        report["manifestSha256"] = manifest_sha256
    status_path = Path(args.status_file)
    status_path.parent.mkdir(parents=True, exist_ok=True)
    status_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if report["status"] == "success":
        recovery_script = Path(__file__).with_name("record-recovery-point.py")
        import subprocess

        subprocess.run(
            ["python3", str(recovery_script)],
            check=False,
            capture_output=True,
            text=True,
        )
    print(json.dumps(report, indent=2))
    return 0 if report["status"] == "success" else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))

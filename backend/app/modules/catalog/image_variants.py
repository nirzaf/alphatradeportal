"""Background-only responsive product-image derivatives and cleanup."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import hashlib
import io
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import delete, select
from sqlalchemy.orm import joinedload
from starlette.concurrency import run_in_threadpool

from app.modules.catalog.models import DerivedAssetCleanupJob, ProductImage, ProductImageEnhancement
from app.platform.concurrency import run_cpu_bound
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.storage.image_processing import download_original_image
from app.platform.storage.object_storage import get_s3_client

VARIANT_WIDTHS = (320, 640, 960)
MAX_DECODED_PIXELS = 36_000_000


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def build_responsive_variants(data: bytes) -> list[tuple[str, int, int, bytes]]:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as source:
                if source.width * source.height > MAX_DECODED_PIXELS:
                    raise ValueError("IMAGE_PIXEL_LIMIT_EXCEEDED")
                source.load()
                rgb = ImageOps.exif_transpose(source).convert("RGB")
                variants: list[tuple[str, int, int, bytes]] = []
                generated_widths: set[int] = set()
                for width in VARIANT_WIDTHS:
                    target_width = min(width, rgb.width)
                    if target_width in generated_widths:
                        continue
                    generated_widths.add(target_width)
                    target_height = max(1, round(rgb.height * target_width / rgb.width))
                    resized = rgb.resize((target_width, target_height), Image.Resampling.LANCZOS)
                    for image_format, mime_type, options in (
                        ("AVIF", "image/avif", {"quality": 62, "speed": 6}),
                        ("WEBP", "image/webp", {"quality": 84, "method": 6}),
                    ):
                        output = io.BytesIO()
                        resized.save(output, format=image_format, **options)
                        variants.append((mime_type, target_width, target_height, output.getvalue()))
                return variants
    except (UnidentifiedImageError, Image.DecompressionBombError, Image.DecompressionBombWarning, OSError) as exc:
        raise ValueError("IMAGE_VARIANT_SOURCE_INVALID") from exc


def build_webp_variants(data: bytes) -> list[tuple[int, int, bytes]]:
    """Compatibility helper retained for callers that only need WebP output."""
    return [
        (width, height, content)
        for mime_type, width, height, content in build_responsive_variants(data)
        if mime_type == "image/webp"
    ]


def _variant_object_key(product_image_id: int, source_sha: str, width: int, mime_type: str = "image/webp") -> str:
    extension = "avif" if mime_type == "image/avif" else "webp"
    return f"products/variants/{product_image_id}/{source_sha}/{width}.{extension}"


def _preferred_source(image: ProductImage) -> str:
    enhancement = image.__dict__.get("enhancement")
    if enhancement and enhancement.status == "approved" and enhancement.optimized_url:
        return enhancement.optimized_url
    return image.url


async def generate_variant_batch(batch_size: int = 5) -> int:
    async with async_session() as session:
        images = list(
            (
                await session.execute(
                    select(ProductImage)
                    .options(joinedload(ProductImage.enhancement))
                    .where(ProductImage.responsive_sources.is_(None))
                    .where(ProductImage.responsive_next_attempt_at <= _utcnow())
                    .order_by(ProductImage.id)
                    .limit(batch_size)
                )
            ).scalars().all()
        )
    completed = 0
    for snapshot in images:
        source_url = _preferred_source(snapshot)
        try:
            source_bytes, _ = await download_original_image(source_url)
            source_sha = hashlib.sha256(source_bytes).hexdigest()
            generated = await run_cpu_bound(build_responsive_variants, source_bytes)
            sources: list[dict[str, object]] = []
            for mime_type, width, height, content in generated:
                # Keep every derivative owned by one ProductImage row. Content-only
                # keys would let cleanup for one image delete a derivative still
                # referenced by another image with identical bytes.
                object_key = _variant_object_key(snapshot.id, source_sha, width, mime_type)
                await run_in_threadpool(
                    get_s3_client().put_object,
                    Bucket=settings.rustfs_bucket,
                    Key=object_key,
                    Body=content,
                    ContentType=mime_type,
                    CacheControl="public, max-age=31536000, immutable",
                )
                sources.append(
                    {
                        "url": f"{settings.rustfs_public_url.rstrip('/')}/{object_key}",
                        "objectKey": object_key,
                        "width": width,
                        "height": height,
                        "type": mime_type,
                    }
                )
            async with async_session() as session:
                current = (
                    await session.execute(
                        select(ProductImage)
                        .options(joinedload(ProductImage.enhancement))
                        .where(ProductImage.id == snapshot.id)
                        # The eager load is an outer join because enhancement is
                        # optional. PostgreSQL rejects an unqualified FOR UPDATE
                        # against the nullable join side, so lock only the owning
                        # product_images row.
                        .with_for_update(of=ProductImage)
                    )
                ).scalar_one_or_none()
                if current is None or _preferred_source(current) != source_url:
                    continue
                current.responsive_sources = sources
                current.responsive_source_url = source_url
                current.responsive_source_sha256 = source_sha
                current.responsive_last_error = None
                current.responsive_attempts = 0
                current.responsive_updated_at = _utcnow()
                await session.commit()
                completed += 1
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - retry remains represented by missing metadata
            async with async_session() as session:
                current = await session.get(ProductImage, snapshot.id)
                if current is not None:
                    current.responsive_last_error = type(exc).__name__[:200]
                    current.responsive_attempts += 1
                    current.responsive_next_attempt_at = _utcnow() + timedelta(
                        seconds=min(3600, 30 * 2 ** min(current.responsive_attempts, 6))
                    )
                    current.responsive_updated_at = _utcnow()
                    await session.commit()
            log_event(
                action="catalog.image_variant.failed",
                status=503,
                level="WARN",
                product_image_id=snapshot.id,
                error_type=type(exc).__name__,
                message="Responsive image derivative generation failed",
            )
    return completed


async def cleanup_variant_batch(batch_size: int = 25) -> int:
    now = _utcnow()
    async with async_session() as session:
        jobs = list(
            (
                await session.execute(
                    select(DerivedAssetCleanupJob)
                    .where(
                        (
                            (DerivedAssetCleanupJob.status == "pending")
                            | (
                                (DerivedAssetCleanupJob.status == "processing")
                                & (DerivedAssetCleanupJob.claimed_at < now - timedelta(minutes=10))
                            )
                        ),
                        DerivedAssetCleanupJob.available_at <= now,
                    )
                    .order_by(DerivedAssetCleanupJob.available_at, DerivedAssetCleanupJob.id)
                    .limit(batch_size)
                    .with_for_update(skip_locked=True)
                )
            ).scalars().all()
        )
        for job in jobs:
            job.status = "processing"
            job.claimed_at = now
        await session.commit()
    cleaned = 0
    for snapshot in jobs:
        try:
            await run_in_threadpool(
                get_s3_client().delete_object,
                Bucket=settings.rustfs_bucket,
                Key=snapshot.object_key,
            )
            async with async_session() as session:
                await session.execute(delete(DerivedAssetCleanupJob).where(DerivedAssetCleanupJob.id == snapshot.id))
                await session.commit()
            cleaned += 1
        except asyncio.CancelledError:
            async with async_session() as session:
                current = await session.get(DerivedAssetCleanupJob, snapshot.id)
                if current is not None:
                    current.status = "pending"
                    current.claimed_at = None
                    current.available_at = _utcnow()
                    await session.commit()
            raise
        except Exception as exc:  # noqa: BLE001
            async with async_session() as session:
                current = await session.get(DerivedAssetCleanupJob, snapshot.id)
                if current is not None:
                    current.status = "pending"
                    current.claimed_at = None
                    current.attempts += 1
                    current.available_at = _utcnow() + timedelta(seconds=min(3600, 30 * 2 ** min(current.attempts, 6)))
                    current.last_error = type(exc).__name__[:500]
                    await session.commit()
    return cleaned


async def image_variant_worker_loop() -> None:
    while True:
        generated = await generate_variant_batch()
        cleaned = await cleanup_variant_batch()
        await asyncio.sleep(0 if generated or cleaned else 30)


__all__ = [
    "VARIANT_WIDTHS",
    "build_responsive_variants",
    "build_webp_variants",
    "cleanup_variant_batch",
    "generate_variant_batch",
    "image_variant_worker_loop",
]

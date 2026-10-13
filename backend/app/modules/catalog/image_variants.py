"""Background-only responsive product-image derivatives and cleanup."""

from __future__ import annotations

import asyncio
import hashlib
import io
import warnings
from datetime import datetime, timedelta, timezone

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import or_, select, update
from sqlalchemy.orm import joinedload
from starlette.concurrency import run_in_threadpool

from app.modules.catalog.models import ProductImage, ProductImageEnhancement, StagedProductUpload
from app.platform.concurrency import run_cpu_bound
from app.platform.database.database import async_session
from app.platform.observability.observability import log_event
from app.platform.queueing import new_claim_token, retry_delay_seconds, worker_identity
from app.platform.settings.config import settings
from app.platform.storage.image_processing import (
    download_original_image,
    enqueue_derived_asset_cleanup,
    is_safe_storage_object_key,
    storage_object_is_referenced,
)
from app.platform.storage.models import DerivedAssetCleanupJob
from app.platform.storage.object_storage import get_s3_client

VARIANT_WIDTHS = (320, 640, 960)
MAX_DECODED_PIXELS = 36_000_000
MAX_ANIMATED_FRAMES = 16


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def build_responsive_variants(data: bytes) -> list[tuple[str, int, int, bytes]]:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as source:
                if source.width * source.height > MAX_DECODED_PIXELS:
                    raise ValueError("IMAGE_PIXEL_LIMIT_EXCEEDED")
                if getattr(source, "n_frames", 1) > MAX_ANIMATED_FRAMES:
                    raise ValueError("IMAGE_FRAME_LIMIT_EXCEEDED")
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
    except (
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        OSError,
    ) as exc:
        raise ValueError("IMAGE_VARIANT_SOURCE_INVALID") from exc


def build_webp_variants(data: bytes) -> list[tuple[int, int, bytes]]:
    """Compatibility helper retained for callers that only need WebP output."""
    return [
        (width, height, content)
        for mime_type, width, height, content in build_responsive_variants(data)
        if mime_type == "image/webp"
    ]


def _variant_object_key(
    product_image_id: int, source_sha: str, width: int, mime_type: str = "image/webp"
) -> str:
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
                    .where(ProductImage.deleted_at.is_(None))
                    .where(ProductImage.responsive_sources.is_(None))
                    .where(ProductImage.responsive_next_attempt_at <= _utcnow())
                    .order_by(ProductImage.id)
                    .limit(batch_size)
                )
            )
            .scalars()
            .all()
        )
    completed = 0
    for snapshot in images:
        source_url = _preferred_source(snapshot)
        uploaded_object_keys: list[str] = []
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
                uploaded_object_keys.append(object_key)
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
                        .where(ProductImage.id == snapshot.id, ProductImage.deleted_at.is_(None))
                        # The eager load is an outer join because enhancement is
                        # optional. PostgreSQL rejects an unqualified FOR UPDATE
                        # against the nullable join side, so lock only the owning
                        # product_images row.
                        .with_for_update(of=ProductImage)
                    )
                ).scalar_one_or_none()
                if current is None or _preferred_source(current) != source_url:
                    for source in sources:
                        await enqueue_derived_asset_cleanup(session, str(source["url"]))
                    await session.commit()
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
            if uploaded_object_keys:
                async with async_session() as cleanup_session:
                    for object_key in uploaded_object_keys:
                        await enqueue_derived_asset_cleanup(
                            cleanup_session,
                            f"{settings.rustfs_public_url.rstrip('/')}/{object_key}",
                        )
                    await cleanup_session.commit()
            async with async_session() as session:
                current = await session.get(ProductImage, snapshot.id)
                if current is not None and current.deleted_at is None:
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
                                (DerivedAssetCleanupJob.status.in_(("processing", "deleting")))
                                & (
                                    DerivedAssetCleanupJob.claimed_at.is_(None)
                                    | (
                                        DerivedAssetCleanupJob.claimed_at
                                        < now - timedelta(minutes=10)
                                    )
                                    | (DerivedAssetCleanupJob.heartbeat_at.is_(None))
                                    | (
                                        DerivedAssetCleanupJob.heartbeat_at
                                        < now - timedelta(minutes=2)
                                    )
                                )
                            )
                        ),
                        DerivedAssetCleanupJob.available_at <= now,
                    )
                    .order_by(DerivedAssetCleanupJob.available_at, DerivedAssetCleanupJob.id)
                    .limit(batch_size)
                    .with_for_update(skip_locked=True)
                )
            )
            .scalars()
            .all()
        )
        for job in jobs:
            job.status = "processing"
            job.claimed_at = now
            job.heartbeat_at = now
            job.claimed_by = worker_identity("image-cleanup")
            job.claim_token = new_claim_token()
        await session.commit()
    cleaned = 0
    for snapshot in jobs:
        async with async_session() as session:
            try:
                object_kind = snapshot.object_kind or "derived"
                if not is_safe_storage_object_key(snapshot.object_key, object_kind=object_kind):
                    raise ValueError("UNSAFE_STORAGE_OBJECT_KEY")

                # A cleanup row is durable, but it must never be allowed to
                # delete an object that became referenced after the row was
                # queued. This is a new transaction after the claim commit,
                # and the same session is reused for the safety result and
                # final state update so one cleanup item consumes one DB
                # connection at a time.
                object_url = f"{settings.rustfs_public_url.rstrip('/')}/{snapshot.object_key}"
                referenced = False
                referenced = await storage_object_is_referenced(
                    session,
                    snapshot.object_key,
                    object_url,
                    object_kind=object_kind,
                )
                if object_kind == "derived":
                    statements = (
                        select(ProductImageEnhancement.id)
                        .join(
                            ProductImage,
                            ProductImage.id == ProductImageEnhancement.product_image_id,
                        )
                        .where(
                            ProductImage.deleted_at.is_(None),
                            or_(
                                ProductImageEnhancement.optimized_url == object_url,
                                ProductImageEnhancement.candidate_url == object_url,
                            ),
                        )
                        .limit(1),
                    )
                else:
                    statements = (
                        select(ProductImage.id)
                        .where(ProductImage.deleted_at.is_(None), ProductImage.url == object_url)
                        .limit(1),
                        select(StagedProductUpload.id)
                        .where(
                            StagedProductUpload.object_key == snapshot.object_key,
                            StagedProductUpload.status.in_(("pending", "claimed")),
                        )
                        .limit(1),
                    )
                if not referenced:
                    for statement in statements:
                        if (await session.execute(statement)).scalar_one_or_none() is not None:
                            referenced = True
                            break

                # responsive_sources is stored as PostgreSQL JSONB in the
                # deployed schema, while the ORM keeps a cross-dialect JSON
                # declaration for the SQLite unit-test database. Scan the
                # bounded metadata column here instead of using a dialect-
                # specific JSON operator that would make cleanup unavailable
                # during local verification.
                if object_kind == "derived" and not referenced:
                    result = await session.execute(
                        select(ProductImage.responsive_sources).where(
                            ProductImage.responsive_sources.is_not(None),
                            ProductImage.deleted_at.is_(None),
                        )
                    )
                    for row in result.all():
                        sources = row[0]
                        if isinstance(sources, list) and any(
                            isinstance(source, dict)
                            and source.get("objectKey") == snapshot.object_key
                            for source in sources
                        ):
                            referenced = True
                            break

                if referenced:
                    current = await session.get(DerivedAssetCleanupJob, snapshot.id)
                    if (
                        current is not None
                        and current.claim_token == snapshot.claim_token
                        and current.status in {"processing", "deleting"}
                    ):
                        current.status = "pending"
                        current.claimed_at = None
                        current.heartbeat_at = None
                        current.claimed_by = None
                        current.claim_token = None
                        current.available_at = _utcnow() + timedelta(minutes=5)
                        current.last_error = "OBJECT_STILL_REFERENCED"
                        await session.commit()
                    continue

                rollback = getattr(session, "rollback", None)
                if rollback is not None:
                    await rollback()
                fence = await session.execute(
                    update(DerivedAssetCleanupJob)
                    .where(
                        DerivedAssetCleanupJob.id == snapshot.id,
                        DerivedAssetCleanupJob.status == "processing",
                        DerivedAssetCleanupJob.claim_token == snapshot.claim_token,
                    )
                    .values(status="deleting", heartbeat_at=_utcnow())
                )
                if getattr(fence, "rowcount", 1) != 1:
                    await session.rollback()
                    continue
                # The durable fence blocks new gallery references before byte deletion.
                await session.commit()
                await run_in_threadpool(
                    get_s3_client().delete_object,
                    Bucket=settings.rustfs_bucket,
                    Key=snapshot.object_key,
                )
                result = await session.execute(
                    update(DerivedAssetCleanupJob)
                    .where(
                        DerivedAssetCleanupJob.id == snapshot.id,
                        DerivedAssetCleanupJob.status == "deleting",
                        DerivedAssetCleanupJob.claim_token == snapshot.claim_token,
                    )
                    .values(
                        status="deleted",
                        claimed_at=None,
                        heartbeat_at=None,
                        claimed_by=None,
                        claim_token=None,
                        last_error=None,
                    )
                )
                if object_kind == "original" and getattr(result, "rowcount", 1) == 1:
                    await session.execute(
                        update(StagedProductUpload)
                        .where(
                            StagedProductUpload.object_key == snapshot.object_key,
                            StagedProductUpload.status == "cleanup_pending",
                        )
                        .values(status="deleted")
                    )
                await session.commit()
                if getattr(result, "rowcount", 1) == 1:
                    snapshot.status = "deleted"
                    cleaned += 1
            except asyncio.CancelledError:
                current = await session.get(DerivedAssetCleanupJob, snapshot.id)
                if (
                    current is not None
                    and current.claim_token == snapshot.claim_token
                    and current.status in {"processing", "deleting"}
                ):
                    current.status = "pending"
                    current.claimed_at = None
                    current.heartbeat_at = None
                    current.claimed_by = None
                    current.claim_token = None
                    current.available_at = _utcnow()
                    await session.commit()
                raise
            except Exception as exc:  # noqa: BLE001
                current = await session.get(DerivedAssetCleanupJob, snapshot.id)
                if (
                    current is not None
                    and current.claim_token == snapshot.claim_token
                    and current.status in {"processing", "deleting"}
                ):
                    next_attempt = int(current.attempts or 0) + 1
                    current.status = (
                        "failed"
                        if next_attempt >= max(1, int(current.max_attempts or 8))
                        else "pending"
                    )
                    current.claimed_at = None
                    current.heartbeat_at = None
                    current.claimed_by = None
                    current.claim_token = None
                    current.attempts = next_attempt
                    current.available_at = _utcnow() + timedelta(
                        seconds=retry_delay_seconds(
                            current.attempts,
                            base_seconds=30,
                            max_seconds=3600,
                        )
                    )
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

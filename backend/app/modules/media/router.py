"""Centralized Media Library API router for administrators."""

from __future__ import annotations

import hashlib
import io
import os
import uuid
import warnings
from datetime import datetime, timezone
from typing import Annotated, Any, Literal
from urllib.parse import urlparse

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    HTTPException,
    Query,
    Request,
    UploadFile,
)
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select, union_all
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.modules.catalog.public import Product, ProductImage, ProductImageEnhancement
from app.modules.media.media_enhancement import enqueue_media_asset
from app.modules.media.models import MediaAsset, MediaAssetJob
from app.platform.auth.access import require_catalog_manager
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_commit_before_response_db, get_db
from app.platform.database.search import LIKE_ESCAPE, SEARCH_MAX_LENGTH, contains_pattern
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.observability.observability import log_event
from app.platform.queueing import record_job_terminal
from app.platform.settings.config import settings
from app.platform.settings.runtime_values import (
    get_gemini_api_key,
    get_image_provider_api_key,
    image_provider_auth_configured,
)
from app.platform.settings.runtime_values import (
    get_runtime_values as get_values,
)
from app.platform.storage.image_processing import (
    MAX_ANIMATED_FRAMES,
    MAX_DECODED_PIXELS,
    ImageEnhancementError,
    enqueue_derived_asset_cleanup,
    enqueue_storage_object_cleanup,
    mark_storage_object_attached,
    storage_object_key_from_url,
)
from app.platform.storage.mai_image import supports_batch_image
from app.platform.storage.object_storage import get_s3_client

try:
    from pillow_heif.as_plugin import register_heif_opener

    register_heif_opener()
except Exception:
    pass

router = APIRouter(prefix="/api/v1/admin/media", tags=["media"])

ALLOWED_FORMATS = {
    "JPEG": ("jpg", "image/jpeg"),
    "PNG": ("png", "image/png"),
    "WEBP": ("webp", "image/webp"),
    "AVIF": ("avif", "image/avif"),
}
MAX_MEDIA_FILE_SIZE = 10 * 1024 * 1024  # 10 MB
MAX_BATCH_UPLOAD_COUNT = 20
READ_CHUNK_SIZE = 64 * 1024


class MediaAssetOut(BaseModel):
    id: int
    filename: str
    objectKey: str
    publicUrl: str
    mimeType: str
    sizeBytes: int
    width: int | None = None
    height: int | None = None
    title: str | None = None
    altText: str | None = None
    status: str
    enhancedUrl: str | None = None
    candidateUrl: str | None = None
    approvedUrl: str | None = None
    generation: int = 1
    jobId: int | None = None
    enhancementStatus: str
    enhancementError: str | None = None
    createdAt: str
    updatedAt: str
    usageCount: int = 0


class MediaListResponse(BaseModel):
    items: list[MediaAssetOut]
    page: int
    limit: int
    totalCount: int
    nextPage: int | None = None


class MediaUploadResponse(BaseModel):
    ok: bool = True
    items: list[MediaAssetOut]


class MediaUpdateRequest(BaseModel):
    title: str | None = Field(default=None, max_length=255)
    alt_text: str | None = Field(default=None, max_length=255)


class MediaEnhanceReviewRequest(BaseModel):
    decision: Literal["approve", "revert"]
    # Review callers may bind a decision to the exact candidate generation and
    # queue attempt they displayed. Omitting these fields keeps the one-release
    # compatibility path for older Admin clients.
    generation: int | None = Field(default=None, ge=1)
    job_id: int | None = Field(default=None, ge=1)


def _format_media_out(
    asset: MediaAsset,
    usage_count: int = 0,
    *,
    job_id: int | None = None,
) -> MediaAssetOut:
    candidate_url = asset.candidate_url
    approved_url = asset.approved_url
    # Rows created before migration 045 are projected without changing their
    # public contract. New writes never use enhanced_url as state.
    if not candidate_url and asset.enhancement_status == "ready":
        candidate_url = asset.enhanced_url
    if not approved_url and asset.enhancement_status == "approved":
        approved_url = asset.enhanced_url
    return MediaAssetOut(
        id=asset.id,
        filename=asset.filename,
        objectKey=asset.object_key,
        publicUrl=asset.public_url,
        mimeType=asset.mime_type,
        sizeBytes=asset.size_bytes,
        width=asset.width,
        height=asset.height,
        title=asset.title,
        altText=asset.alt_text,
        status=asset.status,
        enhancedUrl=candidate_url or approved_url or asset.enhanced_url,
        candidateUrl=candidate_url,
        approvedUrl=approved_url,
        generation=max(1, int(asset.generation or 1)),
        jobId=job_id,
        enhancementStatus=asset.enhancement_status,
        enhancementError=asset.enhancement_error,
        createdAt=asset.created_at.isoformat() if asset.created_at else "",
        updatedAt=asset.updated_at.isoformat() if asset.updated_at else "",
        usageCount=usage_count,
    )


async def _read_limited_media(file: UploadFile, maximum_bytes: int = MAX_MEDIA_FILE_SIZE) -> bytes:
    content = bytearray()
    while chunk := await file.read(READ_CHUNK_SIZE):
        content.extend(chunk)
        if len(content) > maximum_bytes:
            raise HTTPException(status_code=413, detail="UPLOAD_SIZE_EXCEEDED")
    if not content:
        raise HTTPException(status_code=400, detail="UPLOAD_IMAGE_INVALID")
    return bytes(content)


def _inspect_image(content: bytes, declared_mime_type: str | None) -> tuple[str, str, int, int]:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as img:
                detected_format = (img.format or "").upper()
                width, height = img.size
                if (
                    width * height > MAX_DECODED_PIXELS
                    or getattr(img, "n_frames", 1) > MAX_ANIMATED_FRAMES
                ):
                    raise ValueError("IMAGE_PIXEL_OR_FRAME_LIMIT_EXCEEDED")
                img.verify()
            with Image.open(io.BytesIO(content)) as img:
                img.load()
    except (
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        UnidentifiedImageError,
        OSError,
        ValueError,
    ) as error:
        raise HTTPException(status_code=400, detail="UPLOAD_IMAGE_INVALID") from error

    if detected_format not in ALLOWED_FORMATS:
        raise HTTPException(status_code=400, detail="UPLOAD_TYPE_REJECTED")
    if not (
        settings.min_image_dimension_px <= width <= settings.max_image_dimension_px
        and settings.min_image_dimension_px <= height <= settings.max_image_dimension_px
    ):
        raise HTTPException(status_code=400, detail="UPLOAD_DIMENSIONS_REJECTED")
    extension, detected_mime_type = ALLOWED_FORMATS[detected_format]
    normalized_declared_type = (declared_mime_type or "").split(";", 1)[0].strip().lower()
    if (
        normalized_declared_type.startswith("image/")
        and normalized_declared_type != detected_mime_type
    ):
        raise HTTPException(status_code=400, detail="UPLOAD_TYPE_REJECTED")

    return extension, detected_mime_type, width, height


async def _get_usage_counts(db: AsyncSession, urls: list[str]) -> dict[str, int]:
    if not urls:
        return {}
    referenced_urls = union_all(
        select(ProductImage.url.label("url")).where(
            ProductImage.url.in_(urls),
            ProductImage.deleted_at.is_(None),
        ),
        select(ProductImageEnhancement.optimized_url.label("url"))
        .join(ProductImage, ProductImage.id == ProductImageEnhancement.product_image_id)
        .where(
            ProductImageEnhancement.optimized_url.in_(urls),
            ProductImage.deleted_at.is_(None),
        ),
    ).subquery("referenced_media_urls")
    rows = (
        await db.execute(
            select(referenced_urls.c.url, func.count())
            .where(referenced_urls.c.url.is_not(None))
            .group_by(referenced_urls.c.url)
        )
    ).all()
    return {row[0]: int(row[1]) for row in rows}


def _approved_media_url(asset: MediaAsset) -> str | None:
    if asset.approved_url:
        return asset.approved_url
    if asset.enhancement_status == "approved":
        return asset.enhanced_url
    return None


def _media_usage_count(asset: MediaAsset, usage_map: dict[str, int]) -> int:
    count = usage_map.get(asset.public_url, 0)
    approved_url = _approved_media_url(asset)
    if approved_url is not None:
        count += usage_map.get(approved_url, 0)
    return count


@router.get("", response_model=MediaListResponse)
async def list_media_assets(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=24, ge=1, le=100),
    search: str | None = Query(default=None, max_length=SEARCH_MAX_LENGTH),
    mime_type: str | None = Query(default=None),
    sort: str = Query(default="newest"),
) -> MediaListResponse:
    query = select(MediaAsset).where(
        MediaAsset.status == "active",
        func.lower(MediaAsset.mime_type).like("image/%"),
    )

    if search:
        search_pattern = contains_pattern(search.strip().lower())
        query = query.where(
            or_(
                func.lower(MediaAsset.filename).like(search_pattern, escape=LIKE_ESCAPE),
                func.lower(MediaAsset.title).like(search_pattern, escape=LIKE_ESCAPE),
                func.lower(MediaAsset.alt_text).like(search_pattern, escape=LIKE_ESCAPE),
            )
        )

    if mime_type:
        query = query.where(MediaAsset.mime_type == mime_type.strip().lower())

    if sort == "oldest":
        query = query.order_by(MediaAsset.created_at.asc(), MediaAsset.id.asc())
    elif sort == "name":
        query = query.order_by(MediaAsset.filename.asc())
    elif sort == "size":
        query = query.order_by(MediaAsset.size_bytes.desc())
    else:
        query = query.order_by(MediaAsset.created_at.desc(), MediaAsset.id.desc())

    count_query = select(func.count()).select_from(query.subquery())
    total_count = (await db.execute(count_query)).scalar() or 0

    offset = (page - 1) * limit
    assets = (await db.execute(query.offset(offset).limit(limit))).scalars().all()

    # Collect URLs to compute usage counts
    all_urls = [a.public_url for a in assets]
    all_urls.extend(
        approved_url for asset in assets if (approved_url := _approved_media_url(asset)) is not None
    )
    usage_map = await _get_usage_counts(db, all_urls)
    items = [
        _format_media_out(
            asset,
            usage_count=_media_usage_count(asset, usage_map),
        )
        for asset in assets
    ]

    has_next = (offset + len(assets)) < total_count
    next_page = page + 1 if has_next else None

    return MediaListResponse(
        items=items,
        page=page,
        limit=limit,
        totalCount=total_count,
        nextPage=next_page,
    )


@router.post("/upload", response_model=MediaUploadResponse)
async def upload_media_assets(
    files: Annotated[list[UploadFile], File(min_length=1, max_length=MAX_BATCH_UPLOAD_COUNT)],
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> MediaUploadResponse:
    request_id = request.headers.get("x-request-id")
    actor_user_id = admin.id
    if len(files) > MAX_BATCH_UPLOAD_COUNT:
        raise HTTPException(status_code=422, detail="UPLOAD_COUNT_EXCEEDED")

    created_assets: list[MediaAsset] = []
    # Reservations are committed before the corresponding RustFS upload. If
    # the request crashes between storage and database attachment, the cleanup
    # worker can still reclaim the object without a browser retry.
    uncommitted_reservations: list[str] = []
    try:
        for file in files:
            if uncommitted_reservations:
                await db.commit()
                uncommitted_reservations.clear()
            content = await _read_limited_media(file)
            ext, mime_type, width, height = await run_in_threadpool(
                _inspect_image, content, file.content_type
            )
            asset_uuid = str(uuid.uuid4())
            safe_filename = (
                (file.filename or f"media-{asset_uuid[:8]}.{ext}").split("/")[-1].split("\\")[-1]
            )
            object_key = f"media/{actor_user_id}/{asset_uuid}.{ext}"
            await enqueue_storage_object_cleanup(
                db,
                object_key,
                object_kind="original",
                status="reserved",
            )
            await db.commit()
            uncommitted_reservations.append(object_key)

            try:
                await run_in_threadpool(
                    get_s3_client().put_object,
                    Bucket=settings.rustfs_bucket,
                    Key=object_key,
                    Body=content,
                    ContentType=mime_type,
                    CacheControl="public, max-age=31536000, immutable",
                )
            except (BotoCoreError, ClientError) as error:
                raise HTTPException(status_code=502, detail="UPLOAD_STORAGE_FAILED") from error

            public_url = f"{settings.rustfs_public_url.rstrip('/')}/{object_key}"
            asset = MediaAsset(
                actor_user_id=actor_user_id,
                filename=safe_filename,
                object_key=object_key,
                public_url=public_url,
                mime_type=mime_type,
                size_bytes=len(content),
                width=width,
                height=height,
                title=safe_filename.rsplit(".", 1)[0].replace("-", " ").replace("_", " ").title(),
                status="active",
                enhancement_status="not_started",
            )
            db.add(asset)
            await db.flush()
            await mark_storage_object_attached(db, object_key, object_kind="original")
            created_assets.append(asset)

        await db.commit()
        uncommitted_reservations.clear()
    except Exception as error:
        # Rollback only the current attachment transaction. Committed
        # reservations remain durable and are re-queued for the cleanup worker
        # below; no request-path S3 delete is required for correctness.
        await db.rollback()
        for object_key in uncommitted_reservations:
            await enqueue_storage_object_cleanup(
                db,
                object_key,
                object_kind="original",
                status="pending",
            )
        if uncommitted_reservations:
            await db.commit()
        if isinstance(error, HTTPException):
            raise
        log_event(
            action="admin.media.upload_failed",
            status=500,
            level="ERROR",
            status_code=500,
            message="Admin media upload failed",
            component="media",
            actor_user_id=actor_user_id,
            error=str(error),
            request_id=request_id,
        )
        raise HTTPException(status_code=500, detail="UPLOAD_STORAGE_FAILED") from error

    await record_audit_event(
        db,
        event_type="media_assets_uploaded",
        actor_id=actor_user_id,
        target_type="media_asset",
        new={"count": len(created_assets), "keys": [a.object_key for a in created_assets]},
        request_id=request_id,
    )

    return MediaUploadResponse(
        ok=True,
        items=[_format_media_out(asset, usage_count=0) for asset in created_assets],
    )


@router.get("/{asset_id}", response_model=MediaAssetOut)
async def get_media_asset(
    asset_id: int,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> MediaAssetOut:
    asset = (
        await db.execute(
            select(MediaAsset).where(MediaAsset.id == asset_id, MediaAsset.status == "active")
        )
    ).scalar_one_or_none()
    if not asset or asset.status != "active":
        raise HTTPException(status_code=404, detail="Media asset not found")

    approved_url = asset.approved_url or (
        asset.enhanced_url if asset.enhancement_status == "approved" else None
    )
    all_urls = [asset.public_url] + ([approved_url] if approved_url else [])
    usage_map = await _get_usage_counts(db, all_urls)
    total_usage = usage_map.get(asset.public_url, 0) + (
        usage_map.get(approved_url, 0) if approved_url else 0
    )
    return _format_media_out(asset, usage_count=total_usage)


@router.patch("/{asset_id}", response_model=MediaAssetOut)
async def update_media_asset(
    asset_id: int,
    body: MediaUpdateRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> MediaAssetOut:
    asset = (
        await db.execute(
            select(MediaAsset).where(MediaAsset.id == asset_id, MediaAsset.status == "active")
        )
    ).scalar_one_or_none()
    if not asset or asset.status != "active":
        raise HTTPException(status_code=404, detail="Media asset not found")

    if body.title is not None:
        asset.title = body.title.strip() or None
    if body.alt_text is not None:
        asset.alt_text = body.alt_text.strip() or None

    # `updated_at` is generated by PostgreSQL on UPDATE and SQLAlchemy expires
    # the ORM attribute after the flush. Refresh it explicitly before building
    # the synchronous Pydantic response so serialization cannot trigger
    # implicit async I/O (MissingGreenlet). Keep the metadata update and audit
    # event in the request-scoped transaction owned by `get_db`.
    await db.flush()
    await db.refresh(asset, attribute_names=["updated_at"])
    response = _format_media_out(asset)
    await record_audit_event(
        db,
        event_type="media_asset_updated",
        actor_id=admin.id,
        target_type="media_asset",
        target_id=asset_id,
        new={"title": asset.title, "alt_text": asset.alt_text},
        request_id=request.headers.get("x-request-id"),
    )
    return response


@router.delete("/{asset_id}")
async def delete_media_asset(
    asset_id: int,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, Any]:
    asset = (
        await db.execute(select(MediaAsset).where(MediaAsset.id == asset_id).with_for_update())
    ).scalar_one_or_none()
    if not asset or asset.status != "active":
        raise HTTPException(status_code=404, detail="Media asset not found")

    approved_url = asset.approved_url or (
        asset.enhanced_url if asset.enhancement_status == "approved" else None
    )
    usage_urls = [asset.public_url] + ([approved_url] if approved_url else [])
    usage_map = await _get_usage_counts(db, usage_urls)
    if sum(usage_map.values()) > 0:
        raise HTTPException(status_code=409, detail="MEDIA_ASSET_IN_USE")
    jobs_result = await db.execute(
        select(MediaAssetJob)
        .where(
            MediaAssetJob.media_asset_id == asset_id,
        )
        .order_by(MediaAssetJob.id.desc())
        .with_for_update()
    )
    historical_jobs = jobs_result.scalars().all()
    active_jobs = [
        job for job in historical_jobs if job.status in {"queued", "processing", "provider_pending"}
    ]

    object_key = asset.object_key
    candidate_url = asset.candidate_url or (
        asset.enhanced_url if asset.enhancement_status == "ready" else None
    )
    approved_url = asset.approved_url or (
        asset.enhanced_url if asset.enhancement_status == "approved" else None
    )

    for derived_url in (candidate_url, approved_url):
        if derived_url:
            await enqueue_derived_asset_cleanup(db, derived_url)

    await enqueue_storage_object_cleanup(
        db,
        object_key,
        object_kind="original",
        status="pending",
    )
    if active_jobs or historical_jobs:
        # A provider request may already be in flight. Keep the tombstone and
        # original object until that request has reached a terminal state, but
        # fence every active claim immediately so a late result cannot attach
        # to a deleted asset. The cleanup worker ignores deleted asset rows
        # when deciding whether a derived object is still referenced.
        deleted_at = datetime.now(timezone.utc)
        for job in active_jobs:
            job.status = "superseded"
            job.claim_token = None
            job.claimed_by = None
            job.claimed_at = None
            job.heartbeat_at = None
            job.locked_until = None
            record_job_terminal(job, deleted_at)
        asset.status = "deleted"
        asset.enhancement_status = "deleted"
        await record_audit_event(
            db,
            event_type="media_asset_deleted",
            actor_id=admin.id,
            target_type="media_asset",
            target_id=asset_id,
            new={"object_key": asset.object_key, "deferred_original_cleanup": True},
            request_id=request.headers.get("x-request-id"),
        )
        await db.commit()
        return {"ok": True, "id": asset_id}

    await db.delete(asset)
    await record_audit_event(
        db,
        event_type="media_asset_deleted",
        actor_id=admin.id,
        target_type="media_asset",
        target_id=asset_id,
        new={"object_key": object_key},
        request_id=request.headers.get("x-request-id"),
    )
    await db.commit()
    return {"ok": True, "id": asset_id}


@router.post("/{asset_id}/enhance", response_model=MediaAssetOut, status_code=202)
async def enhance_media_asset(
    asset_id: int,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> MediaAssetOut:
    asset = (
        await db.execute(
            select(MediaAsset)
            .where(MediaAsset.id == asset_id, MediaAsset.status == "active")
            .with_for_update()
        )
    ).scalar_one_or_none()
    if not asset:
        raise HTTPException(status_code=404, detail="Media asset not found")

    values = await get_values(db)
    model = str(values.get("image_enhancement_model", settings.gemini_model))
    api_key = (
        await get_gemini_api_key(db)
        if supports_batch_image(model)
        else await get_image_provider_api_key(db, model)
    )
    if not values.get("image_enhancement_enabled") or not image_provider_auth_configured(
        model, api_key
    ):
        raise HTTPException(
            status_code=400, detail="AI image enhancement is not enabled or configured"
        )

    if asset.enhancement_status in {"queued", "processing", "provider_pending"}:
        return _format_media_out(asset)

    try:
        queued_job_id = await enqueue_media_asset(
            db,
            asset,
            model=model,
            requested_by=admin.id,
            execution_values=values,
        )
    except ImageEnhancementError as error:
        if str(error) == "IMAGE_DISPATCH_UNCERTAIN":
            raise HTTPException(status_code=409, detail=str(error)) from error
        raise
    # enqueue_media_asset() flushes the server-managed updated_at column. An
    # async SQLAlchemy flush can expire that attribute, so refresh the row
    # explicitly before formatting the response instead of allowing Pydantic
    # serialization to trigger implicit I/O and MissingGreenlet.
    await db.refresh(asset)
    response = _format_media_out(asset, job_id=queued_job_id)
    enhancement_status = asset.enhancement_status
    await record_audit_event(
        db,
        event_type="media_asset_enhanced",
        actor_id=admin.id,
        target_type="media_asset",
        target_id=asset_id,
        new={"enhancement_status": enhancement_status},
        request_id=request.headers.get("x-request-id"),
    )
    await db.commit()
    return response


@router.post("/{asset_id}/enhance/apply", response_model=MediaAssetOut)
async def review_media_enhancement(
    asset_id: int,
    body: MediaEnhanceReviewRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> MediaAssetOut:
    asset = (
        await db.execute(
            select(MediaAsset)
            .where(MediaAsset.id == asset_id, MediaAsset.status == "active")
            .with_for_update()
        )
    ).scalar_one_or_none()
    if not asset:
        raise HTTPException(status_code=404, detail="Media asset not found")

    if body.generation is not None and int(asset.generation or 1) != body.generation:
        raise HTTPException(status_code=409, detail="MEDIA_ENHANCEMENT_GENERATION_CHANGED")
    if body.job_id is not None:
        reviewed_job = (
            await db.execute(
                select(MediaAssetJob)
                .where(
                    MediaAssetJob.id == body.job_id,
                    MediaAssetJob.media_asset_id == asset_id,
                    MediaAssetJob.generation == int(asset.generation or 1),
                    MediaAssetJob.status == "completed",
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        if reviewed_job is None:
            raise HTTPException(status_code=409, detail="MEDIA_ENHANCEMENT_JOB_CHANGED")

    if body.decision == "approve":
        candidate_url = asset.candidate_url or (
            asset.enhanced_url if asset.enhancement_status == "ready" else None
        )
        if asset.enhancement_status not in {"ready", "approved"} or not candidate_url:
            raise HTTPException(status_code=409, detail="MEDIA_ENHANCEMENT_NOT_READY")
        previous_approved = asset.approved_url or (
            asset.enhanced_url if asset.enhancement_status == "approved" else None
        )
        asset.approved_url = candidate_url
        asset.enhanced_url = asset.approved_url
        asset.candidate_url = None
        asset.enhancement_status = "approved"
        if previous_approved and previous_approved != asset.approved_url:
            previous_usage = await _get_usage_counts(db, [previous_approved])
            if previous_usage.get(previous_approved, 0) == 0:
                await enqueue_derived_asset_cleanup(db, previous_approved)
    else:
        # Discard enhanced candidate
        candidate_url = asset.candidate_url or (
            asset.enhanced_url if asset.enhancement_status == "ready" else None
        )
        if candidate_url:
            await enqueue_derived_asset_cleanup(db, candidate_url)
            asset.candidate_url = None
            if asset.enhancement_status == "ready":
                asset.enhanced_url = asset.approved_url
        if asset.enhancement_status not in {"ready", "approved", "failed"}:
            raise HTTPException(status_code=409, detail="MEDIA_ENHANCEMENT_NOT_READY")
        asset.enhancement_status = "not_started"
        asset.enhancement_error = None

    # Snapshot the response before committing. Production sessions expire ORM
    # attributes on commit, and formatting afterward would perform implicit
    # async I/O outside greenlet context even though the decision was saved.
    response = _format_media_out(asset)
    await record_audit_event(
        db,
        event_type=f"media_asset_enhancement_{body.decision}",
        actor_id=admin.id,
        target_type="media_asset",
        target_id=asset_id,
        new={"decision": body.decision},
        request_id=request.headers.get("x-request-id"),
    )
    await db.commit()
    return response


class MediaSyncResponse(BaseModel):
    ok: bool = True
    syncedCount: int
    skippedCount: int
    totalMediaCount: int


def _catalog_owned_object_key(url: str) -> str | None:
    public_base = urlparse(settings.rustfs_public_url.rstrip("/"))
    source = urlparse(url)
    prefix = public_base.path.rstrip("/") + "/"
    if (
        source.scheme != public_base.scheme
        or source.netloc != public_base.netloc
        or source.query
        or source.fragment
        or not source.path.startswith(prefix)
    ):
        return None
    key = source.path[len(prefix) :]
    return storage_object_key_from_url(key, object_kind="original") or storage_object_key_from_url(
        key
    )


@router.post("/sync", response_model=MediaSyncResponse)
async def sync_catalog_media(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> MediaSyncResponse:
    """Sync catalog product images into the media library."""
    stmt = (
        select(ProductImage, Product, ProductImageEnhancement)
        .join(Product, ProductImage.product_id == Product.id)
        .outerjoin(
            ProductImageEnhancement, ProductImage.id == ProductImageEnhancement.product_image_id
        )
        .order_by(Product.id, ProductImage.position)
    )
    result = await db.execute(stmt)
    rows = result.all()

    standalone_products = (
        (await db.execute(select(Product).where(Product.image_url.is_not(None)))).scalars().all()
    )
    source_urls = {
        url
        for url in [
            *((image.url or "").strip() for image, _product, _enhancement in rows),
            *((product.image_url or "").strip() for product in standalone_products),
        ]
        if url
    }
    existing_urls = set()
    if source_urls:
        existing_urls = set(
            (
                await db.execute(
                    select(MediaAsset.public_url).where(MediaAsset.public_url.in_(source_urls))
                )
            )
            .scalars()
            .all()
        )

    synced_count = 0
    skipped_count = 0

    for image, product, enhancement in rows:
        url = (image.url or "").strip()
        if not url:
            continue

        if url in existing_urls:
            skipped_count += 1
            continue

        parsed = urlparse(url)
        path_part = parsed.path.strip("/")
        if "products/" in path_part:
            obj_key = path_part[path_part.find("products/") :]
            filename = os.path.basename(path_part)
        else:
            url_hash = hashlib.sha256(url.encode()).hexdigest()[:12]
            filename = f"{product.sku.lower()}-{image.position + 1}.jpg"
            obj_key = f"catalog/{product.sku.lower()}-{url_hash}.jpg"
        obj_key = _catalog_owned_object_key(url) or obj_key

        enhanced_url = None
        enhancement_status = "not_started"
        if enhancement and enhancement.status == "approved" and enhancement.optimized_url:
            enhanced_url = enhancement.optimized_url
            enhancement_status = "approved"
        elif enhancement and enhancement.status == "failed":
            enhancement_status = "failed"

        asset = MediaAsset(
            actor_user_id=admin.id,
            filename=filename,
            object_key=obj_key,
            public_url=url,
            mime_type="image/jpeg",
            size_bytes=150000,
            width=1200,
            height=1200,
            title=f"{product.name} ({product.sku})",
            alt_text=product.name,
            status="active",
            enhanced_url=enhanced_url,
            approved_url=enhanced_url,
            enhancement_status=enhancement_status,
        )
        db.add(asset)
        existing_urls.add(url)
        synced_count += 1

    for product in standalone_products:
        url = (product.image_url or "").strip()
        if not url:
            continue

        if url in existing_urls:
            skipped_count += 1
            continue

        parsed = urlparse(url)
        path_part = parsed.path.strip("/")
        url_hash = hashlib.sha256(url.encode()).hexdigest()[:12]
        filename = f"{product.sku.lower()}-main.jpg"
        obj_key = f"catalog/{product.sku.lower()}-{url_hash}.jpg"
        obj_key = _catalog_owned_object_key(url) or obj_key

        asset = MediaAsset(
            actor_user_id=admin.id,
            filename=filename,
            object_key=obj_key,
            public_url=url,
            mime_type="image/jpeg",
            size_bytes=150000,
            width=1200,
            height=1200,
            title=f"{product.name} ({product.sku})",
            alt_text=product.name,
            status="active",
            enhanced_url=None,
            approved_url=None,
            enhancement_status="not_started",
        )
        db.add(asset)
        existing_urls.add(url)
        synced_count += 1

    await db.commit()
    total_count = (
        await db.scalar(select(func.count(MediaAsset.id)).where(MediaAsset.status == "active")) or 0
    )
    return MediaSyncResponse(
        ok=True,
        syncedCount=synced_count,
        skippedCount=skipped_count,
        totalMediaCount=total_count,
    )

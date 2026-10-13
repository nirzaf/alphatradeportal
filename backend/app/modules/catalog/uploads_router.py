"""Validated, administrator-owned staging for product images."""

from __future__ import annotations

import io
import uuid
import warnings
from datetime import datetime, timedelta, timezone
from typing import Annotated

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.modules.catalog.models import StagedProductUpload
from app.modules.catalog.transactions import get_catalog_db
from app.modules.catalog.uploads import release_pending_uploads
from app.platform.auth.access import require_catalog_manager
from app.platform.auth.identity import AuthenticatedUser
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.observability.observability import log_event
from app.platform.settings.config import settings
from app.platform.storage.object_storage import get_s3_client

try:
    from pillow_heif.as_plugin import register_heif_opener

    register_heif_opener()
except Exception:
    pass

router = APIRouter(prefix="/api/v1/admin/upload", tags=["uploads"])

ALLOWED_FORMATS = {
    "JPEG": ("jpg", "image/jpeg"),
    "PNG": ("png", "image/png"),
    "WEBP": ("webp", "image/webp"),
    "AVIF": ("avif", "image/avif"),
}
MAX_SIZE = 5 * 1024 * 1024
# Files are consumed and uploaded sequentially, bounding resident payload memory
# to one 5 MB file. The aggregate cap additionally bounds request work and wire
# size below the 60 MB theoretical maximum for twelve files.
MAX_AGGREGATE_SIZE = 40 * 1024 * 1024
MAX_PRODUCT_IMAGES = 12
READ_CHUNK_SIZE = 64 * 1024


class StagedUploadOut(BaseModel):
    id: str
    url: str
    mimeType: str
    size: int


class UploadResponse(BaseModel):
    ok: bool = True
    url: str | None = None
    urls: list[str]
    uploads: list[StagedUploadOut]


class ReleaseUploadsRequest(BaseModel):
    upload_ids: list[str] = Field(min_length=1, max_length=12)


_get_s3_client = get_s3_client


async def _read_limited(file: UploadFile, *, maximum_bytes: int = MAX_SIZE) -> bytes:
    content = bytearray()
    while chunk := await file.read(READ_CHUNK_SIZE):
        content.extend(chunk)
        if len(content) > min(MAX_SIZE, maximum_bytes):
            raise HTTPException(status_code=413, detail="UPLOAD_SIZE_EXCEEDED")
    if not content:
        raise HTTPException(status_code=400, detail="UPLOAD_IMAGE_INVALID")
    return bytes(content)


def _detect_image(content: bytes, declared_mime_type: str | None) -> tuple[str, str]:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as image:
                detected_format = (image.format or "").upper()
                if detected_format not in ALLOWED_FORMATS:
                    raise HTTPException(status_code=400, detail="UPLOAD_TYPE_REJECTED")
                normalized_declared = (declared_mime_type or "").split(";", 1)[0].strip().lower()
                if (
                    normalized_declared.startswith("image/")
                    and normalized_declared != ALLOWED_FORMATS[detected_format][1]
                ):
                    raise HTTPException(status_code=400, detail="UPLOAD_TYPE_REJECTED")
                width, height = image.size
                if (
                    width < settings.min_image_dimension_px
                    or height < settings.min_image_dimension_px
                    or width > settings.max_image_dimension_px
                    or height > settings.max_image_dimension_px
                    or getattr(image, "n_frames", 1) > 16
                ):
                    raise ValueError("UPLOAD_IMAGE_INVALID")
                image.verify()
            # verify() checks structure without decoding pixels. Reopen and
            # decode to reject truncated or malformed payloads completely.
            with Image.open(io.BytesIO(content)) as image:
                image.load()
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
    extension, detected_mime_type = ALLOWED_FORMATS[detected_format]
    normalized_declared_type = (declared_mime_type or "").split(";", 1)[0].strip().lower()
    declared_specific_image_type = normalized_declared_type.startswith("image/")
    if declared_specific_image_type and normalized_declared_type != detected_mime_type:
        raise HTTPException(status_code=400, detail="UPLOAD_TYPE_REJECTED")
    dimensions_outside_limits = (
        width < settings.min_image_dimension_px
        or height < settings.min_image_dimension_px
        or width > settings.max_image_dimension_px
        or height > settings.max_image_dimension_px
    )
    if dimensions_outside_limits:
        raise HTTPException(status_code=400, detail="UPLOAD_IMAGE_INVALID")
    return extension, detected_mime_type


async def _stage_image(
    file: UploadFile,
    admin: AuthenticatedUser,
    db: AsyncSession,
    *,
    maximum_bytes: int = MAX_SIZE,
) -> StagedProductUpload:
    content = await _read_limited(file, maximum_bytes=maximum_bytes)
    extension, mime_type = await run_in_threadpool(_detect_image, content, file.content_type)
    upload_id = str(uuid.uuid4())
    object_key = f"products/staged/{admin.id}/{upload_id}.{extension}"

    public_url = f"{settings.rustfs_public_url.rstrip('/')}/{object_key}"
    upload = StagedProductUpload(
        id=upload_id,
        actor_user_id=admin.id,
        object_key=object_key,
        public_url=public_url,
        mime_type=mime_type,
        detected_format=extension,
        size_bytes=len(content),
        status="pending",
        expires_at=datetime.now(timezone.utc) + timedelta(hours=settings.product_upload_ttl_hours),
    )
    db.add(upload)
    # Register the object intent durably before touching storage. If upload or
    # response handling fails (including cancellation/process death), the TTL
    # sweep can discover this key. A failed DB commit must create no S3 object.
    await db.flush()
    await db.commit()
    try:
        await run_in_threadpool(
            _get_s3_client().put_object,
            Bucket=settings.rustfs_bucket,
            Key=object_key,
            Body=content,
            ContentType=mime_type,
            CacheControl="public, max-age=31536000, immutable",
        )
    except (BotoCoreError, ClientError) as error:
        await release_pending_uploads(db, admin.id, [upload_id])
        await db.commit()
        raise HTTPException(status_code=502, detail="UPLOAD_STORAGE_FAILED") from error

    return upload


@router.post("/product-image", response_model=UploadResponse)
async def upload_product_image(
    file: Annotated[UploadFile, File()],
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> UploadResponse:
    request_id = request.headers.get("x-request-id")
    log_event(
        action="product.image.upload_started",
        status=200,
        level="INFO",
        status_code=200,
        message="Uploading single product image",
        component="uploads",
        actor_user_id=admin.id,
        filename=file.filename,
        declared_content_type=file.content_type,
        request_id=request_id,
    )
    upload = await _stage_image(file, admin, db)
    uploaded_url: str | None = None
    try:
        # Persist the lifecycle record before any later audit/response failure.
        # This guarantees the expiry worker can always discover the object.
        await db.commit()
    except HTTPException:
        raise
    except Exception as error:
        uploaded_url = upload.public_url
        await db.rollback()
        log_event(
            action="product.image.upload_failed",
            status=500,
            level="ERROR",
            status_code=500,
            message="Product image upload failed",
            component="uploads",
            actor_user_id=admin.id,
            filename=file.filename,
            declared_content_type=file.content_type,
            staged_upload_id=upload.id,
            public_url=uploaded_url,
            error_type=type(error).__name__,
            request_id=request_id,
        )
        raise
    log_event(
        action="product.image.upload_completed",
        status=200,
        level="INFO",
        status_code=200,
        message="Product image uploaded",
        component="uploads",
        actor_user_id=admin.id,
        staged_upload_id=upload.id,
        request_id=request_id,
    )
    await record_audit_event(
        db,
        event_type="product_image_staged",
        actor_id=admin.id,
        target_type="product_upload",
        target_id=upload.id,
        new={
            "count": 1,
            "keys": [upload.object_key],
            "size": upload.size_bytes,
            "mime_type": upload.mime_type,
        },
        request_id=request_id,
    )
    item = StagedUploadOut(
        id=upload.id, url=upload.public_url, mimeType=upload.mime_type, size=upload.size_bytes
    )
    return UploadResponse(url=upload.public_url, urls=[upload.public_url], uploads=[item])


@router.post("/product-images", response_model=UploadResponse)
async def upload_product_images(
    files: Annotated[list[UploadFile], File(min_length=1, max_length=MAX_PRODUCT_IMAGES)],
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> UploadResponse:
    request_id = request.headers.get("x-request-id")
    log_event(
        action="product.image.upload_started",
        status=200,
        level="INFO",
        status_code=200,
        message="Uploading multiple product images",
        component="uploads",
        actor_user_id=admin.id,
        file_count=len(files),
        request_id=request_id,
    )
    if len(files) > MAX_PRODUCT_IMAGES:
        raise HTTPException(status_code=422, detail="UPLOAD_COUNT_EXCEEDED")
    uploads: list[StagedProductUpload] = []
    aggregate_size = 0
    try:
        for file in files:
            remaining_bytes = MAX_AGGREGATE_SIZE - aggregate_size
            if remaining_bytes <= 0:
                raise HTTPException(status_code=413, detail="UPLOAD_SIZE_EXCEEDED")
            upload = await _stage_image(file, admin, db, maximum_bytes=remaining_bytes)
            uploads.append(upload)
            aggregate_size += upload.size_bytes
        await db.commit()
    except HTTPException:
        await db.rollback()
        await release_pending_uploads(db, admin.id, [upload.id for upload in uploads])
        try:
            await db.commit()
        except Exception:
            await db.rollback()
        raise
    except Exception as error:
        log_event(
            action="product.image.upload_failed",
            status=500,
            level="ERROR",
            status_code=500,
            message="Product images upload failed",
            component="uploads",
            actor_user_id=admin.id,
            file_count=len(files),
            error_type=type(error).__name__,
            request_id=request_id,
        )
        await db.rollback()
        await release_pending_uploads(db, admin.id, [upload.id for upload in uploads])
        # Keep records for objects whose compensating delete failed so the
        # PostgreSQL-backed expiry worker can retry them later.
        try:
            await db.commit()
        except Exception:
            await db.rollback()
        raise
    log_event(
        action="product.image.upload_completed",
        status=200,
        level="INFO",
        status_code=200,
        message="Product images uploaded",
        component="uploads",
        actor_user_id=admin.id,
        count=len(uploads),
        request_id=request_id,
    )
    await record_audit_event(
        db,
        event_type="product_images_staged",
        actor_id=admin.id,
        target_type="product_upload",
        new={"count": len(uploads), "keys": [upload.object_key for upload in uploads]},
        request_id=request_id,
    )
    items = [
        StagedUploadOut(
            id=item.id, url=item.public_url, mimeType=item.mime_type, size=item.size_bytes
        )
        for item in uploads
    ]
    return UploadResponse(urls=[item.url for item in items], uploads=items)


@router.post("/product-images/release")
async def release_product_images(
    body: ReleaseUploadsRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_catalog_db, scope="function")],
    admin: Annotated[AuthenticatedUser, Depends(require_catalog_manager)],
) -> dict[str, int | bool]:
    request_id = request.headers.get("x-request-id")
    log_event(
        action="product.image.upload_release_started",
        status=200,
        level="INFO",
        status_code=200,
        message="Releasing staged product uploads",
        component="uploads",
        actor_user_id=admin.id,
        request_id=request_id,
        count=len(body.upload_ids),
    )
    released = await release_pending_uploads(db, admin.id, body.upload_ids)
    log_event(
        action="product.image.upload_released",
        status=200,
        level="INFO",
        status_code=200,
        message="Staged product uploads released",
        component="uploads",
        actor_user_id=admin.id,
        request_id=request_id,
        released=released,
    )
    await record_audit_event(
        db,
        event_type="product_images_released",
        actor_id=admin.id,
        target_type="product_upload",
        new={"count": released},
        request_id=request_id,
    )
    return {"ok": True, "released": released}

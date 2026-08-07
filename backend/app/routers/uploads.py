"""Product image upload to RustFS (S3-compatible object storage).

Admin uploads image → Backend validates (5MB, JPEG/PNG/WebP) → Backend uploads to RustFS → Backend returns public URL.
"""
import uuid
from typing import Annotated

import boto3
from botocore.exceptions import ClientError
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool

from app.config import settings
from app.models.user import User
from app.security.permissions import require_role

router = APIRouter(prefix="/api/admin/upload", tags=["uploads"])

ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp"}
MAX_SIZE = 5 * 1024 * 1024  # 5MB
MAX_PRODUCT_IMAGES = 12


def _get_s3_client():
    return boto3.client(
        "s3",
        endpoint_url=settings.rustfs_endpoint,
        aws_access_key_id=settings.rustfs_access_key,
        aws_secret_access_key=settings.rustfs_secret_key,
    )


async def _upload_image(file: UploadFile) -> str:
    if file.content_type not in ALLOWED_TYPES:
        raise HTTPException(
            status_code=400,
            detail="Invalid file type. Only JPEG, PNG, WebP allowed.",
        )

    # Read and validate size
    content = await file.read()
    if len(content) > MAX_SIZE:
        raise HTTPException(
            status_code=400,
            detail="File too large. Maximum 5MB allowed.",
        )

    extension_by_type = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
    ext = extension_by_type[file.content_type]
    key = f"products/{uuid.uuid4()}.{ext}"

    # Upload to RustFS
    s3 = _get_s3_client()
    try:
        await run_in_threadpool(
            s3.put_object,
            Bucket=settings.rustfs_bucket,
            Key=key,
            Body=content,
            ContentType=file.content_type,
        )
    except ClientError as error:
        raise HTTPException(status_code=502, detail="Object storage upload failed") from error

    return f"{settings.rustfs_public_url}/{key}"


@router.post("/product-image")
async def upload_product_image(
    file: Annotated[UploadFile, File(...)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, str | bool]:
    public_url = await _upload_image(file)
    return {"ok": True, "url": public_url}


@router.post("/product-images")
async def upload_product_images(
    files: Annotated[list[UploadFile], File(min_length=1, max_length=MAX_PRODUCT_IMAGES)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, bool | list[str]]:
    urls = []
    for file in files:
        urls.append(await _upload_image(file))
    return {"ok": True, "urls": urls}

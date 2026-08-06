"""Product image upload to RustFS (S3-compatible object storage).

Admin uploads image → Backend validates (5MB, JPEG/PNG/WebP) → Backend uploads to RustFS → Backend returns public URL.
"""
import uuid
from typing import Annotated

import boto3
from botocore.exceptions import ClientError
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from app.config import settings
from app.models.user import User
from app.security.permissions import require_role

router = APIRouter(prefix="/api/admin/upload", tags=["uploads"])

ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp"}
MAX_SIZE = 5 * 1024 * 1024  # 5MB


def _get_s3_client():
    return boto3.client(
        "s3",
        endpoint_url=settings.rustfs_endpoint,
        aws_access_key_id=settings.rustfs_access_key,
        aws_secret_access_key=settings.rustfs_secret_key,
    )


@router.post("/product-image")
async def upload_product_image(
    file: Annotated[UploadFile, File(...)],
    _admin: Annotated[User, Depends(require_role("admin"))],
) -> dict[str, str | bool]:
    # Validate content type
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

    # Generate unique key
    ext = file.filename.rsplit(".", 1)[-1] if file.filename and "." in file.filename else "jpg"
    key = f"products/{uuid.uuid4()}.{ext}"

    # Upload to RustFS
    s3 = _get_s3_client()
    try:
        s3.put_object(
            Bucket=settings.rustfs_bucket,
            Key=key,
            Body=content,
            ContentType=file.content_type,
        )
    except ClientError as e:
        raise HTTPException(status_code=500, detail=f"Upload failed: {e}")

    public_url = f"{settings.rustfs_public_url}/{key}"
    return {"ok": True, "url": public_url}

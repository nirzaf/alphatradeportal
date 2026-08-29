import io
from datetime import datetime, timedelta, timezone

import pytest
from app.modules.catalog import uploads as product_uploads
from app.modules.catalog import uploads_router as uploads
from app.modules.catalog.models import Product, StagedProductUpload
from fastapi import HTTPException
from PIL import Image
from starlette.datastructures import Headers, UploadFile

from .conftest import FakeResult, FakeSession, make_user


def image_bytes(image_format: str = "PNG", size: tuple[int, int] = (256, 256)) -> bytes:
    stream = io.BytesIO()
    Image.new("RGB", size, "white").save(stream, format=image_format)
    return stream.getvalue()


def upload_file(content: bytes, content_type: str = "image/png") -> UploadFile:
    return UploadFile(
        file=io.BytesIO(content),
        filename="product.png",
        headers=Headers({"content-type": content_type}),
    )


@pytest.mark.asyncio
async def test_stage_image_rejects_content_that_disagrees_with_supplied_image_mime(monkeypatch):
    put_calls = []

    class S3:
        def put_object(self, **kwargs):
            put_calls.append(kwargs)

    monkeypatch.setattr(uploads, "_get_s3_client", lambda: S3())
    with pytest.raises(HTTPException, match="UPLOAD_TYPE_REJECTED"):
        await uploads._stage_image(
            upload_file(image_bytes("PNG"), "image/jpeg"),
            make_user(role="admin"),
            FakeSession([]),
        )
    assert put_calls == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("image_format", "extension", "mime_type"),
    [
        ("JPEG", ".jpg", "image/jpeg"),
        ("PNG", ".png", "image/png"),
        ("WEBP", ".webp", "image/webp"),
        ("AVIF", ".avif", "image/avif"),
    ],
)
async def test_stage_image_supports_only_approved_decoded_formats(
    monkeypatch, image_format, extension, mime_type
):
    class S3:
        def put_object(self, **_kwargs):
            return None

    monkeypatch.setattr(uploads, "_get_s3_client", lambda: S3())
    staged = await uploads._stage_image(
        upload_file(image_bytes(image_format), "application/octet-stream"),
        make_user(role="admin"),
        FakeSession([]),
    )
    assert staged.object_key.endswith(extension)
    assert staged.mime_type == mime_type


@pytest.mark.asyncio
@pytest.mark.parametrize("size", [(199, 256), (256, 199), (6001, 256), (256, 6001)])
async def test_stage_image_rejects_dimensions_outside_configured_limits(monkeypatch, size):
    class S3:
        def put_object(self, **_kwargs):
            raise AssertionError("invalid dimensions must be rejected before storage")

    monkeypatch.setattr(uploads, "_get_s3_client", lambda: S3())
    with pytest.raises(HTTPException, match="UPLOAD_IMAGE_INVALID"):
        await uploads._stage_image(
            upload_file(image_bytes(size=size)),
            make_user(role="admin"),
            FakeSession([]),
        )


@pytest.mark.asyncio
async def test_read_limited_enforces_remaining_aggregate_budget():
    with pytest.raises(HTTPException, match="UPLOAD_SIZE_EXCEEDED"):
        await uploads._read_limited(upload_file(b"12345"), maximum_bytes=4)


@pytest.mark.asyncio
async def test_stage_image_deletes_object_when_database_staging_fails(monkeypatch):
    deleted_keys = []

    class S3:
        def put_object(self, **_kwargs):
            return None

    class FailingFlushSession(FakeSession):
        async def flush(self):
            raise RuntimeError("database unavailable")

    async def delete(key):
        deleted_keys.append(key)
        return True

    monkeypatch.setattr(uploads, "_get_s3_client", lambda: S3())
    monkeypatch.setattr(uploads, "delete_object", delete)
    with pytest.raises(RuntimeError, match="database unavailable"):
        await uploads._stage_image(
            upload_file(image_bytes()),
            make_user(role="admin"),
            FailingFlushSession([]),
        )
    assert len(deleted_keys) == 1
    assert "/staged/" in deleted_keys[0]


@pytest.mark.asyncio
async def test_stage_image_rejects_empty_corrupt_and_oversized_content():
    for content, expected in [
        (b"", "UPLOAD_IMAGE_INVALID"),
        (b"not-an-image", "UPLOAD_IMAGE_INVALID"),
        (b"x" * (uploads.MAX_SIZE + 1), "UPLOAD_SIZE_EXCEEDED"),
    ]:
        with pytest.raises(HTTPException, match=expected):
            await uploads._stage_image(
                upload_file(content), make_user(role="admin"), FakeSession([])
            )


@pytest.mark.asyncio
async def test_bulk_upload_rejects_more_than_twelve_files_before_storage():
    with pytest.raises(HTTPException, match="UPLOAD_COUNT_EXCEEDED"):
        await uploads.upload_product_images(
            [upload_file(image_bytes()) for _ in range(13)],
            type("Request", (), {"headers": {}})(),
            FakeSession([]),
            make_user(role="admin"),
        )


@pytest.mark.asyncio
async def test_bulk_upload_writes_one_audit_event_with_count_and_object_keys(monkeypatch):
    class S3:
        def put_object(self, **_kwargs):
            return None

    recorded = []

    async def record_event(_db, **event):
        recorded.append(event)

    monkeypatch.setattr(uploads, "_get_s3_client", lambda: S3())
    monkeypatch.setattr(uploads, "record_audit_event", record_event)
    response = await uploads.upload_product_images(
        [upload_file(image_bytes()), upload_file(image_bytes("JPEG"), "image/jpeg")],
        type("Request", (), {"headers": {"x-request-id": "request-1"}})(),
        FakeSession([]),
        make_user(role="admin"),
    )

    assert len(response.uploads) == 2
    assert len(recorded) == 1
    assert recorded[0]["actor_id"] is not None
    assert recorded[0]["new"]["count"] == 2
    audited_upload_ids = [
        key.rsplit("/", 1)[-1].split(".", 1)[0] for key in recorded[0]["new"]["keys"]
    ]
    assert audited_upload_ids == [upload.id for upload in response.uploads]


@pytest.mark.asyncio
async def test_claim_uploads_enforces_owner_and_claims_in_order():
    product = Product(id=9, sku="SKU", name="Name", category="Cat", pack="case", price=1, stock=0)
    now = datetime.now(timezone.utc)
    records = [
        StagedProductUpload(
            id="a",
            actor_user_id=1,
            object_key="a",
            public_url="https://cdn/a",
            mime_type="image/png",
            detected_format="png",
            size_bytes=1,
            status="pending",
            expires_at=now + timedelta(hours=1),
        ),
        StagedProductUpload(
            id="b",
            actor_user_id=1,
            object_key="b",
            public_url="https://cdn/b",
            mime_type="image/png",
            detected_format="png",
            size_bytes=1,
            status="pending",
            expires_at=now + timedelta(hours=1),
        ),
    ]
    urls = await product_uploads.claim_uploads(
        FakeSession([FakeResult(rows=records)]),
        actor_user_id=1,
        product=product,
        upload_ids=["b", "a"],
    )
    assert urls == ["https://cdn/b", "https://cdn/a"]
    assert all(record.status == "claimed" and record.product_id == 9 for record in records)

    with pytest.raises(HTTPException, match="INVALID_PRODUCT_UPLOAD"):
        await product_uploads.claim_uploads(
            FakeSession([FakeResult(rows=[])]), actor_user_id=2, product=product, upload_ids=["a"]
        )

    expired = records[0]
    expired.expires_at = now - timedelta(minutes=1)
    with pytest.raises(HTTPException, match="EXPIRED_UPLOAD"):
        await product_uploads.claim_uploads(
            FakeSession([FakeResult(rows=[expired])]),
            actor_user_id=1,
            product=product,
            upload_ids=["a"],
        )

    assert (
        await product_uploads.claim_uploads(
            FakeSession([]), actor_user_id=1, product=product, upload_ids=[]
        )
        == []
    )


@pytest.mark.asyncio
async def test_release_and_expiry_cleanup_only_delete_after_storage_success(monkeypatch):
    now = datetime.now(timezone.utc)
    record = StagedProductUpload(
        id="a",
        actor_user_id=1,
        object_key="a",
        public_url="u",
        mime_type="image/png",
        detected_format="png",
        size_bytes=1,
        status="pending",
        expires_at=now - timedelta(hours=1),
    )
    monkeypatch.setattr(
        product_uploads, "delete_object", lambda _key, **_kwargs: _async_value(True)
    )
    release_session = FakeSession([FakeResult(rows=[record])])
    assert await product_uploads.release_pending_uploads(release_session, 1, ["a"]) == 1
    assert release_session.deleted == [record]

    cleanup_session = FakeSession([FakeResult(rows=[record])])
    assert await product_uploads.cleanup_expired_uploads(cleanup_session) == 1

    assert await product_uploads.release_pending_uploads(FakeSession([]), 1, []) == 0

    monkeypatch.setattr(
        product_uploads, "delete_object", lambda _key, **_kwargs: _async_value(False)
    )
    failed_release_session = FakeSession([FakeResult(rows=[record])])
    assert await product_uploads.release_pending_uploads(failed_release_session, 1, ["a"]) == 0
    assert failed_release_session.deleted == []
    failed_cleanup_session = FakeSession([FakeResult(rows=[record])])
    assert await product_uploads.cleanup_expired_uploads(failed_cleanup_session) == 0
    assert failed_cleanup_session.deleted == []


@pytest.mark.asyncio
async def test_delete_object_reports_storage_success_and_provider_failure(monkeypatch):
    class SuccessfulStorage:
        def delete_object(self, **_kwargs):
            return None

    class FailingStorage:
        def delete_object(self, **_kwargs):
            from botocore.exceptions import ClientError

            raise ClientError({"Error": {"Code": "500", "Message": "failed"}}, "DeleteObject")

    monkeypatch.setattr(
        "app.platform.storage.object_storage.get_s3_client", lambda: SuccessfulStorage()
    )
    assert await product_uploads.delete_object("products/success.png") is True
    monkeypatch.setattr(
        "app.platform.storage.object_storage.get_s3_client", lambda: FailingStorage()
    )
    assert await product_uploads.delete_object("products/failure.png") is False


@pytest.mark.asyncio
async def test_bulk_upload_compensates_a_partial_storage_failure(monkeypatch):
    deleted_keys = []
    call_count = 0

    class S3:
        def put_object(self, **_kwargs):
            nonlocal call_count
            call_count += 1
            if call_count == 2:
                from botocore.exceptions import ClientError

                raise ClientError({"Error": {"Code": "500", "Message": "failed"}}, "PutObject")

    async def delete(key):
        deleted_keys.append(key)
        return True

    monkeypatch.setattr(uploads, "_get_s3_client", lambda: S3())
    monkeypatch.setattr(uploads, "delete_object", delete)
    session = FakeSession([])
    with pytest.raises(HTTPException, match="UPLOAD_STORAGE_FAILED"):
        await uploads.upload_product_images(
            [upload_file(image_bytes()), upload_file(image_bytes())],
            type("Request", (), {"headers": {}})(),
            session,
            make_user(role="admin"),
        )
    assert len(deleted_keys) == 1
    assert len(session.deleted) == 1


@pytest.mark.asyncio
async def test_partial_upload_keeps_failed_compensation_for_expiry_cleanup(monkeypatch):
    call_count = 0

    class S3:
        def put_object(self, **_kwargs):
            nonlocal call_count
            call_count += 1
            if call_count == 2:
                from botocore.exceptions import ClientError

                raise ClientError({"Error": {"Code": "500", "Message": "failed"}}, "PutObject")

    async def cannot_delete(_key):
        return False

    monkeypatch.setattr(uploads, "_get_s3_client", lambda: S3())
    monkeypatch.setattr(uploads, "delete_object", cannot_delete)
    session = FakeSession([])
    with pytest.raises(HTTPException, match="UPLOAD_STORAGE_FAILED"):
        await uploads.upload_product_images(
            [upload_file(image_bytes()), upload_file(image_bytes())],
            type("Request", (), {"headers": {}})(),
            session,
            make_user(role="admin"),
        )
    assert len(session.added) == 1
    assert session.deleted == []


async def _async_value(value):
    return value

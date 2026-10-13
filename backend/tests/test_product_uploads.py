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
async def test_stage_image_does_not_write_storage_when_database_intent_fails(monkeypatch):
    puts = []

    class S3:
        def put_object(self, **kwargs):
            puts.append(kwargs)

    class FailingSession(FakeSession):
        async def commit(self):
            raise RuntimeError("database unavailable")

    monkeypatch.setattr(uploads, "_get_s3_client", lambda: S3())
    with pytest.raises(RuntimeError, match="database unavailable"):
        await uploads._stage_image(
            upload_file(image_bytes()), make_user(role="admin"), FailingSession([])
        )
    assert puts == []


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
    expired.status = "pending"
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
async def test_release_and_expiry_queue_cleanup_without_deleting_storage(monkeypatch):
    now = datetime.now(timezone.utc)
    record = StagedProductUpload(
        id="a",
        actor_user_id=1,
        object_key="products/staged/1/a.png",
        public_url="u",
        mime_type="image/png",
        detected_format="png",
        size_bytes=1,
        status="pending",
        expires_at=now - timedelta(hours=1),
    )
    queued = []

    async def enqueue(_db, key, **kwargs):
        queued.append(key)
        return True

    async def referenced(*args, **kwargs):
        return False

    async def forbidden(*args, **kwargs):
        raise AssertionError("bytes must only be deleted by cleanup worker")

    monkeypatch.setattr(product_uploads, "enqueue_storage_object_cleanup", enqueue)
    monkeypatch.setattr(product_uploads, "storage_object_is_referenced", referenced)
    monkeypatch.setattr(product_uploads, "delete_object", forbidden)
    session = FakeSession([FakeResult(rows=[record])])
    assert await product_uploads.release_pending_uploads(session, 1, ["a"]) == 1
    assert record.status == "cleanup_pending" and session.deleted == []
    record.status = "claimed"
    assert (
        await product_uploads.cleanup_expired_uploads(FakeSession([FakeResult(rows=[record])])) == 1
    )
    assert len(queued) == 2
    monkeypatch.setattr(
        product_uploads, "storage_object_is_referenced", lambda *a, **kw: _async_value(True)
    )
    record.status = "claimed"
    assert (
        await product_uploads.cleanup_expired_uploads(FakeSession([FakeResult(rows=[record])])) == 0
    )
    assert record.status == "claimed"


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
    monkeypatch.setattr(
        uploads,
        "release_pending_uploads",
        lambda _db, _actor, ids: _record_releases(deleted_keys, ids),
    )
    session = FakeSession([])
    with pytest.raises(HTTPException, match="UPLOAD_STORAGE_FAILED"):
        await uploads.upload_product_images(
            [upload_file(image_bytes()), upload_file(image_bytes())],
            type("Request", (), {"headers": {}})(),
            session,
            make_user(role="admin"),
        )
    assert len(deleted_keys) == 2
    assert session.deleted == []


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
    monkeypatch.setattr(uploads, "release_pending_uploads", lambda *a: _async_value(0))
    session = FakeSession([])
    with pytest.raises(HTTPException, match="UPLOAD_STORAGE_FAILED"):
        await uploads.upload_product_images(
            [upload_file(image_bytes()), upload_file(image_bytes())],
            type("Request", (), {"headers": {}})(),
            session,
            make_user(role="admin"),
        )
    assert len(session.added) == 2
    assert session.deleted == []


async def _async_value(value):
    return value


async def _record_releases(target, ids):
    target.extend(ids)
    return len(ids)


@pytest.mark.asyncio
async def test_stage_inspection_uses_bounded_locks_without_mutation(monkeypatch):
    monkeypatch.setattr(product_uploads, "CATALOG_LOCK_BATCH_SIZE", 2)
    records = [
        StagedProductUpload(
            id=key,
            actor_user_id=1,
            status="pending",
            expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
        )
        for key in ["a", "b", "c"]
    ]
    db = FakeSession([FakeResult(rows=records[:2]), FakeResult(rows=records[2:])])
    result = await product_uploads.inspect_uploads(
        db, actor_user_id=1, upload_ids=["c", "a", "b", "a"]
    )
    assert result == records and all(record.status == "pending" for record in result)
    batches = [
        next(value for value in statement.compile().params.values() if isinstance(value, list))
        for statement in db.statements
    ]
    assert batches == [["a", "b"], ["c"]]


@pytest.mark.asyncio
async def test_stage_expiry_is_evaluated_after_waiting_for_its_lock(monkeypatch):
    instant = datetime(2026, 10, 13, tzinfo=timezone.utc)

    class Clock:
        current = instant

        @classmethod
        def now(cls, _timezone):
            return cls.current

    record = StagedProductUpload(
        id="waited", actor_user_id=1, status="pending", expires_at=instant + timedelta(seconds=1)
    )

    class LockedSession(FakeSession):
        async def execute(self, *args, **kwargs):
            Clock.current = instant + timedelta(seconds=2)
            return await super().execute(*args, **kwargs)

    monkeypatch.setattr(product_uploads, "datetime", Clock)
    with pytest.raises(HTTPException, match="EXPIRED_UPLOAD"):
        await product_uploads.inspect_uploads(
            LockedSession([FakeResult(rows=[record])]), actor_user_id=1, upload_ids=["waited"]
        )
    assert record.status == "pending"


@pytest.mark.asyncio
async def test_preinspected_upload_is_rechecked_at_claim_time():
    record = StagedProductUpload(
        id="expired-after-preflight",
        actor_user_id=1,
        status="pending",
        expires_at=datetime.now(timezone.utc) - timedelta(seconds=1),
    )
    with pytest.raises(HTTPException, match="EXPIRED_UPLOAD"):
        await product_uploads.claim_uploads(
            FakeSession([]),
            actor_user_id=1,
            product=Product(id=1),
            upload_ids=[record.id],
            records=[record],
        )
    assert record.status == "pending"

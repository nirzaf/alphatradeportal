import io
from datetime import datetime, timezone
from unittest.mock import AsyncMock

import pytest
from app.modules.catalog.models import Product, ProductImage
from app.modules.media import router as media
from app.modules.media.public import MediaAsset
from app.modules.media.router import (
    MediaEnhanceReviewRequest,
    MediaUpdateRequest,
    _approved_media_url,
    _format_media_out,
    _inspect_image,
    _media_usage_count,
    delete_media_asset,
    enhance_media_asset,
    get_media_asset,
    list_media_assets,
    review_media_enhancement,
    update_media_asset,
    upload_media_assets,
)
from fastapi import BackgroundTasks, HTTPException, UploadFile
from PIL import Image
from starlette.requests import Request

from .conftest import FakeResult, FakeSession, make_user


class RecordingMediaSession(FakeSession):
    def __init__(self, results):
        super().__init__(results)
        self.statements = []

    async def execute(self, statement, *args, **kwargs):
        return await super().execute(statement, *args, **kwargs)


def make_valid_png_bytes(width=300, height=300) -> bytes:
    img = Image.new("RGB", (width, height), color="red")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def make_media_asset(id=1, filename="tea.png") -> MediaAsset:
    return MediaAsset(
        id=id,
        actor_user_id=1,
        filename=filename,
        object_key=f"media/1/{id}.png",
        public_url=f"http://localhost:9000/media/1/{id}.png",
        mime_type="image/png",
        size_bytes=1024,
        width=300,
        height=300,
        title="Tea Image",
        alt_text="A photo of tea",
        status="active",
        enhanced_url=None,
        enhancement_status="not_started",
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )


def test_inspect_image_valid():
    content = make_valid_png_bytes(400, 400)
    ext, mime, w, h = _inspect_image(content, "image/png")
    assert ext == "png"
    assert mime == "image/png"
    assert w == 400
    assert h == 400


@pytest.mark.parametrize(
    ("image_format", "expected_ext", "expected_mime"),
    [
        ("JPEG", "jpg", "image/jpeg"),
        ("PNG", "png", "image/png"),
        ("WEBP", "webp", "image/webp"),
        ("AVIF", "avif", "image/avif"),
    ],
)
def test_inspect_image_supports_all_allowed_formats(image_format, expected_ext, expected_mime):
    img = Image.new("RGB", (300, 300), color="blue")
    buf = io.BytesIO()
    img.save(buf, format=image_format)
    content = buf.getvalue()
    ext, mime, w, h = _inspect_image(content, expected_mime)
    assert ext == expected_ext
    assert mime == expected_mime
    assert w == 300
    assert h == 300


def test_inspect_image_invalid_content():
    with pytest.raises(HTTPException) as exc:
        _inspect_image(b"not an image", "image/png")
    assert exc.value.status_code == 400


def test_approved_media_usage_includes_the_approved_derivative():
    asset = make_media_asset()
    asset.approved_url = "http://localhost:9000/media/1/approved.webp"
    assert _approved_media_url(asset) == asset.approved_url
    assert _media_usage_count(asset, {asset.public_url: 2, asset.approved_url: 3}) == 5

    asset.approved_url = None
    asset.enhancement_status = "approved"
    asset.enhanced_url = "http://localhost:9000/media/1/enhanced.webp"
    assert _approved_media_url(asset) == asset.enhanced_url


def test_inspect_image_rejects_undersized_dimensions(monkeypatch):
    monkeypatch.setattr(media.settings, "min_image_dimension_px", 400)
    with pytest.raises(HTTPException) as exc:
        _inspect_image(make_valid_png_bytes(300, 300), "image/png")
    assert exc.value.detail == "UPLOAD_DIMENSIONS_REJECTED"


def test_format_media_out():
    asset = make_media_asset(id=10, filename="photo.png")
    out = _format_media_out(asset, usage_count=3)
    assert out.id == 10
    assert out.filename == "photo.png"
    assert out.publicUrl == "http://localhost:9000/media/1/10.png"
    assert out.usageCount == 3
    assert out.enhancementStatus == "not_started"


@pytest.mark.asyncio
async def test_list_media_assets_queries_images_only():
    db = RecordingMediaSession(
        [
            FakeResult(value=1),
            FakeResult(rows=[make_media_asset(id=10)]),
            FakeResult(rows=[]),
        ]
    )
    admin = make_user(role="admin")

    result = await list_media_assets(db, admin, 1, 24, None, None, "newest")

    assert result.totalCount == 1
    assert [item.mimeType for item in result.items] == ["image/png"]
    assert "lower(media_assets.mime_type) LIKE :lower_1" in str(db.statements[0])


@pytest.mark.asyncio
async def test_get_media_asset_not_found():
    db = FakeSession([FakeResult(rows=[])])
    admin = make_user(role="admin")
    with pytest.raises(HTTPException) as exc:
        await get_media_asset(999, db, admin)
    assert exc.value.status_code == 404


@pytest.mark.asyncio
async def test_update_media_asset():
    asset = make_media_asset(id=1)
    db = FakeSession([FakeResult(asset)])
    db.flush = AsyncMock()
    db.refresh = AsyncMock()
    db.commit = AsyncMock()
    admin = make_user(role="admin")
    req = Request({"type": "http", "method": "PATCH", "path": "/api/admin/media/1", "headers": []})

    updated = await update_media_asset(
        1, MediaUpdateRequest(title="New Title", alt_text="New Alt"), req, db, admin
    )

    assert updated.title == "New Title"
    assert updated.altText == "New Alt"
    db.flush.assert_awaited_once_with()
    db.refresh.assert_awaited_once_with(asset, attribute_names=["updated_at"])
    db.commit.assert_not_awaited()
    assert len(db.added) == 1
    assert db.added[0].event_type == "media_asset_updated"


@pytest.mark.asyncio
async def test_enhance_media_asset_queues_without_running_provider(monkeypatch):
    asset = make_media_asset(id=4)
    db = FakeSession([FakeResult(asset)])
    db.refresh = AsyncMock()
    events = []
    admin = make_user(role="admin")
    request = Request(
        {"type": "http", "method": "POST", "path": "/api/admin/media/4/enhance", "headers": []}
    )
    monkeypatch.setattr(
        media,
        "get_values",
        AsyncMock(
            return_value={
                "image_enhancement_enabled": True,
                "image_enhancement_model": "gemini-3.1-flash-lite-image",
            }
        ),
    )
    monkeypatch.setattr(media, "get_gemini_api_key", AsyncMock(return_value="configured"))

    async def fake_enqueue(_db, queued_asset, **_kwargs):
        queued_asset.enhancement_status = "queued"

    monkeypatch.setattr(media, "enqueue_media_asset", fake_enqueue)

    async def record_audit(*_args, **_kwargs):
        events.append("audit")

    monkeypatch.setattr(media, "record_audit_event", record_audit)
    original_format = media._format_media_out

    def record_format(queued_asset, *args, **kwargs):
        events.append("format")
        return original_format(queued_asset, *args, **kwargs)

    original_commit = db.commit

    async def record_commit():
        events.append("commit")
        await original_commit()

    monkeypatch.setattr(media, "_format_media_out", record_format)
    monkeypatch.setattr(db, "commit", record_commit)

    queued = await enhance_media_asset(4, request, db, admin)

    assert queued.enhancementStatus == "queued"
    assert events == ["format", "audit", "commit"]
    db.refresh.assert_awaited_once_with(asset)
    assert db.results == []


@pytest.mark.asyncio
async def test_enhance_media_asset_allows_mai_entra_authentication_without_api_key(monkeypatch):
    asset = make_media_asset(id=6)
    db = FakeSession([FakeResult(asset)])
    admin = make_user(role="admin")
    request = Request(
        {"type": "http", "method": "POST", "path": "/api/admin/media/6/enhance", "headers": []}
    )
    monkeypatch.setattr(
        media,
        "get_values",
        AsyncMock(
            return_value={
                "image_enhancement_enabled": True,
                "image_enhancement_model": "mai-image-2-5-flash",
            }
        ),
    )
    monkeypatch.setattr(media, "get_image_provider_api_key", AsyncMock(return_value=""))
    monkeypatch.setattr(media.settings, "azure_mai_use_entra_id", True)

    async def fake_enqueue(_db, queued_asset, **_kwargs):
        queued_asset.enhancement_status = "queued"

    monkeypatch.setattr(media, "enqueue_media_asset", fake_enqueue)
    monkeypatch.setattr(media, "record_audit_event", AsyncMock())

    queued = await enhance_media_asset(6, request, db, admin)

    assert queued.enhancementStatus == "queued"


@pytest.mark.asyncio
async def test_enhance_media_asset_rejects_uncertain_dispatch_retry(monkeypatch):
    asset = make_media_asset(id=7)
    asset.enhancement_status = "failed"
    asset.enhancement_error = "IMAGE_DISPATCH_UNCERTAIN"
    db = FakeSession([FakeResult(asset)])
    admin = make_user(role="admin")
    request = Request(
        {"type": "http", "method": "POST", "path": "/api/admin/media/7/enhance", "headers": []}
    )
    monkeypatch.setattr(
        media,
        "get_values",
        AsyncMock(
            return_value={
                "image_enhancement_enabled": True,
                "image_enhancement_model": "gemini-3.1-flash-lite-image",
            }
        ),
    )
    monkeypatch.setattr(media, "get_gemini_api_key", AsyncMock(return_value="configured"))
    monkeypatch.setattr(
        media,
        "enqueue_media_asset",
        AsyncMock(side_effect=media.ImageEnhancementError("IMAGE_DISPATCH_UNCERTAIN")),
    )

    with pytest.raises(HTTPException) as exc:
        await enhance_media_asset(7, request, db, admin)

    assert exc.value.status_code == 409
    assert exc.value.detail == "IMAGE_DISPATCH_UNCERTAIN"


@pytest.mark.asyncio
async def test_review_media_enhancement_formats_response_before_commit(monkeypatch):
    asset = make_media_asset(id=5)
    asset.enhanced_url = "https://cdn.example/media/5-enhanced.webp"
    asset.enhancement_status = "ready"
    db = FakeSession([FakeResult(asset)])
    events: list[str] = []
    request = Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/admin/media/5/enhance/apply",
            "headers": [],
        }
    )

    async def record_audit(*_args, **_kwargs):
        events.append("audit")

    monkeypatch.setattr(media, "record_audit_event", record_audit)
    original_format = media._format_media_out

    def record_format(reviewed_asset, *args, **kwargs):
        events.append("format")
        return original_format(reviewed_asset, *args, **kwargs)

    original_commit = db.commit

    async def record_commit():
        events.append("commit")
        await original_commit()

    monkeypatch.setattr(media, "_format_media_out", record_format)
    monkeypatch.setattr(db, "commit", record_commit)

    reviewed = await review_media_enhancement(
        5,
        MediaEnhanceReviewRequest(decision="approve"),
        request,
        BackgroundTasks(),
        db,
        make_user(role="admin"),
    )

    assert reviewed.enhancementStatus == "approved"
    assert events == ["format", "audit", "commit"]


@pytest.mark.asyncio
async def test_delete_media_asset_checks_usage_and_job_state(monkeypatch):
    asset = make_media_asset(id=7)
    db = FakeSession(
        [
            FakeResult(asset),
            FakeResult(rows=[]),
            FakeResult(rows=[]),
            FakeResult(rows=[]),
        ]
    )
    admin = make_user(role="admin")
    request = Request(
        {"type": "http", "method": "DELETE", "path": "/api/admin/media/7", "headers": []}
    )
    events: list[str] = []

    async def record_audit(*_args, **_kwargs):
        events.append("audit")

    async def record_commit():
        events.append("commit")

    monkeypatch.setattr(media, "record_audit_event", record_audit)
    monkeypatch.setattr(db, "commit", record_commit)

    result = await delete_media_asset(7, request, BackgroundTasks(), db, admin)

    assert result == {"ok": True, "id": 7}
    assert db.deleted == [asset]
    assert events == ["audit", "commit"]


@pytest.mark.asyncio
async def test_delete_media_asset_does_not_commit_when_audit_staging_fails(monkeypatch):
    asset = make_media_asset(id=8)
    db = FakeSession(
        [
            FakeResult(asset),
            FakeResult(rows=[]),
            FakeResult(rows=[]),
            FakeResult(rows=[]),
        ]
    )
    db.commit = AsyncMock()
    monkeypatch.setattr(
        media,
        "record_audit_event",
        AsyncMock(side_effect=RuntimeError("audit persistence unavailable")),
    )
    request = Request(
        {"type": "http", "method": "DELETE", "path": "/api/admin/media/8", "headers": []}
    )

    with pytest.raises(RuntimeError, match="audit persistence unavailable"):
        await delete_media_asset(8, request, BackgroundTasks(), db, make_user(role="admin"))

    db.commit.assert_not_awaited()


@pytest.mark.asyncio
async def test_delete_media_asset_rejects_catalog_references_without_committing(monkeypatch):
    asset = make_media_asset(id=9)
    db = FakeSession([FakeResult(asset)])
    db.commit = AsyncMock()
    monkeypatch.setattr(media, "_get_usage_counts", AsyncMock(return_value={asset.public_url: 1}))
    request = Request(
        {"type": "http", "method": "DELETE", "path": "/api/admin/media/9", "headers": []}
    )

    with pytest.raises(HTTPException) as exc:
        await delete_media_asset(9, request, BackgroundTasks(), db, make_user(role="admin"))

    assert exc.value.status_code == 409
    assert exc.value.detail == "MEDIA_ASSET_IN_USE"
    db.commit.assert_not_awaited()


class SyncMediaSession(RecordingMediaSession):
    async def scalar(self, _statement):
        return len(self.added)


class UploadMediaSession(FakeSession):
    def add(self, instance):
        super().add(instance)
        if isinstance(instance, MediaAsset):
            instance.id = 42
            instance.created_at = datetime.now(timezone.utc)
            instance.updated_at = instance.created_at


@pytest.mark.asyncio
async def test_upload_media_assets_persists_original_reservation_before_storage(monkeypatch):
    db = UploadMediaSession([])
    request = Request(
        {"type": "http", "method": "POST", "path": "/api/v1/admin/media/upload", "headers": []}
    )
    uploaded_objects = []

    class FakeStorageClient:
        def put_object(self, **kwargs):
            uploaded_objects.append(kwargs)

    async def fake_enqueue(_db, object_key, **kwargs):
        uploaded_objects.append(("reservation", object_key, kwargs))
        return True

    monkeypatch.setattr(media, "get_s3_client", lambda: FakeStorageClient())
    monkeypatch.setattr(media, "enqueue_storage_object_cleanup", fake_enqueue)
    monkeypatch.setattr(media, "mark_storage_object_attached", AsyncMock(return_value=True))
    monkeypatch.setattr(media, "record_audit_event", AsyncMock())

    result = await upload_media_assets(
        [
            UploadFile(
                io.BytesIO(make_valid_png_bytes(300, 300)),
                filename="cup.png",
                headers={"content-type": "image/png"},
            )
        ],
        request,
        db,
        make_user(user_id=7, role="admin"),
    )

    assert result.ok is True
    assert result.items[0].id == 42
    assert result.items[0].objectKey.startswith("media/7/")
    assert uploaded_objects[0][0] == "reservation"
    assert uploaded_objects[0][2] == {"object_kind": "original", "status": "reserved"}
    assert any(
        isinstance(item, dict) and item["Key"] == result.items[0].objectKey
        for item in uploaded_objects
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("image_count", [1, 100])
async def test_catalog_media_sync_query_count_is_constant(image_count):
    products = []
    rows = []
    urls = []
    for index in range(image_count):
        product = Product(
            id=index + 1,
            sku=f"SKU-{index + 1}",
            name=f"Product {index + 1}",
            description="Media sync fixture",
            category="GLASSWARES",
            pack="case",
            price=1,
            stock=1,
        )
        image = ProductImage(
            id=index + 1,
            product_id=product.id,
            url=f"https://cdn.example/products/{index + 1}.jpg",
            position=0,
        )
        products.append(product)
        rows.append((image, product, None))
        urls.append(image.url)

    existing = urls[::2]
    session = SyncMediaSession(
        [
            FakeResult(rows=rows),
            FakeResult(rows=[]),
            FakeResult(rows=existing),
        ]
    )
    request = Request(
        {"type": "http", "method": "POST", "path": "/api/v1/admin/media/sync", "headers": []}
    )

    result = await media.sync_catalog_media(request, session, make_user(role="admin"))

    assert len(session.statements) == 3
    assert result.syncedCount == image_count - len(existing)
    assert result.skippedCount == len(existing)


@pytest.mark.asyncio
@pytest.mark.parametrize("standalone", [False, True], ids=["gallery-image", "primary-image"])
@pytest.mark.parametrize(
    ("public_base", "object_key"),
    [
        ("https://cdn.example.test", "media/optimized/existing.webp"),
        ("http://storage.example.test/products", "media/7/existing.jpg"),
    ],
)
async def test_catalog_media_sync_preserves_owned_storage_key(
    monkeypatch, standalone, public_base, object_key
):
    monkeypatch.setattr(media.settings, "rustfs_public_url", public_base)
    url = f"{public_base}/{object_key}"
    product = Product(
        id=1,
        sku="OWNED-1",
        name="Owned image",
        category="GLASSWARES",
        price=1,
        image_url=url if standalone else None,
    )
    image = ProductImage(id=1, product_id=1, url=url, position=0)
    session = SyncMediaSession(
        [
            FakeResult(rows=[] if standalone else [(image, product, None)]),
            FakeResult(rows=[product] if standalone else []),
            FakeResult(rows=[]),
        ]
    )
    request = Request(
        {"type": "http", "method": "POST", "path": "/api/v1/admin/media/sync", "headers": []}
    )

    result = await media.sync_catalog_media(request, session, make_user(role="admin"))

    assert result.syncedCount == 1
    asset = next(row for row in session.added if isinstance(row, MediaAsset))
    assert asset.object_key == object_key
    assert asset.public_url == url

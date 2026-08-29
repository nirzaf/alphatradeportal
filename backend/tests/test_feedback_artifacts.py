import asyncio
import json
from datetime import datetime, timedelta, timezone
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from app.modules.feedback.artifacts import canonicalize_screenshot
from app.modules.feedback.diagnostics import canonicalize_diagnostics
from app.modules.feedback.router import (
    _read_upload_bounded,
    _validate_form_keys,
    submit_admin_feedback,
    submit_buyer_feedback,
)
from app.modules.feedback.super_admin_router import get_feedback_attachment
from app.modules.feedback.worker import (
    _orphan_candidates,
    expire_feedback_artifacts,
    feedback_artifact_cleanup_loop,
    reconcile_feedback_artifacts,
)
from app.platform.storage import object_storage
from app.platform.storage.object_storage import StorageObjectPage
from botocore.exceptions import ClientError
from fastapi import HTTPException, UploadFile
from PIL import Image
from starlette.requests import Request


def test_diagnostics_are_strictly_canonicalized_and_server_enveloped():
    raw = json.dumps(
        {
            "schemaVersion": 1,
            "generatedAt": "2026-08-23T00:00:00Z",
            "pagePath": "/catalog?token=do-not-keep",
            "client": {"releaseSha": "client-release", "appVersion": "1.2.3", "language": "en"},
            "capture": {"screenshotStatus": "not_available", "diagnosticsStatus": "captured"},
            "events": [
                {
                    "timestamp": "2026-08-23T00:00:00Z",
                    "kind": "api_failure",
                    "level": "error",
                    "message": "bearer abc123 buyer@example.test",
                    "stack": "Error: password=secret-value at /catalog?otp=remove-me:1:2",
                    "request": {
                        "method": "GET",
                        "path": "/catalog?token=remove-me",
                        "status": 500,
                        "code": "SERVER_ERROR",
                        "requestId": "req-123",
                    },
                }
            ],
        }
    ).encode()

    serialized, document, event_count, error_count = canonicalize_diagnostics(
        raw,
        source_portal="buyer",
        request_id="server-request",
        submitter_user_id=42,
        server_release_sha="server-release",
        feedback_created_at=datetime(2026, 8, 23, tzinfo=timezone.utc),
        max_bytes=256 * 1024,
    )
    output = serialized.decode()
    assert "abc123" not in output
    assert "buyer@example.test" not in output
    assert "secret-value" not in output
    assert "remove-me" not in output
    assert '"sourcePortal": "buyer"' in output
    assert '"submitterUserId": 42' in output
    assert document.schemaVersion == 1
    assert event_count == 1
    assert error_count == 1


def test_screenshot_is_reencoded_without_metadata_and_with_bounded_dimensions():
    source = BytesIO()
    Image.new("RGB", (20, 10), "red").save(source, format="PNG", pnginfo=None)
    result = canonicalize_screenshot(
        source.getvalue(), upload_max_bytes=4 * 1024 * 1024, stored_max_bytes=2 * 1024 * 1024
    )
    assert result.mime_type == "image/webp"
    assert result.width == 20
    assert result.height == 10
    assert result.content.startswith(b"RIFF") and result.content[8:12] == b"WEBP"

    with pytest.raises(ValueError, match="SCREENSHOT_INVALID"):
        canonicalize_screenshot(
            b"not-an-image", upload_max_bytes=4 * 1024 * 1024, stored_max_bytes=2 * 1024 * 1024
        )

    with pytest.raises(ValueError, match="SCREENSHOT_TOO_LARGE"):
        canonicalize_screenshot(b"12345", upload_max_bytes=4, stored_max_bytes=2 * 1024 * 1024)

    with pytest.raises(ValueError, match="SCREENSHOT_INVALID"):
        canonicalize_screenshot(
            b"\x89PNG\r\n\x1a\ninvalid",
            upload_max_bytes=4 * 1024 * 1024,
            stored_max_bytes=2 * 1024 * 1024,
        )

    oversized_dimensions = BytesIO()
    Image.new("RGB", (4097, 1), "red").save(oversized_dimensions, format="PNG")
    with pytest.raises(ValueError, match="SCREENSHOT_INVALID"):
        canonicalize_screenshot(
            oversized_dimensions.getvalue(),
            upload_max_bytes=4 * 1024 * 1024,
            stored_max_bytes=2 * 1024 * 1024,
        )

    with pytest.raises(ValueError, match="SCREENSHOT_TOO_LARGE"):
        canonicalize_screenshot(
            source.getvalue(), upload_max_bytes=4 * 1024 * 1024, stored_max_bytes=1
        )


def test_orphan_reconciliation_respects_references_age_and_batch_limit():
    now = datetime.now(timezone.utc)
    objects = [
        {"Key": "feedback/referenced", "LastModified": now - timedelta(hours=48)},
        {"Key": "feedback/young", "LastModified": now - timedelta(hours=1)},
        {"Key": "feedback/old-1", "LastModified": now - timedelta(hours=48)},
        {"Key": "feedback/old-2", "LastModified": now - timedelta(hours=48)},
    ]
    assert _orphan_candidates(objects, {"feedback/referenced"}, now - timedelta(hours=24), 1) == [
        "feedback/old-1"
    ]


def _diagnostic_payload(*, page_path="/catalog", events=None):
    return {
        "schemaVersion": 1,
        "generatedAt": "2026-08-23T00:00:00Z",
        "pagePath": page_path,
        "client": {"releaseSha": "client-release", "appVersion": "1.2.3", "language": "en"},
        "capture": {"screenshotStatus": "not_available", "diagnosticsStatus": "captured"},
        "events": events or [],
    }


def _canonicalize_payload(payload):
    return canonicalize_diagnostics(
        json.dumps(payload).encode(),
        source_portal="buyer",
        request_id="server-request",
        submitter_user_id=42,
        server_release_sha="server-release",
        feedback_created_at=datetime(2026, 8, 23, tzinfo=timezone.utc),
        max_bytes=256 * 1024,
    )


def test_diagnostics_rejects_malformed_paths_invalid_json_and_oversized_documents():
    for path in (None, "/bad\x00path", "https://external.example.test", "%FF"):
        serialized, *_ = _canonicalize_payload(_diagnostic_payload(page_path=path))
        assert b'"pagePath": null' in serialized or b'"pagePath": "/"' in serialized

    with pytest.raises(ValueError, match="DIAGNOSTICS_INVALID"):
        canonicalize_diagnostics(
            b"\xff",
            source_portal="buyer",
            request_id=None,
            submitter_user_id=42,
            server_release_sha="server-release",
            feedback_created_at=datetime.now(timezone.utc),
            max_bytes=256 * 1024,
        )

    events = [
        {
            "timestamp": "2026-08-23T00:00:00Z",
            "kind": "react_error",
            "level": "error",
            "message": "x" * 1000,
            "stack": "x" * 8000,
            "componentStack": "x" * 8000,
        }
        for _ in range(20)
    ]
    with pytest.raises(ValueError, match="DIAGNOSTICS_TOO_LARGE"):
        _canonicalize_payload(_diagnostic_payload(events=events))


class _FormRequest:
    async def form(self):
        return {"unsupported": "value"}


class _Reader:
    def __init__(self, chunks):
        self.chunks = list(chunks)

    async def read(self, _size):
        return self.chunks.pop(0) if self.chunks else b""


@pytest.mark.asyncio
async def test_feedback_router_rejects_unknown_fields_bounds_uploads_and_accepts_both_portals(
    monkeypatch,
):
    with pytest.raises(HTTPException) as error:
        await _validate_form_keys(_FormRequest())
    assert error.value.status_code == 422

    assert await _read_upload_bounded(_Reader([b"12345", b"6"]), 5) == b"123456"

    monkeypatch.setattr("app.modules.feedback.router._validate_form_keys", AsyncMock())
    create = AsyncMock(return_value="entry")
    monkeypatch.setattr("app.modules.feedback.router.create_feedback", create)
    monkeypatch.setattr(
        "app.modules.feedback.router.to_submission_out", lambda entry: {"entry": entry}
    )
    request = SimpleNamespace(headers={"x-request-id": "router-request"})
    diagnostics = UploadFile(BytesIO(b"{}"))
    buyer_result = await submit_buyer_feedback(
        request,
        AsyncMock(),
        SimpleNamespace(id=7),
        "bug",
        "Subject",
        "A valid message",
        None,
        "release",
        None,
        None,
        diagnostics,
    )
    admin_result = await submit_admin_feedback(
        request,
        AsyncMock(),
        SimpleNamespace(id=8),
        "support",
        "Subject",
        "A valid message",
        None,
        None,
        "SCREENSHOT_CAPTURE_FAILED",
        None,
        UploadFile(BytesIO(b"{}")),
    )
    assert buyer_result == admin_result == {"entry": "entry"}
    assert create.await_count == 2


class _AsyncSessionContext:
    def __init__(self, db):
        self.db = db

    async def __aenter__(self):
        return self.db

    async def __aexit__(self, *_args):
        return False


@pytest.mark.asyncio
async def test_feedback_artifact_reconciliation_lists_deletes_and_logs(monkeypatch):
    now = datetime.now(timezone.utc)
    db = SimpleNamespace(
        execute=AsyncMock(
            return_value=SimpleNamespace(
                scalars=lambda: SimpleNamespace(all=lambda: ["feedback/kept"])
            )
        )
    )
    monkeypatch.setattr(
        "app.modules.feedback.worker.async_session", lambda: _AsyncSessionContext(db)
    )
    list_pages = AsyncMock(
        return_value=StorageObjectPage(
            [
                {"Key": "feedback/kept", "LastModified": now - timedelta(days=2)},
                {"Key": "feedback/orphan", "LastModified": now - timedelta(days=2)},
            ],
            None,
        )
    )
    monkeypatch.setattr("app.modules.feedback.worker.list_storage_objects_page", list_pages)
    deleted = AsyncMock(return_value=True)
    monkeypatch.setattr("app.modules.feedback.worker.delete_storage_object", deleted)
    log = Mock()
    monkeypatch.setattr("app.modules.feedback.worker.log_event", log)

    await reconcile_feedback_artifacts()
    deleted.assert_awaited_once_with("feedback/orphan", "feedback-private")
    assert log.call_args.kwargs["deleted"] == 1
    assert log.call_args.kwargs["pages_scanned"] == 1
    assert log.call_args.kwargs["objects_scanned"] == 2


@pytest.mark.asyncio
async def test_feedback_artifact_retention_deletes_objects_and_expires_metadata(monkeypatch):
    attachment = SimpleNamespace(
        id=9,
        feedback_id=42,
        object_key="feedback/42/private/diagnostics.json",
        bucket_name="feedback-private",
    )
    db = SimpleNamespace(
        execute=AsyncMock(
            side_effect=[
                SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [attachment])),
                SimpleNamespace(),
                SimpleNamespace(scalar_one=lambda: 0),
                SimpleNamespace(),
            ]
        ),
        commit=AsyncMock(),
    )
    monkeypatch.setattr(
        "app.modules.feedback.worker.async_session", lambda: _AsyncSessionContext(db)
    )
    deleted = AsyncMock(return_value=True)
    monkeypatch.setattr("app.modules.feedback.worker.delete_storage_object", deleted)
    monkeypatch.setattr("app.modules.feedback.worker.log_event", Mock())
    monkeypatch.setattr("app.modules.feedback.worker.settings.feedback_artifact_retention_days", 14)

    await expire_feedback_artifacts()

    deleted.assert_awaited_once_with(attachment.object_key, "feedback-private")
    db.commit.assert_awaited_once()
    assert db.execute.await_count == 4


@pytest.mark.asyncio
async def test_feedback_artifact_cleanup_loop_logs_failures_and_stops_on_cancel(monkeypatch):
    async def fail_once():
        raise RuntimeError("storage unavailable")

    async def cancel_sleep(_seconds):
        raise asyncio.CancelledError

    log = Mock()
    monkeypatch.setattr("app.modules.feedback.worker.reconcile_feedback_artifacts", fail_once)
    monkeypatch.setattr("app.modules.feedback.worker.asyncio.sleep", cancel_sleep)
    monkeypatch.setattr("app.modules.feedback.worker.log_event", log)

    with pytest.raises(asyncio.CancelledError):
        await feedback_artifact_cleanup_loop()
    assert log.call_args.kwargs["action"] == "feedback.artifact_reconciliation_failed"


@pytest.mark.asyncio
async def test_feedback_attachment_endpoint_is_private_and_stable(monkeypatch):
    base = {
        "id": 9,
        "feedback_id": 42,
        "object_key": "feedback/42/private",
        "bucket_name": "feedback-private",
        "mime_type": "application/json",
        "filename": "ignored.json",
        "size_bytes": 2,
        "sha256": "hash",
        "width": None,
        "height": None,
        "created_at": datetime.now(timezone.utc),
    }
    diagnostics = SimpleNamespace(kind="diagnostics", **base)
    screenshot_values = {**base, "id": 10, "mime_type": "image/webp"}
    screenshot = SimpleNamespace(kind="screenshot", **screenshot_values)
    audit = AsyncMock()
    monkeypatch.setattr("app.modules.feedback.super_admin_router.audit_service.record_event", audit)
    monkeypatch.setattr(
        "app.modules.feedback.super_admin_router.read_storage_object",
        AsyncMock(return_value=(b"{}", "application/json")),
    )
    request = Request(
        {
            "type": "http",
            "headers": [(b"x-request-id", b"request-1")],
            "client": ("127.0.0.1", 8000),
        }
    )

    db = SimpleNamespace(
        execute=AsyncMock(
            side_effect=[
                SimpleNamespace(scalar_one_or_none=lambda: diagnostics),
                SimpleNamespace(scalar_one_or_none=lambda: screenshot),
            ]
        )
    )
    diagnostic_response = await get_feedback_attachment(42, 9, request, db, SimpleNamespace(id=99))
    screenshot_response = await get_feedback_attachment(42, 10, request, db, SimpleNamespace(id=99))
    assert diagnostic_response.headers["content-type"] == "application/json; charset=utf-8"
    assert diagnostic_response.headers["content-disposition"].startswith("attachment;")
    assert screenshot_response.headers["content-disposition"].startswith("inline;")
    assert audit.await_count == 2

    db.execute = AsyncMock(return_value=SimpleNamespace(scalar_one_or_none=lambda: None))
    with pytest.raises(HTTPException, match="FEEDBACK_ATTACHMENT_NOT_FOUND"):
        await get_feedback_attachment(42, 404, request, db, SimpleNamespace(id=99))

    db.execute = AsyncMock(return_value=SimpleNamespace(scalar_one_or_none=lambda: diagnostics))
    monkeypatch.setattr(
        "app.modules.feedback.super_admin_router.read_storage_object",
        AsyncMock(side_effect=OSError("missing")),
    )
    with pytest.raises(HTTPException, match="FEEDBACK_ATTACHMENT_UNAVAILABLE"):
        await get_feedback_attachment(42, 9, request, db, SimpleNamespace(id=99))


@pytest.mark.asyncio
async def test_storage_helpers_bound_reads_and_report_provider_failures(monkeypatch):
    class Body:
        def __init__(self, chunks):
            self.chunks = list(chunks)
            self.closed = False

        def read(self, _size):
            return self.chunks.pop(0) if self.chunks else b""

        def close(self):
            self.closed = True

    class Client:
        def __init__(self):
            self.mode = "ok"
            self.body = Body([b"hello"])
            self.list_calls = []

        def delete_object(self, **_kwargs):
            if self.mode == "error":
                raise ClientError(
                    {"Error": {"Code": "NoSuchKey", "Message": "missing"}}, "DeleteObject"
                )

        def put_object(self, **_kwargs):
            if self.mode == "error":
                raise ClientError(
                    {"Error": {"Code": "AccessDenied", "Message": "denied"}}, "PutObject"
                )

        def get_object(self, **_kwargs):
            if self.mode == "error":
                raise ClientError(
                    {"Error": {"Code": "NoSuchKey", "Message": "missing"}}, "GetObject"
                )
            return {"Body": self.body, "ContentType": "application/json"}

        def list_objects_v2(self, **kwargs):
            self.list_calls.append(kwargs)
            if kwargs.get("ContinuationToken"):
                return {"Contents": [{"Key": "two"}], "IsTruncated": False}
            return {
                "Contents": [{"Key": "one"}],
                "IsTruncated": True,
                "NextContinuationToken": "next",
            }

    client = Client()

    async def in_thread(function, *args, **kwargs):
        return function(*args, **kwargs)

    monkeypatch.setattr(object_storage, "get_s3_client", lambda: client)
    monkeypatch.setattr(object_storage, "run_in_threadpool", in_thread)
    monkeypatch.setattr(object_storage, "log_event", Mock())
    assert await object_storage.delete_storage_object("key", "feedback-private") is True
    assert (
        await object_storage.put_storage_object(
            b"data", "key", bucket="feedback-private", content_type="application/octet-stream"
        )
        is True
    )
    content, content_type = await object_storage.read_storage_object(
        "key", bucket="feedback-private"
    )
    assert content == b"hello" and content_type == "application/json" and client.body.closed
    assert await object_storage.list_storage_objects(
        "feedback/", bucket="feedback-private", max_items=1
    ) == [{"Key": "one"}]
    page = await object_storage.list_storage_objects_page(
        "feedback/", bucket="feedback-private", continuation_token="next", page_size=5000
    )
    assert page.items == [{"Key": "two"}]
    assert page.next_continuation_token is None
    assert client.list_calls[-1] == {
        "Bucket": "feedback-private",
        "Prefix": "feedback/",
        "MaxKeys": 1000,
        "ContinuationToken": "next",
    }

    client.mode = "error"
    assert await object_storage.delete_storage_object("key", "feedback-private") is False
    assert (
        await object_storage.put_storage_object(
            b"data", "key", bucket="feedback-private", content_type="application/octet-stream"
        )
        is False
    )
    with pytest.raises(ClientError):
        await object_storage.read_storage_object("key", bucket="feedback-private")

    client.mode = "ok"
    client.body = Body([b"12345"])
    with pytest.raises(ValueError, match="STORAGE_OBJECT_TOO_LARGE"):
        await object_storage.read_storage_object("key", bucket="feedback-private", max_bytes=3)

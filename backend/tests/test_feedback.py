import json
from datetime import datetime, timezone
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from app.modules.buyers.models import User
from app.modules.feedback.diagnostics import canonicalize_diagnostics
from app.modules.feedback.schemas import FeedbackDeleteIn, FeedbackSubmissionIn, FeedbackUpdateIn
from app.modules.feedback.service import create_feedback, to_submission_out
from app.modules.feedback.super_admin_router import (
    delete_feedback,
    get_feedback,
    list_feedback,
    update_feedback,
)
from app.platform.settings.config import Settings
from fastapi import HTTPException
from PIL import Image
from pydantic import ValidationError
from starlette.requests import Request


class FakeFeedbackSession:
    def __init__(self):
        self.added = []

    def add(self, value):
        self.added.append(value)

    async def flush(self):
        entry = self.added[0]
        entry.id = 42
        entry.created_at = datetime(2026, 8, 23, tzinfo=timezone.utc)
        entry.updated_at = entry.created_at


def test_feedback_submission_is_trimmed_and_page_path_is_relative():
    body = FeedbackSubmissionIn(
        category="bug",
        subject="  Search issue  ",
        message="  The catalogue search is not returning matches.  ",
        pagePath="/catalog",
    )
    assert body.subject == "Search issue"
    assert body.message == "The catalogue search is not returning matches."
    assert body.page_path == "/catalog"

    multiline = FeedbackSubmissionIn(
        category="general",
        subject="A multiline subject",
        message="First line.\n\nSecond line.",
    )
    assert multiline.message == "First line.\n\nSecond line."

    for path in (
        "https://example.test",
        "//example.test",
        "javascript:alert(1)",
        "/catalog\x00bad",
        "/catalog?token=abc",
        "/%5Cevil.example",
    ):
        with pytest.raises(ValidationError):
            FeedbackSubmissionIn(
                category="general",
                subject="Valid subject",
                message="A valid feedback message.",
                pagePath=path,
            )


def test_feedback_update_rejects_empty_payload_and_unknown_fields():
    with pytest.raises(ValidationError):
        FeedbackUpdateIn()
    with pytest.raises(ValidationError):
        FeedbackUpdateIn(status="new", message="should not be accepted")
    with pytest.raises(ValidationError):
        FeedbackUpdateIn.model_validate({"status": None})


def test_feedback_portal_url_and_recipient_configuration_are_safe():
    assert (
        Settings(
            feedback_notification_email="ops@example.test",
            super_admin_base_url="https://ops.example.test/",
        ).super_admin_portal_url
        == "https://ops.example.test"
    )
    assert (
        Settings(
            feedback_notification_email="ops@example.test",
            base_domain="example.test",
            super_admin_base_url="",
        ).super_admin_portal_url
        == "https://superadmin.example.test"
    )
    assert (
        Settings(
            feedback_notification_email="ops@example.test",
            base_domain="localhost",
            super_admin_base_url="",
        ).super_admin_portal_url
        == "http://localhost:5175"
    )
    with pytest.raises(ValueError, match="FEEDBACK_NOTIFICATION_EMAIL"):
        Settings(feedback_notification_email="not-an-email")
    with pytest.raises(ValueError, match="FEEDBACK_STORAGE_BUCKET"):
        Settings(
            feedback_notification_email="ops@example.test",
            feedback_storage_bucket="products",
            rustfs_bucket="products",
        )


def test_feedback_validators_reject_non_text_and_normalize_optional_values():
    with pytest.raises(ValidationError):
        FeedbackSubmissionIn(category="general", subject=123, message="A valid feedback message.")
    with pytest.raises(ValidationError):
        FeedbackSubmissionIn(category="general", subject="  ", message="A valid feedback message.")
    with pytest.raises(ValidationError):
        FeedbackSubmissionIn(category="general", subject="Valid subject", message=123)
    with pytest.raises(ValidationError):
        FeedbackSubmissionIn(
            category="general",
            subject="Valid subject",
            message="A valid feedback message.",
            pagePath=123,
        )
    with pytest.raises(ValidationError):
        FeedbackSubmissionIn(
            category="general",
            subject="Valid subject",
            message="A valid feedback message.",
            pagePath="/" + ("x" * 1024),
        )
    assert (
        FeedbackSubmissionIn(
            category="general",
            subject="Valid subject",
            message="A valid feedback message.",
            pagePath="   ",
        ).page_path
        is None
    )
    assert FeedbackUpdateIn(internalNotes="   ").internal_notes is None
    with pytest.raises(ValidationError):
        FeedbackUpdateIn(internalNotes=123)


class FakeResult:
    def __init__(self, *, scalar=None, scalar_one_or_none=None, rows=None):
        self.scalar = scalar
        self.scalar_one_or_none_value = scalar_one_or_none
        self.rows = rows or []

    def scalar_one(self):
        return self.scalar

    def scalar_one_or_none(self):
        return self.scalar_one_or_none_value

    def scalars(self):
        return self

    def all(self):
        return self.rows


def feedback_entry(**overrides):
    values = {
        "id": 7,
        "source_portal": "buyer",
        "category": "bug",
        "subject": "Catalog search issue",
        "message": "Search results are stale after changing the category.",
        "page_path": "/catalog?q=tea",
        "status": "new",
        "submitter_user_id": 4,
        "submitter_auth_user_id_snapshot": "auth-4",
        "submitter_name_snapshot": "Trade Buyer",
        "submitter_email_snapshot": "buyer@example.test",
        "submitter_role_snapshot": "buyer",
        "submitter_business_name_snapshot": "Trade Stores",
        "internal_notes": "Initial triage",
        "created_at": datetime(2026, 8, 23, tzinfo=timezone.utc),
        "updated_at": datetime(2026, 8, 23, tzinfo=timezone.utc),
        "resolved_at": None,
        "resolved_by_user_id": None,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


@pytest.mark.asyncio
async def test_super_admin_feedback_list_get_and_update_are_audited(monkeypatch):
    entry = feedback_entry()
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[FakeResult(scalar=1), FakeResult(rows=[entry])])
    listed = await list_feedback(
        db,
        None,
        page=1,
        limit=25,
        status_filter="new",
        source_portal="buyer",
        category="bug",
        search="catalog",
        date_from=datetime(2026, 8, 1, tzinfo=timezone.utc),
        date_to=datetime(2026, 8, 31, tzinfo=timezone.utc),
    )
    assert listed.total_count == 1
    assert listed.items[0].submitter_business_name == "Trade Stores"

    db.get = AsyncMock(return_value=entry)
    db.execute = AsyncMock(return_value=FakeResult(rows=[]))
    detail = await get_feedback(7, db, None)
    assert detail.message.startswith("Search results")

    audit = AsyncMock()
    monkeypatch.setattr("app.modules.feedback.super_admin_router.audit_service.record_event", audit)
    db.execute = AsyncMock(
        side_effect=[
            FakeResult(scalar_one_or_none=entry),
            FakeResult(rows=[]),
            FakeResult(scalar_one_or_none=entry),
            FakeResult(rows=[]),
        ]
    )
    request = Request(
        {
            "type": "http",
            "headers": [(b"x-correlation-id", b"feedback-1"), (b"user-agent", b"pytest")],
            "client": ("127.0.0.1", 8000),
        }
    )
    operator = SimpleNamespace(id=99)

    updated = await update_feedback(
        7, FeedbackUpdateIn(status="resolved", internalNotes="Reviewed"), request, db, operator
    )
    assert updated.status == "resolved"
    assert entry.resolved_by_user_id == 99
    assert audit.await_count == 1

    updated = await update_feedback(
        7, FeedbackUpdateIn(status="in_review", internalNotes=None), request, db, operator
    )
    assert updated.status == "in_review"
    assert entry.resolved_at is None
    assert entry.internal_notes is None
    assert audit.await_count == 2


@pytest.mark.asyncio
async def test_super_admin_feedback_not_found_errors_are_stable():
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)
    with pytest.raises(Exception) as get_error:
        await get_feedback(404, db, None)
    assert get_error.value.status_code == 404

    db.execute = AsyncMock(return_value=FakeResult(scalar_one_or_none=None))
    request = Request({"type": "http", "headers": [], "client": None})
    with pytest.raises(Exception) as update_error:
        await update_feedback(
            404, FeedbackUpdateIn(status="resolved"), request, db, SimpleNamespace(id=99)
        )
    assert update_error.value.status_code == 404


@pytest.mark.asyncio
async def test_super_admin_feedback_delete_removes_attachments_and_audits(monkeypatch):
    entry = feedback_entry(id=7)
    attachment = SimpleNamespace(
        object_key="feedback/7/screenshot.webp", bucket_name="feedback-private"
    )
    entry_result = Mock()
    entry_result.scalar_one_or_none.return_value = entry
    attachment_result = Mock()
    attachment_result.scalars.return_value.all.return_value = [attachment]
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[entry_result, attachment_result])
    storage_delete = AsyncMock(return_value=True)
    audit = AsyncMock()
    monkeypatch.setattr(
        "app.modules.feedback.super_admin_router.delete_storage_object", storage_delete
    )
    monkeypatch.setattr("app.modules.feedback.super_admin_router.audit_service.record_event", audit)
    request = Request({"type": "http", "headers": [], "client": None})

    response = await delete_feedback(
        7,
        FeedbackDeleteIn(reason="Remove test feedback", confirmation="DELETE FEEDBACK #7"),
        request,
        db,
        SimpleNamespace(id=99),
    )

    assert response.status_code == 204
    storage_delete.assert_awaited_once_with(attachment.object_key, attachment.bucket_name)
    db.delete.assert_awaited_once_with(entry)
    audit.assert_awaited_once()


@pytest.mark.asyncio
async def test_super_admin_feedback_delete_rejects_invalid_confirmation_missing_entry_and_storage_failure(
    monkeypatch,
):
    request = Request({"type": "http", "headers": [], "client": None})
    db = AsyncMock()

    with pytest.raises(HTTPException) as invalid:
        await delete_feedback(
            7,
            FeedbackDeleteIn(reason="Remove test feedback", confirmation="wrong"),
            request,
            db,
            SimpleNamespace(id=99),
        )
    assert invalid.value.status_code == 422

    missing = Mock()
    missing.scalar_one_or_none.return_value = None
    db.execute = AsyncMock(return_value=missing)
    with pytest.raises(HTTPException) as not_found:
        await delete_feedback(
            7,
            FeedbackDeleteIn(reason="Remove test feedback", confirmation="DELETE FEEDBACK #7"),
            request,
            db,
            SimpleNamespace(id=99),
        )
    assert not_found.value.status_code == 404

    entry = feedback_entry(id=7)
    entry_result = Mock()
    entry_result.scalar_one_or_none.return_value = entry
    attachment_result = Mock()
    attachment_result.scalars.return_value.all.return_value = [
        SimpleNamespace(object_key="feedback/7/screenshot.webp", bucket_name="feedback-private")
    ]
    db.execute = AsyncMock(side_effect=[entry_result, attachment_result])
    monkeypatch.setattr(
        "app.modules.feedback.super_admin_router.delete_storage_object",
        AsyncMock(return_value=False),
    )
    with pytest.raises(HTTPException) as storage_failure:
        await delete_feedback(
            7,
            FeedbackDeleteIn(reason="Remove test feedback", confirmation="DELETE FEEDBACK #7"),
            request,
            db,
            SimpleNamespace(id=99),
        )
    assert storage_failure.value.status_code == 503


@pytest.mark.asyncio
async def test_feedback_snapshot_and_notification_are_created_together(monkeypatch):
    queued = AsyncMock()
    monkeypatch.setattr("app.modules.feedback.service.queue_email", queued)
    monkeypatch.setattr(
        "app.modules.feedback.service.put_storage_object", AsyncMock(return_value=True)
    )
    monkeypatch.setattr(
        "app.modules.feedback.service.delete_storage_object", AsyncMock(return_value=True)
    )
    session = FakeFeedbackSession()
    user = User(
        id=7,
        business_name="Trade Stores",
        contact_name="Trade Buyer",
        email="buyer@example.test",
        auth_user_id="auth-7",
        role="buyer",
        status="active",
    )
    body = FeedbackSubmissionIn(
        category="feature_request",
        subject="Better filters",
        message="Please add a category filter to search.",
        pagePath="/catalog",
    )

    screenshot = BytesIO()
    Image.new("RGB", (4, 4), "red").save(screenshot, format="PNG")
    entry = await create_feedback(
        session,
        user,
        "buyer",
        body,
        type(
            "Settings",
            (),
            {
                "feedback_notification_email": "ops@example.test",
                "super_admin_portal_url": "https://superadmin.example.test",
                "feedback_storage_bucket": "feedback-private",
                "feedback_screenshot_upload_max_bytes": 4 * 1024 * 1024,
                "feedback_screenshot_stored_max_bytes": 2 * 1024 * 1024,
                "feedback_diagnostics_max_bytes": 256 * 1024,
                "release_sha": "test-release",
            },
        )(),
        diagnostics_raw=json.dumps(
            {
                "schemaVersion": 1,
                "generatedAt": "2026-08-23T00:00:00Z",
                "pagePath": "/catalog",
                "client": {"releaseSha": "test-release", "appVersion": "test", "language": "en"},
                "capture": {"screenshotStatus": "captured", "diagnosticsStatus": "captured"},
                "events": [],
            }
        ).encode(),
        screenshot_raw=screenshot.getvalue(),
        screenshot_failure_code=None,
        client_release_sha="test-release",
        request_id="feedback-test",
    )

    assert entry.id == 42
    assert entry.source_portal == "buyer"
    assert entry.submitter_business_name_snapshot == "Trade Stores"
    queued.assert_awaited_once()
    args, kwargs = queued.await_args
    assert args[1] == "feedback-notification"
    assert args[2] == "ops@example.test"
    assert args[3]["feedbackId"] == "42"
    assert args[3]["sourcePortal"] == "buyer"
    assert args[3]["url"].endswith("section=feedback&feedbackId=42")
    assert args[3]["_attachments"] == [
        {
            "bucket": "feedback-private",
            "objectKey": session.added[1].object_key,
            "filename": "feedback-42-diagnostics.json",
            "contentType": "application/json",
            "sizeBytes": session.added[1].size_bytes,
            "sha256": session.added[1].sha256,
        }
    ]
    assert kwargs["entity_type"] == "feedback"
    assert kwargs["entity_id"] == 42

    response = to_submission_out(entry)
    assert response.model_dump(mode="json", by_alias=True) == {
        "id": 42,
        "sourcePortal": "buyer",
        "category": "feature_request",
        "subject": "Better filters",
        "status": "new",
        "createdAt": "2026-08-23T00:00:00Z",
    }


def _artifact_settings(**overrides):
    values = {
        "feedback_notification_email": "ops@example.test",
        "super_admin_portal_url": "https://superadmin.example.test",
        "feedback_storage_bucket": "feedback-private",
        "feedback_screenshot_upload_max_bytes": 4 * 1024 * 1024,
        "feedback_screenshot_stored_max_bytes": 2 * 1024 * 1024,
        "feedback_diagnostics_max_bytes": 256 * 1024,
        "release_sha": "test-release",
    }
    values.update(overrides)
    return type("Settings", (), values)()


def _empty_diagnostics():
    return json.dumps(
        {
            "schemaVersion": 1,
            "generatedAt": "2026-08-23T00:00:00Z",
            "pagePath": "/catalog",
            "client": {"releaseSha": "test-release", "appVersion": "test", "language": "en"},
            "capture": {"screenshotStatus": "captured", "diagnosticsStatus": "captured"},
            "events": [],
        }
    ).encode()


def _feedback_user():
    return User(
        id=7,
        business_name="Trade Stores",
        contact_name="Trade Buyer",
        email="buyer@example.test",
        auth_user_id="auth-7",
        role="buyer",
        status="active",
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("diagnostics_raw", "screenshot_raw", "screenshot_failure_code", "settings", "expected"),
    [
        (b"", None, None, {}, "DIAGNOSTICS_REQUIRED"),
        (b"{}", None, None, {"feedback_diagnostics_max_bytes": 1}, "DIAGNOSTICS_TOO_LARGE"),
        (_empty_diagnostics(), None, None, {}, "SCREENSHOT_REQUIRED"),
        (_empty_diagnostics(), b"image", "SCREENSHOT_CAPTURE_FAILED", {}, "SCREENSHOT_INVALID"),
    ],
)
async def test_feedback_service_rejects_missing_or_conflicting_artifacts(
    diagnostics_raw, screenshot_raw, screenshot_failure_code, settings, expected
):
    body = FeedbackSubmissionIn(
        category="bug", subject="Valid subject", message="A valid feedback message."
    )
    with pytest.raises(HTTPException) as error:
        await create_feedback(
            FakeFeedbackSession(),
            _feedback_user(),
            "buyer",
            body,
            _artifact_settings(**settings),
            diagnostics_raw=diagnostics_raw,
            screenshot_raw=screenshot_raw,
            screenshot_failure_code=screenshot_failure_code,
            client_release_sha="test-release",
            request_id="request-1",
        )
    assert error.value.detail["code"] == expected


@pytest.mark.asyncio
async def test_feedback_service_cleans_up_after_storage_and_canonicalization_failures(monkeypatch):
    body = FeedbackSubmissionIn(
        category="bug", subject="Valid subject", message="A valid feedback message."
    )
    settings = _artifact_settings()

    monkeypatch.setattr(
        "app.modules.feedback.service.put_storage_object", AsyncMock(return_value=False)
    )
    with pytest.raises(HTTPException) as storage_error:
        await create_feedback(
            FakeFeedbackSession(),
            _feedback_user(),
            "buyer",
            body,
            settings,
            diagnostics_raw=_empty_diagnostics(),
            screenshot_raw=None,
            screenshot_failure_code="SCREENSHOT_CAPTURE_FAILED",
            client_release_sha="release",
            request_id="request",
        )
    assert storage_error.value.status_code == 503
    assert storage_error.value.detail["code"] == "ARTIFACT_STORAGE_UNAVAILABLE"

    monkeypatch.setattr(
        "app.modules.feedback.service.canonicalize_diagnostics",
        Mock(side_effect=ValueError("DIAGNOSTICS_INVALID")),
    )
    delete = AsyncMock(return_value=True)
    monkeypatch.setattr("app.modules.feedback.service.delete_storage_object", delete)
    with pytest.raises(HTTPException) as invalid_error:
        await create_feedback(
            FakeFeedbackSession(),
            _feedback_user(),
            "buyer",
            body,
            settings,
            diagnostics_raw=_empty_diagnostics(),
            screenshot_raw=None,
            screenshot_failure_code="SCREENSHOT_CAPTURE_FAILED",
            client_release_sha="release",
            request_id="request",
        )
    assert invalid_error.value.detail["code"] == "DIAGNOSTICS_INVALID"
    delete.assert_not_awaited()
    monkeypatch.setattr(
        "app.modules.feedback.service.canonicalize_diagnostics", canonicalize_diagnostics
    )

    image = BytesIO()
    Image.new("RGB", (4, 4), "red").save(image, format="PNG")
    put = AsyncMock(side_effect=[True, False])
    monkeypatch.setattr("app.modules.feedback.service.put_storage_object", put)
    with pytest.raises(HTTPException) as screenshot_error:
        await create_feedback(
            FakeFeedbackSession(),
            _feedback_user(),
            "buyer",
            body,
            settings,
            diagnostics_raw=_empty_diagnostics(),
            screenshot_raw=image.getvalue(),
            screenshot_failure_code=None,
            client_release_sha="release",
            request_id="request",
        )
    assert screenshot_error.value.detail["code"] == "ARTIFACT_STORAGE_UNAVAILABLE"
    assert delete.await_count == 1


@pytest.mark.asyncio
async def test_feedback_service_logs_and_cleans_up_unexpected_failures(monkeypatch):
    body = FeedbackSubmissionIn(
        category="bug", subject="Valid subject", message="A valid feedback message."
    )
    monkeypatch.setattr(
        "app.modules.feedback.service.put_storage_object", AsyncMock(return_value=True)
    )
    monkeypatch.setattr(
        "app.modules.feedback.service.delete_storage_object", AsyncMock(return_value=True)
    )
    monkeypatch.setattr(
        "app.modules.feedback.service.queue_email",
        AsyncMock(side_effect=RuntimeError("mail unavailable")),
    )
    log = Mock()
    monkeypatch.setattr("app.modules.feedback.service.log_event", log)

    with pytest.raises(HTTPException) as error:
        await create_feedback(
            FakeFeedbackSession(),
            _feedback_user(),
            "buyer",
            body,
            _artifact_settings(),
            diagnostics_raw=_empty_diagnostics(),
            screenshot_raw=None,
            screenshot_failure_code="SCREENSHOT_CAPTURE_FAILED",
            client_release_sha="release",
            request_id="request",
        )
    assert error.value.detail["code"] == "FEEDBACK_SUBMISSION_FAILED"
    assert log.call_args.kwargs["error_type"] == "RuntimeError"

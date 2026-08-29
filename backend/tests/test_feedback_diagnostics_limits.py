import json
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.main import app
from app.modules.buyers.models import User
from app.modules.feedback import super_admin_router
from app.modules.feedback.diagnostics import canonicalize_diagnostics
from app.modules.feedback.schemas import FeedbackSubmissionIn
from app.modules.feedback.service import create_feedback
from app.platform.auth.dependencies import get_current_portal_user
from app.platform.auth.jwt_verifier import get_current_identity
from app.platform.settings.config import settings
from starlette.requests import Request

from .conftest import FakeResult, FakeSession

FIXED_CREATED_AT = datetime(2026, 8, 23, tzinfo=timezone.utc)


class FeedbackSession:
    def __init__(self):
        self.added = []

    def add(self, value):
        self.added.append(value)

    async def flush(self):
        entry = self.added[0]
        entry.id = 42
        entry.created_at = FIXED_CREATED_AT
        entry.updated_at = FIXED_CREATED_AT


def _payload(events=None):
    return {
        "schemaVersion": 1,
        "generatedAt": "2026-08-23T00:00:00Z",
        "pagePath": "/catalog",
        "client": {"releaseSha": "client-release", "appVersion": "test", "language": "en"},
        "capture": {"screenshotStatus": "not_available", "diagnosticsStatus": "captured"},
        "events": events or [],
    }


def _settings(**overrides):
    values = {
        "feedback_notification_email": "ops@example.test",
        "super_admin_portal_url": "https://superadmin.example.test",
        "feedback_storage_bucket": "feedback-private",
        "feedback_screenshot_upload_max_bytes": 4 * 1024 * 1024,
        "feedback_screenshot_stored_max_bytes": 2 * 1024 * 1024,
        "feedback_diagnostics_max_bytes": 256 * 1024,
        "release_sha": "server-release",
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def _user():
    return User(
        id=7,
        business_name="Trade Stores",
        contact_name="Trade Buyer",
        email="buyer@example.test",
        auth_user_id="auth-7",
        role="buyer",
        status="active",
    )


def _canonicalize(raw: bytes, max_bytes: int = 1024 * 1024):
    return canonicalize_diagnostics(
        raw,
        source_portal="buyer",
        request_id="server-request",
        submitter_user_id=42,
        server_release_sha="server-release",
        feedback_created_at=FIXED_CREATED_AT,
        max_bytes=max_bytes,
    )


def _canonicalize_as_service(raw: bytes, max_bytes: int = 1024 * 1024):
    return canonicalize_diagnostics(
        raw,
        source_portal="buyer",
        request_id="request",
        submitter_user_id=7,
        server_release_sha="server-release",
        feedback_created_at=FIXED_CREATED_AT,
        max_bytes=max_bytes,
    )


def _queue_session(client, session):
    client.sessions.append(session)


def test_canonical_diagnostics_accepts_exact_limit_and_rejects_one_byte_below():
    raw = json.dumps(_payload()).encode()
    canonical, *_ = _canonicalize_as_service(raw)

    exact, *_ = _canonicalize_as_service(raw, max_bytes=len(canonical))
    assert exact == canonical
    with pytest.raises(ValueError, match="DIAGNOSTICS_TOO_LARGE"):
        _canonicalize_as_service(raw, max_bytes=len(canonical) - 1)

    with pytest.raises(ValueError, match="DIAGNOSTICS_TOO_LARGE"):
        _canonicalize_as_service(raw, max_bytes=0)


@pytest.mark.asyncio
async def test_configured_limit_below_256k_rejects_canonical_output_before_storage(monkeypatch):
    events = [
        {
            "timestamp": "2026-08-23T00:00:00Z",
            "kind": "react_error",
            "level": "error",
            "message": "m" * 1000,
            "stack": "s" * 8000,
        }
        for _ in range(10)
    ]
    raw = json.dumps(_payload(events)).encode()
    canonical, *_ = _canonicalize_as_service(raw)
    configured_limit = len(canonical) - 1
    assert len(raw) <= configured_limit < 256 * 1024

    put = AsyncMock(return_value=True)
    queued = AsyncMock()
    monkeypatch.setattr("app.modules.feedback.service.put_storage_object", put)
    monkeypatch.setattr("app.modules.feedback.service.queue_email", queued)

    with pytest.raises(Exception) as error:
        await create_feedback(
            FeedbackSession(),
            _user(),
            "buyer",
            FeedbackSubmissionIn(
                category="bug", subject="Limit", message="Testing configured limit."
            ),
            _settings(feedback_diagnostics_max_bytes=configured_limit),
            diagnostics_raw=raw,
            screenshot_raw=None,
            screenshot_failure_code="SCREENSHOT_CAPTURE_FAILED",
            client_release_sha="release",
            request_id="request",
        )

    assert error.value.detail["code"] == "DIAGNOSTICS_TOO_LARGE"
    put.assert_not_awaited()
    queued.assert_not_awaited()


@pytest.mark.asyncio
async def test_configured_limit_above_256k_allows_large_canonical_document(monkeypatch):
    events = [
        {
            "timestamp": "2026-08-23T00:00:00Z",
            "kind": "react_error",
            "level": "error",
            "message": "m" * 1000,
            "stack": "s" * 8000,
        }
        for _ in range(50)
    ]
    raw = json.dumps(_payload(events)).encode()
    canonical, *_ = _canonicalize_as_service(raw)
    configured_limit = 512 * 1024
    assert 256 * 1024 < len(canonical) <= configured_limit

    put = AsyncMock(return_value=True)
    queued = AsyncMock()
    monkeypatch.setattr("app.modules.feedback.service.put_storage_object", put)
    monkeypatch.setattr("app.modules.feedback.service.queue_email", queued)
    session = FeedbackSession()
    entry = await create_feedback(
        session,
        _user(),
        "buyer",
        FeedbackSubmissionIn(
            category="bug", subject="Large diagnostic", message="Testing large configured limit."
        ),
        _settings(feedback_diagnostics_max_bytes=configured_limit),
        diagnostics_raw=raw,
        screenshot_raw=None,
        screenshot_failure_code="SCREENSHOT_CAPTURE_FAILED",
        client_release_sha="release",
        request_id="request",
    )

    assert entry.id == 42
    diagnostic_attachment = next(
        item for item in session.added if getattr(item, "kind", None) == "diagnostics"
    )
    assert diagnostic_attachment.size_bytes == len(canonical)
    put.assert_awaited_once()
    queued.assert_awaited_once()


@pytest.mark.asyncio
async def test_service_passes_configured_limit_to_canonicalizer(monkeypatch):
    captured = {}

    def fake_canonicalize(*_args, **kwargs):
        captured.update(kwargs)
        return b"{}", SimpleNamespace(schemaVersion=1), 0, 0

    monkeypatch.setattr("app.modules.feedback.service.canonicalize_diagnostics", fake_canonicalize)
    monkeypatch.setattr(
        "app.modules.feedback.service.put_storage_object", AsyncMock(return_value=True)
    )
    monkeypatch.setattr("app.modules.feedback.service.queue_email", AsyncMock())

    await create_feedback(
        FeedbackSession(),
        _user(),
        "buyer",
        FeedbackSubmissionIn(
            category="general", subject="Propagation", message="Testing limit propagation."
        ),
        _settings(feedback_diagnostics_max_bytes=12345),
        diagnostics_raw=b"{}",
        screenshot_raw=None,
        screenshot_failure_code="SCREENSHOT_CAPTURE_FAILED",
        client_release_sha="release",
        request_id="request",
    )

    assert captured["max_bytes"] == 12345


@pytest.mark.asyncio
async def test_protected_download_uses_configured_diagnostics_limit(monkeypatch):
    attachment = SimpleNamespace(
        id=9,
        feedback_id=42,
        object_key="feedback/42/diagnostics.json",
        bucket_name="feedback-private",
        kind="diagnostics",
        mime_type="application/json",
    )
    db = SimpleNamespace(execute=AsyncMock(return_value=FakeResult(value=attachment)))
    reader = AsyncMock(return_value=(b"{}", "application/json"))
    audit = AsyncMock()
    monkeypatch.setattr(super_admin_router, "read_storage_object", reader)
    monkeypatch.setattr(super_admin_router.audit_service, "record_event", audit)
    monkeypatch.setattr(settings, "feedback_diagnostics_max_bytes", 345678)

    request = Request({"type": "http", "headers": [], "client": ("127.0.0.1", 8000)})
    response = await super_admin_router.get_feedback_attachment(
        42, 9, request, db, SimpleNamespace(id=99)
    )

    assert response.status_code == 200
    reader.assert_awaited_once_with(
        "feedback/42/diagnostics.json", bucket="feedback-private", max_bytes=345678
    )


def _valid_submission_request(diagnostics: bytes):
    return {
        "data": {
            "category": "general",
            "subject": "Authorization test",
            "message": "This is a valid authorization test submission.",
            "pagePath": "/catalog",
            "screenshotCaptureFailureCode": "SCREENSHOT_CAPTURE_FAILED",
        },
        "files": {"diagnostics": ("diagnostics.json", diagnostics, "application/json")},
    }


def test_actual_multipart_upload_over_configured_limit_is_rejected_without_storage(
    monkeypatch, client
):
    user = _user()
    previous_identity = app.dependency_overrides.get(get_current_identity)
    previous_user = app.dependency_overrides.get(get_current_portal_user)
    app.dependency_overrides[get_current_identity] = lambda: {"sub": "auth-7", "mfa": True}
    app.dependency_overrides[get_current_portal_user] = lambda: user
    storage = AsyncMock()
    monkeypatch.setattr("app.modules.feedback.service.put_storage_object", storage)
    try:
        raw = b"x" * (settings.feedback_diagnostics_max_bytes + 1)
        _queue_session(client, FakeSession([]))
        response = client.post("/api/v1/feedback", **_valid_submission_request(raw))
    finally:
        if previous_identity is None:
            app.dependency_overrides.pop(get_current_identity, None)
        else:
            app.dependency_overrides[get_current_identity] = previous_identity
        if previous_user is None:
            app.dependency_overrides.pop(get_current_portal_user, None)
        else:
            app.dependency_overrides[get_current_portal_user] = previous_user

    assert response.status_code == 422
    assert response.json()["code"] == "DIAGNOSTICS_TOO_LARGE"
    storage.assert_not_awaited()

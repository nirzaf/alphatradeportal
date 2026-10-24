import time
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.main import app
from app.modules.feedback import router as feedback_router
from app.modules.feedback.schemas import FeedbackSubmissionOut
from app.platform.auth.dependencies import get_current_portal_user
from app.platform.auth.jwt_verifier import get_current_identity
from fastapi import status

from .conftest import FakeResult, FakeSession, make_user

VALID_DIAGNOSTICS = (
    b'{"schemaVersion":1,"generatedAt":"2026-08-23T00:00:00Z","pagePath":"/catalog",'
    b'"client":{"releaseSha":"test-release","appVersion":"test","language":"en"},'
    b'"capture":{"screenshotStatus":"not_available","diagnosticsStatus":"captured"},"events":[]}'
)


def queue_session(client, session):
    client.sessions.append(session)


def _submission_request():
    return {
        "data": {
            "category": "general",
            "subject": "Authorization test",
            "message": "This is a valid authorization test submission.",
            "pagePath": "/catalog",
            "screenshotCaptureFailureCode": "SCREENSHOT_CAPTURE_FAILED",
        },
        "files": {"diagnostics": ("diagnostics.json", VALID_DIAGNOSTICS, "application/json")},
    }


def _code(response):
    detail = response.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else detail


@pytest.fixture
def auth_overrides(client):
    previous_identity = app.dependency_overrides.get(get_current_identity)
    previous_user = app.dependency_overrides.get(get_current_portal_user)

    def set_auth(user, identity):
        app.dependency_overrides[get_current_identity] = lambda: identity
        app.dependency_overrides[get_current_portal_user] = lambda: user

    yield set_auth

    if previous_identity is None:
        app.dependency_overrides.pop(get_current_identity, None)
    else:
        app.dependency_overrides[get_current_identity] = previous_identity
    if previous_user is None:
        app.dependency_overrides.pop(get_current_portal_user, None)
    else:
        app.dependency_overrides[get_current_portal_user] = previous_user


# Super Admin guards first prove the JWT's elevated session still exists.
LIVE_SUPER_ADMIN_SESSION = FakeResult("super-admin-session")


def _elevated_identity(*, sub="auth-super-admin", at=None, until=None):
    now = int(time.time())
    return {
        "sub": sub,
        "session_id": "super-admin-session",
        "super_admin_elevated": True,
        "super_admin_elevated_at": now - 30 if at is None else at,
        "super_admin_elevated_until": now + 3600 if until is None else until,
    }


def _feedback_entry():
    now = datetime(2026, 8, 23, tzinfo=timezone.utc)
    return SimpleNamespace(
        id=1,
        source_portal="buyer",
        category="general",
        subject="Authorization test",
        message="A feedback message.",
        page_path="/catalog",
        status="new",
        submitter_user_id=7,
        submitter_auth_user_id_snapshot="auth-7",
        submitter_name_snapshot="Test Buyer",
        submitter_email_snapshot="buyer@example.test",
        submitter_role_snapshot="buyer",
        submitter_business_name_snapshot="Test Business",
        internal_notes=None,
        created_at=now,
        updated_at=now,
        resolved_at=None,
        resolved_by_user_id=None,
        artifact_status="diagnostics_only",
        screenshot_capture_failure_code="SCREENSHOT_CAPTURE_FAILED",
        client_release_sha="test-release",
        diagnostic_event_count=0,
        diagnostic_error_count=0,
        diagnostics_schema_version=1,
    )


def _attachment():
    return SimpleNamespace(
        id=1,
        feedback_id=1,
        object_key="feedback/1/diagnostics.json",
        bucket_name="feedback-private",
        kind="diagnostics",
        filename="feedback-1-diagnostics.json",
        mime_type="application/json",
        size_bytes=2,
        sha256="hash",
        width=None,
        height=None,
        created_at=datetime(2026, 8, 23, tzinfo=timezone.utc),
    )


class DetailSession(FakeSession):
    def __init__(self, entry, results):
        super().__init__(results)
        self.entry = entry

    async def get(self, _model, _feedback_id):
        return self.entry


@pytest.mark.parametrize(
    ("method", "path", "kwargs"),
    [
        ("POST", "/api/v1/feedback", _submission_request()),
        ("POST", "/api/v1/admin/feedback", _submission_request()),
        ("GET", "/api/v1/super-admin/feedback", {}),
        ("GET", "/api/v1/super-admin/feedback/1", {}),
        ("PATCH", "/api/v1/super-admin/feedback/1", {"json": {"status": "resolved"}}),
        (
            "DELETE",
            "/api/v1/super-admin/feedback/1",
            {"json": {"reason": "Remove test feedback", "confirmation": "DELETE FEEDBACK #1"}},
        ),
        ("GET", "/api/v1/super-admin/feedback/1/attachments/1", {}),
    ],
)
def test_feedback_http_routes_reject_anonymous_requests(client, monkeypatch, method, path, kwargs):
    create = AsyncMock()
    monkeypatch.setattr(feedback_router, "create_feedback", create)
    queue_session(client, FakeSession([]))

    response = client.request(method, path, **kwargs)

    assert response.status_code == status.HTTP_401_UNAUTHORIZED
    assert response.status_code != status.HTTP_422_UNPROCESSABLE_CONTENT
    create.assert_not_awaited()


@pytest.mark.parametrize(
    ("account_status", "expected_code"),
    [
        ("pending", "ACCOUNT_PENDING_APPROVAL"),
        ("pending_approval", "ACCOUNT_PENDING_APPROVAL"),
        ("rejected", "ACCOUNT_REJECTED"),
        ("suspended", "ACCOUNT_SUSPENDED"),
        ("disabled", "ACCOUNT_DISABLED"),
    ],
)
def test_inactive_buyer_cannot_submit_feedback(
    client, auth_overrides, monkeypatch, account_status, expected_code
):
    buyer = make_user(user_id=7, role="buyer", status=account_status)
    auth_overrides(buyer, {"sub": "auth-7", "mfa": True})
    create = AsyncMock()
    monkeypatch.setattr(feedback_router, "create_feedback", create)
    queue_session(client, FakeSession([]))

    response = client.post("/api/v1/feedback", **_submission_request())

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert _code(response) == expected_code
    create.assert_not_awaited()


def test_admin_cannot_submit_through_buyer_endpoint(client, auth_overrides, monkeypatch):
    admin = make_user(user_id=9, role="admin", status="active")
    auth_overrides(admin, {"sub": "auth-admin", "mfa": True})
    create = AsyncMock()
    monkeypatch.setattr(feedback_router, "create_feedback", create)
    queue_session(client, FakeSession([]))

    response = client.post("/api/v1/feedback", **_submission_request())

    assert response.status_code == 403
    assert _code(response) == "INSUFFICIENT_PERMISSION"
    create.assert_not_awaited()


def test_super_admin_cannot_submit_through_buyer_endpoint(client, auth_overrides, monkeypatch):
    super_admin = make_user(user_id=99, role="super_admin", status="active")
    auth_overrides(super_admin, _elevated_identity())
    create = AsyncMock()
    monkeypatch.setattr(feedback_router, "create_feedback", create)
    queue_session(client, FakeSession([]))

    response = client.post("/api/v1/feedback", **_submission_request())

    assert response.status_code == 403
    assert _code(response) == "INSUFFICIENT_PERMISSION"
    create.assert_not_awaited()


def test_buyer_cannot_submit_through_admin_endpoint(client, auth_overrides, monkeypatch):
    buyer = make_user(user_id=7, role="buyer", status="active")
    auth_overrides(buyer, {"sub": "auth-7", "mfa": True})
    create = AsyncMock()
    monkeypatch.setattr(feedback_router, "create_feedback", create)
    queue_session(client, FakeSession([]))

    response = client.post("/api/v1/admin/feedback", **_submission_request())

    assert response.status_code == 403
    assert _code(response) == "INSUFFICIENT_PERMISSION"
    create.assert_not_awaited()


def test_admin_without_email_otp_cannot_submit_feedback(client, auth_overrides, monkeypatch):
    admin = make_user(user_id=9, role="admin", status="active")
    auth_overrides(admin, {"sub": "auth-admin", "mfa": False})
    create = AsyncMock()
    monkeypatch.setattr(feedback_router, "create_feedback", create)
    queue_session(client, FakeSession([]))

    response = client.post("/api/v1/admin/feedback", **_submission_request())

    assert response.status_code == 403
    assert _code(response) == "ADMIN_MFA_REQUIRED"
    create.assert_not_awaited()


@pytest.mark.parametrize(
    ("role", "path", "method", "kwargs"),
    [
        ("buyer", "/api/v1/super-admin/feedback", "GET", {}),
        ("buyer", "/api/v1/super-admin/feedback/1", "GET", {}),
        ("buyer", "/api/v1/super-admin/feedback/1", "PATCH", {"json": {"status": "resolved"}}),
        ("buyer", "/api/v1/super-admin/feedback/1/attachments/1", "GET", {}),
        ("admin", "/api/v1/super-admin/feedback", "GET", {}),
        ("admin", "/api/v1/super-admin/feedback/1", "GET", {}),
        ("admin", "/api/v1/super-admin/feedback/1", "PATCH", {"json": {"status": "resolved"}}),
        (
            "admin",
            "/api/v1/super-admin/feedback/1",
            "DELETE",
            {"json": {"reason": "Remove test feedback", "confirmation": "DELETE FEEDBACK #1"}},
        ),
        ("admin", "/api/v1/super-admin/feedback/1/attachments/1", "GET", {}),
    ],
)
def test_buyer_and_admin_cannot_read_or_manage_feedback(
    client, auth_overrides, role, path, method, kwargs
):
    user = make_user(user_id=7 if role == "buyer" else 9, role=role, status="active")
    auth_overrides(user, {"sub": user.auth_user_id, "mfa": True})
    queue_session(client, FakeSession([]))

    response = client.request(method, path, **kwargs)

    assert response.status_code == 403
    assert _code(response) == "INSUFFICIENT_PERMISSION"


def test_valid_buyer_submission_reaches_service_with_buyer_source(
    client, auth_overrides, monkeypatch
):
    buyer = make_user(user_id=7, role="buyer", status="active")
    auth_overrides(buyer, {"sub": "auth-7", "mfa": True})
    entry = SimpleNamespace()
    create = AsyncMock(return_value=entry)
    output = FeedbackSubmissionOut(
        id=1,
        sourcePortal="buyer",
        category="general",
        subject="Authorization test",
        status="new",
        createdAt=datetime(2026, 8, 23, tzinfo=timezone.utc),
    )
    monkeypatch.setattr(feedback_router, "create_feedback", create)
    monkeypatch.setattr(feedback_router, "to_submission_out", lambda _entry: output)
    queue_session(client, FakeSession([]))

    response = client.post("/api/v1/feedback", **_submission_request())

    assert response.status_code == 201
    assert response.json()["sourcePortal"] == "buyer"
    assert create.await_args.args[2] == "buyer"


def test_valid_admin_submission_reaches_service_with_admin_source(
    client, auth_overrides, monkeypatch
):
    admin = make_user(user_id=9, role="admin", status="active")
    auth_overrides(admin, {"sub": "auth-admin", "mfa": True, "session_id": "admin-session"})
    entry = SimpleNamespace()
    create = AsyncMock(return_value=entry)
    output = FeedbackSubmissionOut(
        id=1,
        sourcePortal="admin",
        category="general",
        subject="Authorization test",
        status="new",
        createdAt=datetime(2026, 8, 23, tzinfo=timezone.utc),
    )
    monkeypatch.setattr(feedback_router, "create_feedback", create)
    monkeypatch.setattr(feedback_router, "to_submission_out", lambda _entry: output)
    queue_session(client, FakeSession([FakeResult("admin-session")]))

    response = client.post("/api/v1/admin/feedback", **_submission_request())

    assert response.status_code == 201
    assert response.json()["sourcePortal"] == "admin"
    assert create.await_args.args[2] == "admin"


@pytest.mark.parametrize(
    ("path", "method", "kwargs"),
    [
        ("/api/v1/super-admin/feedback", "GET", {}),
        ("/api/v1/super-admin/feedback/1", "GET", {}),
        ("/api/v1/super-admin/feedback/1/attachments/1", "GET", {}),
    ],
)
def test_expired_super_admin_elevation_is_rejected(client, auth_overrides, path, method, kwargs):
    super_admin = make_user(user_id=99, role="super_admin", status="active")
    now = int(time.time())
    auth_overrides(super_admin, _elevated_identity(at=now - 3600, until=now - 1))
    queue_session(client, FakeSession([]))

    response = client.request(method, path, **kwargs)

    assert response.status_code == 403
    assert _code(response) == "SUPER_ADMIN_ELEVATION_EXPIRED"


def test_stale_super_admin_step_up_is_rejected_for_update(client, auth_overrides):
    super_admin = make_user(user_id=99, role="super_admin", status="active")
    now = int(time.time())
    auth_overrides(super_admin, _elevated_identity(at=now - 3600, until=now + 3600))
    queue_session(client, FakeSession([LIVE_SUPER_ADMIN_SESSION]))

    response = client.patch("/api/v1/super-admin/feedback/1", json={"status": "resolved"})

    assert response.status_code == 403
    assert _code(response) == "SUPER_ADMIN_STEP_UP_REQUIRED"


@pytest.mark.parametrize(
    "identity",
    [
        {
            "sub": "auth-super-admin",
            "super_admin_elevated": True,
            "super_admin_elevated_until": int(time.time()) + 3600,
        },
        {
            "sub": "auth-super-admin",
            "super_admin_elevated": True,
            "super_admin_elevated_at": int(time.time()) + 3600,
            "super_admin_elevated_until": int(time.time()) + 7200,
        },
        {
            "sub": "auth-super-admin",
            "super_admin_elevated": True,
            "super_admin_elevated_at": int(time.time()) - 100,
            "super_admin_elevated_until": int(time.time()) - 200,
        },
    ],
)
def test_malformed_super_admin_elevation_claims_are_rejected(client, auth_overrides, identity):
    super_admin = make_user(user_id=99, role="super_admin", status="active")
    auth_overrides(super_admin, identity)
    queue_session(client, FakeSession([]))

    response = client.get("/api/v1/super-admin/feedback")

    assert response.status_code == 403
    assert _code(response) in {
        "SUPER_ADMIN_ELEVATION_REQUIRED",
        "SUPER_ADMIN_ELEVATION_INVALID",
        "SUPER_ADMIN_ELEVATION_EXPIRED",
    }


def test_valid_elevated_super_admin_can_list_detail_update_and_download(
    client, auth_overrides, monkeypatch
):
    super_admin = make_user(user_id=99, role="super_admin", status="active")
    auth_overrides(super_admin, _elevated_identity())
    entry = _feedback_entry()
    attachment = _attachment()
    audit = AsyncMock()
    reader = AsyncMock(return_value=(b"{}", "application/json"))
    monkeypatch.setattr("app.modules.feedback.super_admin_router.audit_service.record_event", audit)
    monkeypatch.setattr("app.modules.feedback.super_admin_router.read_storage_object", reader)

    queue_session(
        client,
        FakeSession([LIVE_SUPER_ADMIN_SESSION, FakeResult(value=1), FakeResult(rows=[entry])]),
    )
    list_response = client.get("/api/v1/super-admin/feedback")
    assert list_response.status_code == 200

    queue_session(
        client, DetailSession(entry, [LIVE_SUPER_ADMIN_SESSION, FakeResult(rows=[attachment])])
    )
    detail_response = client.get("/api/v1/super-admin/feedback/1")
    assert detail_response.status_code == 200

    queue_session(
        client,
        FakeSession([LIVE_SUPER_ADMIN_SESSION, FakeResult(value=entry), FakeResult(rows=[])]),
    )
    update_response = client.patch("/api/v1/super-admin/feedback/1", json={"status": "resolved"})
    assert update_response.status_code == 200

    queue_session(client, FakeSession([LIVE_SUPER_ADMIN_SESSION, FakeResult(value=attachment)]))
    attachment_response = client.get("/api/v1/super-admin/feedback/1/attachments/1")
    assert attachment_response.status_code == 200
    assert attachment_response.headers["cache-control"] == "private, no-store"
    assert attachment_response.headers["x-content-type-options"] == "nosniff"
    assert (
        attachment_response.headers["content-disposition"]
        == 'attachment; filename="feedback-1-diagnostics.json"'
    )
    reader.assert_awaited_once_with(
        "feedback/1/diagnostics.json", bucket="feedback-private", max_bytes=262144
    )
    assert audit.await_count == 2


@pytest.mark.parametrize("session_valid", [True, False])
def test_catalog_staff_feedback_requires_live_verified_session(
    client, auth_overrides, monkeypatch, session_valid
):
    staff = make_user(user_id=12, role="catalog_staff", status="active")
    auth_overrides(staff, {"sub": staff.auth_user_id, "mfa": True, "session_id": "staff-session"})
    create = AsyncMock(return_value=SimpleNamespace())
    monkeypatch.setattr(feedback_router, "create_feedback", create)
    monkeypatch.setattr(
        feedback_router,
        "to_submission_out",
        lambda _entry: FeedbackSubmissionOut(
            id=12,
            sourcePortal="admin",
            category="general",
            subject="Authorization test",
            status="new",
            createdAt=datetime.now(timezone.utc),
        ),
    )
    queue_session(client, FakeSession([FakeResult("staff-session" if session_valid else None)]))
    response = client.post("/api/v1/admin/feedback", **_submission_request())
    assert response.status_code == (201 if session_valid else 401)
    if session_valid:
        assert create.await_args.args[1].role == "catalog_staff"
        assert create.await_args.args[2] == "admin"
    else:
        create.assert_not_awaited()


@pytest.mark.parametrize("reason", ["otp", "password", "disabled"])
def test_catalog_staff_feedback_rejects_unready_accounts(
    client, auth_overrides, monkeypatch, reason
):
    staff = make_user(role="catalog_staff", status="disabled" if reason == "disabled" else "active")
    staff.password_change_required = reason == "password"
    auth_overrides(
        staff, {"sub": staff.auth_user_id, "mfa": reason != "otp", "session_id": "staff-session"}
    )
    create = AsyncMock()
    monkeypatch.setattr(feedback_router, "create_feedback", create)
    queue_session(client, FakeSession([]))
    assert client.post("/api/v1/admin/feedback", **_submission_request()).status_code == 403
    create.assert_not_awaited()


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/super-admin/feedback",
        "/api/v1/super-admin/feedback/1",
        "/api/v1/super-admin/feedback/1/attachments/1",
    ],
)
def test_catalog_staff_cannot_review_feedback(client, auth_overrides, path):
    staff = make_user(role="catalog_staff")
    auth_overrides(staff, {"sub": staff.auth_user_id, "mfa": True, "session_id": "staff-session"})
    queue_session(client, FakeSession([]))
    assert client.get(path).status_code == 403

from dataclasses import dataclass

import pytest

from .conftest import FakeSession, queue_session

VALID_DIAGNOSTICS = b'{"schemaVersion":1,"generatedAt":"2026-08-23T00:00:00Z","pagePath":"/catalog","client":{"releaseSha":"test-release","appVersion":"test","language":"en"},"capture":{"screenshotStatus":"not_available","diagnosticsStatus":"captured"},"events":[]}'


@dataclass(frozen=True)
class ProtectedRouteCase:
    role: str
    method: str
    path: str
    request_kwargs: dict[str, object]


def _submission_kwargs() -> dict[str, object]:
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


PROTECTED_ROLE_ROUTES = [
    ProtectedRouteCase("buyer", "GET", "/api/v1/orders", {}),
    ProtectedRouteCase("admin", "GET", "/api/v1/admin/buyers", {}),
    ProtectedRouteCase("admin", "GET", "/api/v1/admin/products", {}),
    ProtectedRouteCase("super-admin", "GET", "/api/v1/super-admin/settings", {}),
    ProtectedRouteCase("buyer", "POST", "/api/v1/feedback", _submission_kwargs()),
    ProtectedRouteCase("admin", "POST", "/api/v1/admin/feedback", _submission_kwargs()),
    ProtectedRouteCase("super-admin", "GET", "/api/v1/super-admin/feedback", {}),
    ProtectedRouteCase("super-admin", "GET", "/api/v1/super-admin/feedback/1", {}),
    ProtectedRouteCase(
        "super-admin", "PATCH", "/api/v1/super-admin/feedback/1", {"json": {"status": "resolved"}}
    ),
    ProtectedRouteCase("super-admin", "GET", "/api/v1/super-admin/feedback/1/attachments/1", {}),
]


@pytest.mark.parametrize("case", PROTECTED_ROLE_ROUTES)
def test_protected_route_matrix_requires_authenticated_identity(client, case):
    queue_session(client, FakeSession([]))
    response = client.request(case.method, case.path, **case.request_kwargs)

    assert response.status_code == 401, (
        f"{case.method} {case.path} ({case.role}) accepted an anonymous request"
    )
    assert response.status_code != 422, (
        f"{case.method} {case.path} ({case.role}) failed body validation before auth"
    )


@pytest.mark.parametrize("authorization", ["Bearer", "Bearer not-a-jwt", "Basic not-a-bearer"])
def test_protected_route_matrix_rejects_malformed_authorization(client, authorization):
    queue_session(client, FakeSession([]))
    response = client.get("/api/v1/orders", headers={"Authorization": authorization})

    assert response.status_code == 401

import pytest
from fastapi import HTTPException

from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.administration.router import _require_confirmation
from app.platform.auth import admin_client as auth_admin_service
from app.modules.notifications import outbox as outbox_service


class FakeResponse:
    def __init__(self, status_code: int):
        self.status_code = status_code


class FakeHttpClient:
    status_code = 200
    calls: list[tuple[str, dict]] = []

    def __init__(self, *_args, **_kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def post(self, url, **kwargs):
        self.calls.append((url, kwargs))
        return FakeResponse(self.status_code)


def test_confirmation_is_trimmed_case_insensitive_and_rejects_mismatch():
    _require_confirmation("  apply settings ", "APPLY SETTINGS")
    with pytest.raises(HTTPException) as mismatch:
        _require_confirmation("wrong", "APPLY SETTINGS")
    assert mismatch.value.status_code == 422
    assert mismatch.value.detail == "CONFIRMATION_MISMATCH"


@pytest.mark.asyncio
async def test_auth_admin_single_and_batch_operations_handle_success_and_failure(monkeypatch):
    FakeHttpClient.calls = []
    FakeHttpClient.status_code = 200
    monkeypatch.setattr(auth_admin_service.httpx, "AsyncClient", FakeHttpClient)

    await auth_admin_service.invoke("auth-1", "revoke-sessions")
    await auth_admin_service.revoke_sessions_batch([])
    await auth_admin_service.revoke_sessions_batch(["auth-1", "auth-2"])
    assert len(FakeHttpClient.calls) == 2
    assert FakeHttpClient.calls[1][1]["json"] == {"authUserIds": ["auth-1", "auth-2"]}

    FakeHttpClient.status_code = 503
    with pytest.raises(auth_admin_service.AuthAdminServiceError):
        await auth_admin_service.invoke("auth-1", "revoke-sessions")
    with pytest.raises(auth_admin_service.AuthAdminServiceError):
        await auth_admin_service.revoke_sessions_batch(["auth-1"])


@pytest.mark.asyncio
async def test_outbox_delivery_records_success_and_safe_retry_failure(monkeypatch):
    entry = EmailOutbox(template="test", recipient="buyer@example.test", data_json={}, retry_count=0)

    async def successful_mail(*_args, **_kwargs):
        return None

    monkeypatch.setattr(outbox_service, "send_business_mail", successful_mail)
    assert await outbox_service.try_deliver(entry) is True
    assert entry.status == "sent"
    assert entry.sent_at is not None

    async def failed_mail(*_args, **_kwargs):
        raise RuntimeError("provider unavailable")

    monkeypatch.setattr(outbox_service, "send_business_mail", failed_mail)
    entry.status = "pending"
    entry.retry_count = outbox_service.MAX_ATTEMPTS - 1
    assert await outbox_service.try_deliver(entry) is False
    assert entry.status == "failed"
    assert entry.last_error == "provider unavailable"

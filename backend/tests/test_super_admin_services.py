import httpx
import pytest
from fastapi import HTTPException
from types import SimpleNamespace
from starlette.requests import Request

from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.administration.router import _require_confirmation
from app.platform.auth import admin_client as auth_admin_service
from app.modules.notifications import outbox as outbox_service
from app.modules.administration import router as administration_router
from app.modules.administration.schemas import (
    ReservationReconciliationRequest,
    StatusRequest,
)
from app.modules.orders import override as override_service
from app.modules.orders.lifecycle import OrderLifecycleError
from app.modules.orders.reservation_reconciliation import ReservationReconciliationError
from app.platform.auth.identity import AuthenticatedUser
from .conftest import FakeResult, FakeSession, make_user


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


@pytest.mark.asyncio
async def test_order_override_uses_the_canonical_lifecycle_and_maps_invalid_edges(monkeypatch):
    actor = AuthenticatedUser(id=9, business_name="Operations", contact_name="Root", role="super_admin", status="active")
    order = SimpleNamespace(id=7)
    calls = []

    async def transition(*_args, **kwargs):
        calls.append(kwargs)
        return SimpleNamespace(order=order)

    monkeypatch.setattr(override_service, "transition_order_lifecycle", transition)
    result = await override_service.override_decision(
        object(), order_id=7, decision="approved", actor=actor,
        reason="Reviewed supporting documents", request_id="req-7", ip_address="127.0.0.1",
    )
    assert result is order
    assert calls == [{
        "order_id": 7,
        "to_status": "approved",
        "actor_id": 9,
        "actor_role": "super_admin",
        "reason": "Reviewed supporting documents",
        "request_id": "req-7",
        "ip_address": "127.0.0.1",
        "allow_override": True,
    }]

    async def reject_transition(*_args, **_kwargs):
        raise OrderLifecycleError("INVALID_ORDER_STATUS_TRANSITION")

    monkeypatch.setattr(override_service, "transition_order_lifecycle", reject_transition)
    with pytest.raises(override_service.OrderOverrideError) as error:
        await override_service.override_decision(
            object(), order_id=7, decision="rejected", actor=actor,
            reason="Reviewed supporting documents", request_id=None, ip_address=None,
        )
    assert error.value.code == "ORDER_DECISION_NOT_OVERRIDEABLE"

    async def missing_order(*_args, **_kwargs):
        raise OrderLifecycleError("ORDER_NOT_FOUND")

    monkeypatch.setattr(override_service, "transition_order_lifecycle", missing_order)
    with pytest.raises(override_service.OrderOverrideError) as missing:
        await override_service.override_decision(
            object(), order_id=99, decision="approved", actor=actor,
            reason="Reviewed supporting documents", request_id=None, ip_address=None,
        )
    assert missing.value.code == "ORDER_NOT_FOUND"


def _request() -> Request:
    return Request({
        "type": "http",
        "method": "PATCH",
        "path": "/api/v1/super-admin/users/1/status",
        "headers": [(b"x-request-id", b"req-status")],
        "client": ("127.0.0.1", 1234),
    })


class ScalarSession:
    def __init__(self, value):
        self.value = value

    async def scalar(self, *_args, **_kwargs):
        return self.value


@pytest.mark.asyncio
async def test_reservation_reconciliation_route_delegates_success(monkeypatch):
    actor = make_user(user_id=9, role="super_admin", status="active")
    body = ReservationReconciliationRequest(
        reservation_active=True,
        reason="Historical inventory ledger confirms ownership",
        confirmation="RECONCILE AT-LEGACY-9",
    )
    calls = []

    async def reconcile(*_args, **kwargs):
        calls.append(kwargs)
        return SimpleNamespace(
            order_number="AT-LEGACY-9",
            inventory_reservation_active=True,
        )

    monkeypatch.setattr(
        administration_router, "reconcile_inventory_reservation", reconcile
    )
    response = await administration_router.reconcile_order_reservation(
        71, body, _request(), ScalarSession("AT-LEGACY-9"), actor
    )

    assert response == {
        "ok": True,
        "order_number": "AT-LEGACY-9",
        "reservation_active": True,
    }
    assert calls == [{
        "order_id": 71,
        "reservation_active": True,
        "actor_id": 9,
        "reason": "Historical inventory ledger confirms ownership",
        "request_id": "req-status",
        "ip_address": "127.0.0.1",
    }]


@pytest.mark.asyncio
async def test_reservation_reconciliation_route_rejects_missing_order():
    actor = make_user(user_id=9, role="super_admin", status="active")
    body = ReservationReconciliationRequest(
        reservation_active=False,
        reason="Historical inventory ledger confirms no reservation",
        confirmation="RECONCILE AT-MISSING",
    )
    with pytest.raises(HTTPException) as error:
        await administration_router.reconcile_order_reservation(
            999, body, _request(), ScalarSession(None), actor
        )
    assert error.value.status_code == 404
    assert error.value.detail == "ORDER_NOT_FOUND"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("code", "status_code"),
    [
        ("ORDER_NOT_FOUND", 404),
        ("INVENTORY_RESERVATION_STATE_ALREADY_RECONCILED", 409),
    ],
)
async def test_reservation_reconciliation_route_maps_service_errors(
    monkeypatch, code, status_code
):
    actor = make_user(user_id=9, role="super_admin", status="active")
    body = ReservationReconciliationRequest(
        reservation_active=False,
        reason="Historical inventory ledger was reviewed",
        confirmation="RECONCILE AT-LEGACY-9",
    )

    async def reject(*_args, **_kwargs):
        raise ReservationReconciliationError(code)

    monkeypatch.setattr(
        administration_router, "reconcile_inventory_reservation", reject
    )
    with pytest.raises(HTTPException) as error:
        await administration_router.reconcile_order_reservation(
            71, body, _request(), ScalarSession("AT-LEGACY-9"), actor
        )
    assert error.value.status_code == status_code
    assert error.value.detail == code


@pytest.mark.asyncio
async def test_super_admin_buyer_status_uses_canonical_lifecycle(monkeypatch):
    buyer = make_user(user_id=1, status="pending_approval")
    actor = make_user(user_id=9, role="super_admin", status="active")
    db = FakeSession([FakeResult(buyer)])
    calls = []

    async def no_op(*_args, **_kwargs):
        return None

    async def transition(*_args, **kwargs):
        calls.append(kwargs)
        return SimpleNamespace(changed=True, revoke_sessions=True, auth_user_id=buyer.auth_user_id)

    monkeypatch.setattr(administration_router, "_lock_super_admin_changes", no_op)
    monkeypatch.setattr(administration_router, "_require_user_confirmation", no_op)
    monkeypatch.setattr(administration_router, "transition_buyer_account", transition)
    monkeypatch.setattr(administration_router, "revoke_buyer_sessions_after_commit", no_op)

    response = await administration_router.update_user_status(
        1,
        StatusRequest(status="active", reason="Registration was verified", confirmation="USER 1"),
        _request(),
        db,
        actor,
    )
    assert response == {"ok": True}
    assert calls[0]["actor_role"] == "super_admin"
    assert calls[0]["request_id"] == "req-status"


@pytest.mark.asyncio
async def test_super_admin_status_maps_lifecycle_errors_and_handles_nonbuyers(monkeypatch):
    actor = make_user(user_id=9, role="super_admin", status="active")

    async def no_op(*_args, **_kwargs):
        return None

    async def invalid(*_args, **_kwargs):
        raise administration_router.BuyerLifecycleError("INVALID_BUYER_STATUS_TRANSITION")

    monkeypatch.setattr(administration_router, "_lock_super_admin_changes", no_op)
    monkeypatch.setattr(administration_router, "_require_user_confirmation", no_op)
    monkeypatch.setattr(administration_router, "transition_buyer_account", invalid)
    with pytest.raises(HTTPException) as lifecycle_error:
        await administration_router.update_user_status(
            1,
            StatusRequest(status="active", reason="Registration was verified", confirmation="USER 1"),
            _request(),
            FakeSession([FakeResult(make_user(user_id=1, status="pending_approval"))]),
            actor,
        )
    assert lifecycle_error.value.status_code == 409

    admin = make_user(user_id=2, role="admin", status="active")
    with pytest.raises(HTTPException) as rejected_admin:
        await administration_router.update_user_status(
            2,
            StatusRequest(status="rejected", reason="Registration was rejected", confirmation="USER 2"),
            _request(),
            FakeSession([FakeResult(admin)]),
            actor,
        )
    assert rejected_admin.value.status_code == 422

    unchanged = await administration_router.update_user_status(
        2,
        StatusRequest(status="active", reason="Status remains active", confirmation="USER 2"),
        _request(),
        FakeSession([FakeResult(admin)]),
        actor,
    )
    assert unchanged == {"ok": True}


@pytest.mark.asyncio
async def test_super_admin_nonbuyer_restriction_persists_reason_audit_and_revocation(monkeypatch):
    actor = make_user(user_id=9, role="super_admin", status="active")
    admin = make_user(user_id=2, role="admin", status="active")
    db = FakeSession([FakeResult(admin)])
    calls = []

    async def no_op(*_args, **_kwargs):
        return None

    async def audit(*_args, **kwargs):
        calls.append(kwargs)

    async def revoke(target):
        calls.append({"revoked": target.id})

    monkeypatch.setattr(administration_router, "_lock_super_admin_changes", no_op)
    monkeypatch.setattr(administration_router, "_require_user_confirmation", no_op)
    monkeypatch.setattr(administration_router, "_guard_target", no_op)
    monkeypatch.setattr(administration_router.audit_service, "record_event", audit)
    monkeypatch.setattr(
        administration_router,
        "_revoke_sessions_after_status_commit",
        lambda target, request_id=None: revoke(target),
    )
    response = await administration_router.update_user_status(
        2,
        StatusRequest(status="disabled", reason="Access removed by security review", confirmation="USER 2"),
        _request(),
        db,
        actor,
    )
    assert response == {"ok": True}
    assert admin.status == "disabled"
    assert admin.status_reason == "Access removed by security review"
    assert any(call.get("event_type") == "super_admin_user_status_changed" for call in calls)
    assert {"revoked": 2} in calls


def test_super_admin_status_reason_rejects_whitespace_only_input():
    with pytest.raises(ValueError):
        StatusRequest(status="disabled", reason="          ", confirmation="USER 2")


@pytest.mark.asyncio
async def test_post_commit_status_revocation_treats_transport_failure_as_best_effort(monkeypatch):
    target = make_user(user_id=2, role="admin", status="disabled")

    async def unavailable(*_args, **_kwargs):
        raise httpx.ConnectError(
            "auth unavailable",
            request=httpx.Request("POST", "http://auth.test/revoke"),
        )

    monkeypatch.setattr(administration_router, "auth_invoke", unavailable)
    await administration_router._revoke_sessions_after_status_commit(
        target,
        request_id="req-transport",
    )

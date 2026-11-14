from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from app.modules.administration import router as administration_router
from app.modules.administration.router import _require_confirmation
from app.modules.administration.runtime_settings import SystemSetting
from app.modules.administration.schemas import (
    ImageEnhancementReprocessRequest,
    ReasonRequest,
    SettingPatch,
    StatusRequest,
)
from app.modules.buyers.lifecycle import BuyerTransitionResult
from app.modules.catalog.models import (
    Product,
    ProductImage,
    ProductImageEnhancement,
    ProductImageJob,
)
from app.modules.notifications import outbox as outbox_service
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.orders import override as override_service
from app.modules.orders.lifecycle import OrderLifecycleError
from app.modules.orders.models import Order
from app.platform.auth import admin_client as auth_admin_service
from app.platform.auth.identity import AuthenticatedUser
from app.platform.storage.image_processing import ImageEnhancementError
from fastapi import HTTPException
from starlette.requests import Request

from .conftest import FakeResult, FakeSession, make_user


class OrderListSession(FakeSession):
    async def scalar(self, *_args, **_kwargs):
        statement = _args[0] if _args else None
        self.statements.append(statement)
        return self.results.pop(0).value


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


@pytest.mark.asyncio
async def test_system_health_reports_image_provider_configuration_for_enabled_and_disabled_states(
    monkeypatch,
):
    class HealthResponse:
        is_success = True
        status_code = 200

    class HealthClient:
        def __init__(self, *_args, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, _url):
            return HealthResponse()

    monkeypatch.setattr(administration_router.httpx, "AsyncClient", HealthClient)
    monkeypatch.setattr(
        administration_router,
        "get_image_provider_api_key",
        AsyncMock(return_value="configured-key"),
    )

    base_values = {
        "image_enhancement_model": "gemini-3.1-flash-lite-image",
        "image_enhancement_enabled": True,
    }
    enabled_db = FakeSession([FakeResult(value=0) for _ in range(6)])
    monkeypatch.setattr(administration_router, "get_values", AsyncMock(return_value=base_values))
    enabled = await administration_router.system_health(enabled_db, make_user(role="super_admin"))
    assert enabled["checks"]["gemini"] == "configured"

    disabled_db = FakeSession([FakeResult(value=0) for _ in range(6)])
    monkeypatch.setattr(
        administration_router,
        "get_values",
        AsyncMock(
            return_value={
                "image_enhancement_model": "gemini-3.1-flash-lite-image",
                "image_enhancement_enabled": False,
            }
        ),
    )
    disabled = await administration_router.system_health(disabled_db, make_user(role="super_admin"))
    assert disabled["checks"]["gemini"] == "disabled"


def test_confirmation_is_trimmed_case_insensitive_and_rejects_mismatch():
    _require_confirmation("  apply settings ", "APPLY SETTINGS")
    with pytest.raises(HTTPException) as mismatch:
        _require_confirmation("wrong", "APPLY SETTINGS")
    assert mismatch.value.status_code == 422
    assert mismatch.value.detail == "CONFIRMATION_MISMATCH"


@pytest.mark.asyncio
async def test_settings_reject_inventory_activation_before_any_writes(monkeypatch):
    db = FakeSession([])
    db.execute = AsyncMock(
        return_value=FakeResult(value=SystemSetting(key="enable_inventory", value_json=False))
    )
    audit = AsyncMock()
    monkeypatch.setattr(administration_router.audit_service, "record_event", audit)
    body = SettingPatch(
        values={"buyer_maintenance_mode": True, "enable_inventory": True},
        reason="Enable inventory",
        confirmation="APPLY SETTINGS",
    )
    request = Request({"type": "http", "method": "PATCH", "path": "/", "headers": []})
    with pytest.raises(HTTPException) as error:
        await administration_router.patch_settings(body, request, db, make_user(role="super_admin"))
    assert error.value.status_code == 409
    assert error.value.detail == "INVENTORY_ACTIVATION_REQUIRED"
    assert db.added == []
    audit.assert_not_awaited()


@pytest.mark.asyncio
async def test_settings_reject_inventory_activation_when_setting_is_absent(monkeypatch):
    db = FakeSession([])
    db.execute = AsyncMock(return_value=FakeResult(value=None))
    audit = AsyncMock()
    monkeypatch.setattr(administration_router.audit_service, "record_event", audit)
    monkeypatch.setitem(administration_router.SETTING_DEFAULTS, "enable_inventory", False)
    body = SettingPatch(
        values={"enable_inventory": True},
        reason="Enable inventory",
        confirmation="APPLY SETTINGS",
    )
    request = Request({"type": "http", "method": "PATCH", "path": "/", "headers": []})
    with pytest.raises(HTTPException, match="INVENTORY_ACTIVATION_REQUIRED"):
        await administration_router.patch_settings(body, request, db, make_user(role="super_admin"))
    assert db.added == []
    audit.assert_not_awaited()


@pytest.mark.asyncio
async def test_settings_accept_unchanged_enabled_inventory_and_unrelated_update(monkeypatch):
    current = SystemSetting(key="enable_inventory", value_json=True)
    db = FakeSession([])
    db.execute = AsyncMock(
        side_effect=[FakeResult(value=current), FakeResult(value=current), FakeResult(value=None)]
    )
    audit = AsyncMock()
    monkeypatch.setattr(administration_router.audit_service, "record_event", audit)
    monkeypatch.setattr(administration_router, "get_values", AsyncMock(return_value={}))
    body = SettingPatch(
        values={"enable_inventory": True, "buyer_maintenance_mode": True},
        reason="Update settings",
        confirmation="APPLY SETTINGS",
    )
    request = Request({"type": "http", "method": "PATCH", "path": "/", "headers": []})
    await administration_router.patch_settings(body, request, db, make_user(role="super_admin"))
    assert db.added[0].key == "buyer_maintenance_mode"
    assert audit.await_args.kwargs["new"] == {
        "enable_inventory": True,
        "buyer_maintenance_mode": True,
    }


@pytest.mark.asyncio
async def test_webhook_receiver_setting_is_saved_without_leaking_url_to_audit(monkeypatch):
    url = "https://receiver.example/orders"
    db = FakeSession([FakeResult(None)])
    audit = AsyncMock()
    monkeypatch.setattr(administration_router.audit_service, "record_event", audit)
    monkeypatch.setattr(administration_router, "get_values", AsyncMock(return_value={}))
    body = SettingPatch(
        values={"order_webhook_receiver_url": url},
        reason="Prepare future receiver",
        confirmation="APPLY SETTINGS",
    )
    request = Request({"type": "http", "method": "PATCH", "path": "/", "headers": []})
    await administration_router.patch_settings(body, request, db, make_user(role="super_admin"))
    assert db.added[0].key == "order_webhook_receiver_url"
    assert db.added[0].value_json == url
    assert audit.await_args.kwargs["new"] == {"order_webhook_receiver_url": "updated"}
    assert administration_router.settings.order_webhook_enabled is False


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
    entry = EmailOutbox(
        template="test", recipient="buyer@example.test", data_json={}, retry_count=0
    )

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
    actor = AuthenticatedUser(
        id=9, business_name="Operations", contact_name="Root", role="super_admin", status="active"
    )
    order = SimpleNamespace(id=7)
    calls = []

    async def transition(*_args, **kwargs):
        calls.append(kwargs)
        return SimpleNamespace(order=order)

    monkeypatch.setattr(override_service, "transition_order_lifecycle", transition)
    result = await override_service.override_decision(
        object(),
        order_id=7,
        decision="approved",
        actor=actor,
        reason="Reviewed supporting documents",
        request_id="req-7",
        ip_address="127.0.0.1",
    )
    assert result is order
    assert calls == [
        {
            "order_id": 7,
            "to_status": "approved",
            "actor_id": 9,
            "actor_role": "super_admin",
            "reason": "Reviewed supporting documents",
            "request_id": "req-7",
            "ip_address": "127.0.0.1",
            "allow_override": True,
        }
    ]

    async def reject_transition(*_args, **_kwargs):
        raise OrderLifecycleError("INVALID_ORDER_STATUS_TRANSITION")

    monkeypatch.setattr(override_service, "transition_order_lifecycle", reject_transition)
    with pytest.raises(override_service.OrderOverrideError) as error:
        await override_service.override_decision(
            object(),
            order_id=7,
            decision="rejected",
            actor=actor,
            reason="Reviewed supporting documents",
            request_id=None,
            ip_address=None,
        )
    assert error.value.code == "ORDER_DECISION_NOT_OVERRIDEABLE"

    async def missing_order(*_args, **_kwargs):
        raise OrderLifecycleError("ORDER_NOT_FOUND")

    monkeypatch.setattr(override_service, "transition_order_lifecycle", missing_order)
    with pytest.raises(override_service.OrderOverrideError) as missing:
        await override_service.override_decision(
            object(),
            order_id=99,
            decision="approved",
            actor=actor,
            reason="Reviewed supporting documents",
            request_id=None,
            ip_address=None,
        )
    assert missing.value.code == "ORDER_NOT_FOUND"


@pytest.mark.asyncio
async def test_super_admin_order_listing_supports_all_statuses_and_rejects_unknown_filters():
    created_at = datetime.now(timezone.utc)
    orders = [
        Order(
            id=1,
            order_number="AT-ALL-1",
            buyer_id=1,
            total_amount=Decimal("100.00"),
            status="submitted",
            item_count=1,
            business_name="Buyer One",
            contact_name="Contact One",
            currency="LKR",
            created_at=created_at,
        ),
        Order(
            id=2,
            order_number="AT-ALL-2",
            buyer_id=1,
            total_amount=Decimal("200.00"),
            status="approved",
            item_count=2,
            business_name="Buyer Two",
            contact_name="Contact Two",
            currency="LKR",
            created_at=created_at,
        ),
    ]
    all_orders = OrderListSession([FakeResult(value=2), FakeResult(rows=orders)])
    result = await administration_router.list_eligible_orders(
        all_orders, make_user(role="super_admin"), search=" AT-ALL- "
    )
    assert result["totalCount"] == 2
    assert {item["status"] for item in result["items"]} == {"submitted", "approved"}
    assert result["items"][0]["impact"] is None
    assert result["items"][1]["impact"]["next_status"] == "rejected"

    approved = OrderListSession([FakeResult(value=1), FakeResult(rows=[orders[1]])])
    filtered = await administration_router.list_eligible_orders(
        approved, make_user(role="super_admin"), decision="approved"
    )
    assert filtered["totalCount"] == 1
    assert filtered["items"][0]["status"] == "approved"

    with pytest.raises(HTTPException) as invalid:
        await administration_router.list_eligible_orders(
            OrderListSession([]), make_user(role="super_admin"), decision="unknown"
        )
    assert invalid.value.status_code == 422
    assert invalid.value.detail == "INVALID_ORDER_STATUS"


@pytest.mark.asyncio
async def test_super_admin_image_enhancement_audit_exposes_verified_model_evidence():
    created_at = datetime(2026, 8, 28, 8, 30, tzinfo=timezone.utc)
    product = Product(
        id=7,
        sku="TEA-7",
        name="Premium Tea",
        category="Beverages",
        price=Decimal("100.00"),
    )
    image = ProductImage(
        id=1,
        product_id=7,
        url="https://cdn.example.test/products/tea.jpg",
        position=0,
    )
    enhancement = ProductImageEnhancement(
        id=2,
        product_image_id=1,
        source_sha256="a" * 64,
        status="pending_approval",
        model="mai-image-2-5-flash",
        prompt_version="test-v1",
        candidate_url="https://cdn.example.test/products/tea-candidate.webp",
        created_at=created_at,
        updated_at=created_at,
    )
    job = ProductImageJob(
        id=3,
        enhancement_id=2,
        idempotency_key="audit-key",
        status="completed",
        attempts=1,
        model="mai-image-2-5-flash",
        provider="azure-mai",
        executed_model="mai-image-2-5-flash",
        provider_model="mai-image-2-5-flash",
        model_verification_status="verified",
        model_verified_at=created_at,
        diagnostics=[
            {
                "attempt": 1,
                "occurredAt": "2026-08-28T08:29:00+00:00",
                "stage": "provider_request",
                "errorCode": "MAI_REQUEST_REJECTED",
                "attemptDurationMs": 321,
                "provider": "azure-mai",
                "providerHttpStatus": 400,
                "providerRequestId": "request-1234",
                "providerErrorCode": "InvalidImage",
                "providerDurationMs": 298,
            }
        ],
        created_at=created_at,
        updated_at=created_at,
    )
    db = FakeSession([FakeResult(value=1), FakeResult(rows=[(enhancement, image, product, job)])])

    result = await administration_router.image_enhancement_audit(
        request=_request(),
        db=db,
        _super_admin=make_user(user_id=9, role="super_admin"),
        page=1,
        limit=25,
        search=None,
        model=None,
        source="product",
        status="verified",
        image_id=None,
    )

    assert result["totalCount"] == 1
    item = result["items"][0]
    assert item["requestedModel"] == "mai-image-2-5-flash"
    assert item["executedModel"] == "mai-image-2-5-flash"
    assert item["provider"] == "azure-mai"
    assert item["providerModel"] == "mai-image-2-5-flash"
    assert item["modelVerificationStatus"] == "verified"
    assert item["modelVerificationMethods"] == [
        "queue_model",
        "provider_request",
        "provider_response",
    ]
    assert item["attemptDiagnostics"][0]["providerRequestId"] == "request-1234"


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "PATCH",
            "path": "/api/v1/super-admin/users/1/status",
            "headers": [(b"x-request-id", b"req-status")],
            "client": ("127.0.0.1", 1234),
        }
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("handler", "action"),
    [
        (administration_router.reset_user_mfa, "reset-mfa"),
        (administration_router.emergency_password_reset, "password-reset"),
    ],
)
@pytest.mark.parametrize("notification_sent", [True, False])
async def test_super_admin_credential_handlers_forward_reason_and_auth_owned_receipt(
    monkeypatch, handler, action, notification_sent
):
    actor = make_user(user_id=9, role="super_admin")
    target = make_user(user_id=1, role="admin")
    identity = {"sub": actor.auth_user_id, "session_id": "super-admin-session"}
    body = ReasonRequest(
        reason="  Security recovery requested by verified account owner  ",
        confirmation="USER 1",
    )
    db = FakeSession([FakeResult(target)])
    receipt = {
        "ok": notification_sent,
        "security_committed": True,
        "notification_sent": notification_sent,
        "cutoff": db.clock_timestamp.isoformat(),
        "revoked_count": 2,
    }
    bridge = AsyncMock(return_value=receipt)
    audit = AsyncMock()
    monkeypatch.setattr(administration_router, "credential_security_bridge", bridge)
    monkeypatch.setattr(administration_router.audit_service, "record_event", audit)

    result = await handler(target.id, body, _request(), identity, db, actor)

    assert result == receipt
    bridge.assert_awaited_once_with(
        db,
        identity=identity,
        actor=actor,
        target=target,
        scope="super_admin",
        action=action,
        reason="Security recovery requested by verified account owner",
    )
    audit.assert_not_awaited()
    assert db.added == []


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
        return BuyerTransitionResult(True, "pending_approval", "active", buyer.auth_user_id, False)

    cleanup = AsyncMock(return_value="not_required")

    monkeypatch.setattr(administration_router, "_lock_super_admin_changes", no_op)
    monkeypatch.setattr(administration_router, "_require_user_confirmation", no_op)
    monkeypatch.setattr(administration_router, "transition_buyer_account", transition)
    monkeypatch.setattr(administration_router, "revoke_buyer_sessions_after_commit", cleanup)

    response = await administration_router.update_user_status(
        1,
        StatusRequest(status="active", reason="Registration was verified", confirmation="USER 1"),
        _request(),
        db,
        actor,
    )
    assert response == {"ok": True, "cleanup_status": "not_required"}
    cleanup.assert_awaited_once()
    assert cleanup.await_args.kwargs == {"buyer_id": buyer.id, "request_id": "req-status"}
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
            StatusRequest(
                status="active", reason="Registration was verified", confirmation="USER 1"
            ),
            _request(),
            FakeSession([FakeResult(make_user(user_id=1, status="pending_approval"))]),
            actor,
        )
    assert lifecycle_error.value.status_code == 409

    admin = make_user(user_id=2, role="admin", status="active")
    with pytest.raises(HTTPException) as rejected_admin:
        await administration_router.update_user_status(
            2,
            StatusRequest(
                status="rejected", reason="Registration was rejected", confirmation="USER 2"
            ),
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
        return "success"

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
        StatusRequest(
            status="disabled", reason="Access removed by security review", confirmation="USER 2"
        ),
        _request(),
        db,
        actor,
    )
    assert response == {"ok": True, "cleanup_status": "success"}
    assert admin.status == "disabled"
    assert admin.status_reason == "Access removed by security review"
    assert admin.sessions_valid_after == db.clock_timestamp
    assert admin.access_version == 2
    assert any(call.get("event_type") == "super_admin_user_status_changed" for call in calls)
    assert {"revoked": 2} in calls


def test_super_admin_status_reason_rejects_whitespace_only_input():
    with pytest.raises(ValueError):
        StatusRequest(status="disabled", reason="          ", confirmation="USER 2")


@pytest.mark.asyncio
async def test_post_commit_status_revocation_treats_transport_failure_as_best_effort(monkeypatch):
    target = make_user(user_id=2, role="admin", status="disabled")
    target.sessions_valid_after = datetime(2026, 10, 29, tzinfo=timezone.utc)
    attempts = []

    async def unavailable(*args, **kwargs):
        attempts.append((args, kwargs))
        raise httpx.ConnectError(
            "auth unavailable",
            request=httpx.Request("POST", "http://auth.test/revoke"),
        )

    monkeypatch.setattr(administration_router, "auth_invoke", unavailable)
    cleanup = await administration_router._revoke_sessions_after_status_commit(
        target,
        request_id="req-transport",
    )
    assert cleanup == "cleanup_pending"
    assert attempts == [
        (
            (target.auth_user_id, "revoke-sessions"),
            {"payload": {"cutoff": target.sessions_valid_after.isoformat()}},
        )
    ]
    assert target.status == "disabled"


@pytest.mark.asyncio
async def test_super_admin_reprocess_rejects_uncertain_dispatch_without_audit(monkeypatch):
    db = FakeSession([FakeResult(rows=[7])])
    enqueue = AsyncMock(side_effect=ImageEnhancementError("IMAGE_DISPATCH_UNCERTAIN"))
    audit = AsyncMock()
    monkeypatch.setattr(administration_router, "enqueue_product_images", enqueue)
    monkeypatch.setattr(administration_router.audit_service, "record_event", audit)
    body = ImageEnhancementReprocessRequest(
        product_ids=[7],
        force=True,
        reason="Review uncertain provider request",
        confirmation="REPROCESS 1 PRODUCTS",
    )
    request = Request({"type": "http", "method": "POST", "path": "/", "headers": []})

    with pytest.raises(HTTPException) as error:
        await administration_router.reprocess_image_enhancements(
            body, request, db, make_user(role="super_admin")
        )

    assert error.value.status_code == 409
    assert error.value.detail == "IMAGE_DISPATCH_UNCERTAIN"
    enqueue.assert_awaited_once_with(db, 7, force=True, requested_by=1)
    audit.assert_not_awaited()


@pytest.mark.asyncio
async def test_super_admin_reprocess_preserves_other_image_enhancement_errors(monkeypatch):
    db = FakeSession([FakeResult(rows=[7])])
    failure = ImageEnhancementError("IMAGE_PROVIDER_UNAVAILABLE")
    monkeypatch.setattr(
        administration_router,
        "enqueue_product_images",
        AsyncMock(side_effect=failure),
    )
    body = ImageEnhancementReprocessRequest(
        product_ids=[7],
        force=True,
        reason="Review image provider availability",
        confirmation="REPROCESS 1 PRODUCTS",
    )
    request = Request({"type": "http", "method": "POST", "path": "/", "headers": []})

    with pytest.raises(ImageEnhancementError) as error:
        await administration_router.reprocess_image_enhancements(
            body, request, db, make_user(role="super_admin")
        )

    assert error.value is failure

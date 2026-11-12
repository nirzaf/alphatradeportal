from datetime import datetime, timezone

import pytest
from app.modules.buyers.lifecycle import (
    BUYER_TRANSITIONS,
    BuyerLifecycleError,
    BuyerTransitionResult,
    revoke_buyer_sessions_after_commit,
    transition_buyer_account,
)
from app.modules.buyers.models import UserStatus
from app.modules.notifications.email_outbox import EmailOutbox
from app.modules.notifications.models import Notification
from app.modules.notifications.sms_outbox import SmsOutbox
from app.platform.auth.admin_client import AuthAuditLog

from .conftest import FakeResult, FakeSession, make_user

VALID_TRANSITIONS = sorted(
    (previous, current)
    for previous, next_statuses in BUYER_TRANSITIONS.items()
    for current in next_statuses
)


@pytest.mark.asyncio
@pytest.mark.parametrize(("previous", "current"), VALID_TRANSITIONS)
async def test_buyer_transition_matrix_has_one_durable_side_effect_set(previous, current):
    buyer = make_user(status=previous)
    buyer.phone = "+94770000001"
    buyer.language_preference = "si"
    reason = (
        "Reviewed by operations"
        if current in {"rejected", "suspended", "disabled"} or previous == "rejected"
        else None
    )
    admin = make_user(user_id=2, role="admin", status="active")
    session = FakeSession([FakeResult(rows=[admin])])

    result = await transition_buyer_account(
        session,
        buyer=buyer,
        to_status=current,
        actor_id=9,
        actor_role="admin",
        reason=reason,
        request_id="req-buyer-lifecycle",
    )

    assert result.changed is True
    assert buyer.status == current
    requires_fresh_login = current in {"rejected", "suspended", "disabled"} or (
        previous in {"rejected", "suspended", "disabled"} and current == "active"
    )
    assert result.revoke_sessions is requires_fresh_login
    assert buyer.access_version == (2 if requires_fresh_login else 1)
    assert buyer.sessions_valid_after == (session.clock_timestamp if requires_fresh_login else None)
    assert result.sessions_valid_after == buyer.sessions_valid_after
    assert buyer.status_changed_at is not None
    assert buyer.status_reason == (
        reason if current in {"rejected", "suspended", "disabled"} else None
    )
    assert len([entry for entry in session.added if isinstance(entry, AuthAuditLog)]) == 1
    notifications = [entry for entry in session.added if isinstance(entry, Notification)]
    assert {entry.user_id for entry in notifications} == {buyer.id, admin.id}
    assert len(notifications) == 2
    recipient_query = next(
        statement for statement in session.statements if "portal_users.role" in str(statement)
    )
    assert recipient_query.compile().params == {"role_1": "admin", "status_1": "active"}
    assert len([entry for entry in session.added if isinstance(entry, EmailOutbox)]) == 1
    sms = [entry for entry in session.added if isinstance(entry, SmsOutbox)]
    assert len(sms) == 1
    assert sms[0].language == "si"


@pytest.mark.asyncio
async def test_buyer_same_status_is_an_idempotent_noop():
    buyer = make_user(status="active")
    changed_at = datetime(2026, 8, 1, tzinfo=timezone.utc)
    buyer.status_changed_at = changed_at
    buyer.sessions_valid_after = changed_at
    session = FakeSession([])

    result = await transition_buyer_account(
        session,
        buyer=buyer,
        to_status="active",
        actor_id=9,
        actor_role="admin",
    )

    assert result.changed is False
    assert buyer.status_changed_at == changed_at
    assert buyer.sessions_valid_after == changed_at
    assert buyer.access_version == 1
    assert session.statements == []
    assert session.added == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("previous", "current"),
    [("active", "rejected"), ("rejected", "suspended"), ("disabled", "rejected")],
)
async def test_illegal_buyer_transitions_are_rejected(previous, current):
    buyer = make_user(status=previous)
    with pytest.raises(BuyerLifecycleError, match="INVALID_BUYER_STATUS_TRANSITION"):
        await transition_buyer_account(
            FakeSession([]),
            buyer=buyer,
            to_status=current,
            actor_id=9,
            actor_role="admin",
            reason="Not permitted",
        )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("previous", "current"),
    [
        ("pending_approval", "rejected"),
        ("active", "suspended"),
        ("active", "disabled"),
        ("rejected", "active"),
    ],
)
async def test_required_buyer_transition_reasons(previous, current):
    with pytest.raises(BuyerLifecycleError, match="BUYER_STATUS_REASON_REQUIRED"):
        await transition_buyer_account(
            FakeSession([]),
            buyer=make_user(status=previous),
            to_status=current,
            actor_id=9,
            actor_role="admin",
            reason="   ",
        )


@pytest.mark.asyncio
@pytest.mark.parametrize("phone", [None, "+94770000001"])
async def test_buyer_transition_reports_email_or_sms_queue_only_when_present(phone):
    buyer = make_user(status="pending_approval", email="auth-1@phone.invalid")
    buyer.phone = phone
    session = FakeSession([FakeResult(rows=[])])
    result = await transition_buyer_account(
        session,
        buyer=buyer,
        to_status="active",
        actor_id=9,
        actor_role="admin",
    )
    assert not any(isinstance(entry, EmailOutbox) for entry in session.added)
    assert len([entry for entry in session.added if isinstance(entry, SmsOutbox)]) == int(
        bool(phone)
    )
    assert result.notification_queued is bool(phone)
    assert [entry.user_id for entry in session.added if isinstance(entry, Notification)] == [
        buyer.id
    ]


@pytest.mark.asyncio
async def test_super_admin_actor_keeps_distinct_buyer_and_admin_staff_notifications():
    buyer = make_user(status="pending_approval")
    admin = make_user(user_id=2, role="admin", status="active")
    session = FakeSession([FakeResult(rows=[admin])])

    await transition_buyer_account(
        session,
        buyer=buyer,
        to_status="active",
        actor_id=9,
        actor_role="super_admin",
    )

    notifications = [entry for entry in session.added if isinstance(entry, Notification)]
    buyer_notification = next(entry for entry in notifications if entry.user_id == buyer.id)
    staff_notification = next(entry for entry in notifications if entry.user_id == admin.id)
    assert buyer_notification.title_key == "notificationBuyerAccountApprovedTitle"
    assert buyer_notification.body_key == "notificationBuyerAccountApprovedBody"
    assert staff_notification.title_key == "notificationBuyerApprovedTitle"
    assert staff_notification.body_key == "notificationBuyerApprovedBody"
    assert {entry.user_id for entry in notifications} == {buyer.id, admin.id}
    audit = next(entry for entry in session.added if isinstance(entry, AuthAuditLog))
    assert audit.actor_user_id == 9
    assert audit.metadata_json["actor_role"] == "super_admin"


@pytest.mark.asyncio
async def test_session_revoke_failure_does_not_change_authoritative_status(monkeypatch):
    cutoff = datetime(2026, 10, 29, tzinfo=timezone.utc)
    attempted = []

    async def fail_revoke(*args, **kwargs):
        attempted.append((args, kwargs))
        raise RuntimeError("auth unavailable")

    monkeypatch.setattr("app.modules.buyers.lifecycle.auth_invoke", fail_revoke)
    result = BuyerTransitionResult(True, "active", "disabled", "auth-1", True, cutoff)
    cleanup = await revoke_buyer_sessions_after_commit(result, buyer_id=1, request_id="req-1")
    assert cleanup == "cleanup_pending"
    assert attempted == [
        (("auth-1", "revoke-sessions"), {"payload": {"cutoff": cutoff.isoformat()}})
    ]
    assert result.current_status == "disabled"


def test_rejected_is_a_first_class_user_status():
    assert UserStatus.rejected.value == "rejected"

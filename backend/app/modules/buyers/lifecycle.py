"""Canonical buyer business-account lifecycle and durable side effects."""

from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.models import User
from app.modules.notifications.public import (
    buyer_account_status_sms,
    create_notification,
    queue_email,
    queue_sms,
)
from app.platform.auth.admin_client import AuthAuditLog
from app.platform.auth.admin_client import invoke as auth_invoke
from app.platform.auth.policy import policy_lock
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.observability.observability import log_event
from app.platform.observability.redaction import redact_sensitive

BUYER_STATUSES = {
    "email_unverified",
    "pending",
    "pending_approval",
    "active",
    "rejected",
    "suspended",
    "disabled",
}

BUYER_TRANSITIONS: dict[str, set[str]] = {
    "email_unverified": {"pending_approval", "active", "rejected"},
    "pending": {"active", "rejected"},
    "pending_approval": {"active", "rejected"},
    "active": {"suspended", "disabled"},
    "suspended": {"active", "disabled"},
    "disabled": {"active"},
    "rejected": {"active"},
}

RESTRICTIVE_STATUSES = {"rejected", "suspended", "disabled"}


class BuyerLifecycleError(RuntimeError):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class BuyerTransitionResult:
    changed: bool
    previous_status: str
    current_status: str
    auth_user_id: str | None
    revoke_sessions: bool
    sessions_valid_after: datetime | None = None
    notification_queued: bool = False


@dataclass(frozen=True)
class BuyerMessageMetadata:
    buyer_title: str
    buyer_body: str
    buyer_title_key: str
    buyer_body_key: str
    staff_title: str
    staff_body: str
    staff_title_key: str
    staff_body_key: str
    email_template: str


def _reason_required(previous_status: str, next_status: str) -> bool:
    return next_status in RESTRICTIVE_STATUSES or (
        previous_status == "rejected" and next_status == "active"
    )


def _usable_email(value: str | None) -> str | None:
    email = (value or "").strip().lower()
    if not email or email.endswith("@phone.invalid"):
        return None
    return email


def _message_metadata(previous_status: str, next_status: str) -> BuyerMessageMetadata:
    initial_approval = next_status == "active" and previous_status in {
        "email_unverified",
        "pending",
        "pending_approval",
    }
    if next_status == "active":
        if initial_approval:
            return BuyerMessageMetadata(
                "Your account is approved",
                "Your buyer account has been approved.",
                "notificationBuyerAccountApprovedTitle",
                "notificationBuyerAccountApprovedBody",
                "Buyer approved",
                "The buyer account is approved and can use the portal.",
                "notificationBuyerApprovedTitle",
                "notificationBuyerApprovedBody",
                "application-approved",
            )
        return BuyerMessageMetadata(
            "Your account is active again",
            "Your buyer account is active again.",
            "notificationBuyerAccountReactivatedTitle",
            "notificationBuyerAccountReactivatedBody",
            "Buyer account reactivated",
            "The buyer account is active again.",
            "notificationBuyerReactivatedTitle",
            "notificationBuyerReactivatedBody",
            "account-reactivated",
        )
    if next_status == "rejected":
        return BuyerMessageMetadata(
            "Your application was not approved",
            "Your buyer application was not approved.",
            "notificationBuyerAccountRejectedTitle",
            "notificationBuyerAccountRejectedBody",
            "Buyer application rejected",
            "The buyer application was rejected.",
            "notificationBuyerRejectedTitle",
            "notificationBuyerRejectedBody",
            "application-rejected",
        )
    if next_status == "suspended":
        return BuyerMessageMetadata(
            "Your account is suspended",
            "Your buyer account has been suspended.",
            "notificationBuyerAccountSuspendedTitle",
            "notificationBuyerAccountSuspendedBody",
            "Buyer account suspended",
            "The buyer account is currently unavailable.",
            "notificationBuyerSuspendedTitle",
            "notificationBuyerSuspendedBody",
            "account-suspended",
        )
    if next_status == "disabled":
        return BuyerMessageMetadata(
            "Your account is disabled",
            "Your buyer account is unavailable.",
            "notificationBuyerAccountDisabledTitle",
            "notificationBuyerAccountDisabledBody",
            "Buyer account disabled",
            "The buyer account was disabled.",
            "notificationBuyerDisabledTitle",
            "notificationBuyerDisabledBody",
            "account-disabled",
        )
    return BuyerMessageMetadata(
        "Your application was received",
        "Your buyer application is awaiting review.",
        "notificationBuyerAccountApplicationTitle",
        "notificationBuyerAccountApplicationBody",
        "Buyer application received",
        "The buyer application is awaiting review.",
        "notificationBuyerApplicationTitle",
        "notificationBuyerApplicationBody",
        "application-received",
    )


async def transition_buyer_account(
    db: AsyncSession,
    *,
    buyer: User,
    to_status: str,
    actor_id: int | None,
    actor_role: str,
    reason: str | None = None,
    request_id: str | None = None,
    ip_address: str | None = None,
) -> BuyerTransitionResult:
    """Apply one validated Buyer transition and all transactional side effects."""
    if buyer.role != "buyer":
        raise BuyerLifecycleError("BUYER_ACCOUNT_REQUIRED")
    previous_status = buyer.status
    if previous_status not in BUYER_STATUSES or to_status not in BUYER_STATUSES:
        raise BuyerLifecycleError("INVALID_BUYER_STATUS")
    if previous_status == to_status:
        return BuyerTransitionResult(False, previous_status, to_status, buyer.auth_user_id, False)
    if to_status not in BUYER_TRANSITIONS.get(previous_status, set()):
        raise BuyerLifecycleError("INVALID_BUYER_STATUS_TRANSITION")

    normalized_reason = (reason or "").strip() or None
    if _reason_required(previous_status, to_status) and not normalized_reason:
        raise BuyerLifecycleError("BUYER_STATUS_REASON_REQUIRED")
    if normalized_reason and len(normalized_reason) > 500:
        raise BuyerLifecycleError("BUYER_STATUS_REASON_TOO_LONG")

    # All callers acquire the common policy lock before target row locks.
    # Re-entrant acquisition keeps direct service transactions fail closed.
    cutoff = None
    if (
        to_status in RESTRICTIVE_STATUSES
        or previous_status in RESTRICTIVE_STATUSES
        and to_status == "active"
    ):
        await policy_lock(db, exclusive=True)
        cutoff = (await db.execute(select(func.clock_timestamp()))).scalar_one()
        buyer.sessions_valid_after = cutoff
        buyer.access_version = (buyer.access_version or 1) + 1
    buyer.status = to_status
    buyer.status_reason = normalized_reason if to_status in RESTRICTIVE_STATUSES else None
    buyer.status_changed_at = datetime.now(timezone.utc)

    db.add(
        AuthAuditLog(
            auth_user_id=buyer.auth_user_id,
            portal_user_id=buyer.id,
            actor_user_id=actor_id,
            event_type="buyer_status_changed",
            outcome="success",
            ip_address=ip_address,
            metadata_json=redact_sensitive(
                {
                    "previous_status": previous_status,
                    "status": to_status,
                    "reason": normalized_reason,
                    "actor_role": actor_role,
                }
            ),
        )
    )
    await record_audit_event(
        db,
        event_type="buyer_status_changed",
        actor_id=actor_id,
        target_type="portal_user",
        target_id=buyer.id,
        previous={"status": previous_status},
        new={"status": to_status},
        reason=normalized_reason,
        request_id=request_id,
        ip_address=ip_address,
    )

    message = _message_metadata(previous_status, to_status)
    variables = {
        "businessName": buyer.business_name or "Buyer",
        "reason": normalized_reason or "",
    }
    await create_notification(
        db,
        user_id=buyer.id,
        notification_type="buyer_status",
        title=message.buyer_title,
        body=message.buyer_body,
        title_key=message.buyer_title_key,
        body_key=message.buyer_body_key,
        variables=variables,
        entity_type="buyer",
        entity_id=str(buyer.id),
    )
    administrators = (
        (
            await db.execute(
                select(User).where(
                    User.role == "admin",
                    User.status == "active",
                )
            )
        )
        .scalars()
        .all()
    )
    for recipient in administrators:
        await create_notification(
            db,
            user_id=recipient.id,
            notification_type="buyer_status",
            title=message.staff_title,
            body=message.staff_body,
            title_key=message.staff_title_key,
            body_key=message.staff_body_key,
            variables=variables,
            entity_type="buyer",
            entity_id=str(buyer.id),
        )

    language = (
        buyer.language_preference if buyer.language_preference in {"en", "si", "ta"} else "en"
    )
    email = await queue_email(
        db,
        message.email_template,
        _usable_email(buyer.email),
        {
            "name": buyer.contact_name or "",
            "businessName": buyer.business_name or "",
            "reason": normalized_reason or "",
        },
        language=language,
        entity_type="buyer",
        entity_id=buyer.id,
    )
    sms = await queue_sms(
        db,
        buyer.phone,
        buyer_account_status_sms(to_status, normalized_reason, language),
        purpose="buyer-account-status",
        language=language,
        entity_type="buyer",
        entity_id=buyer.id,
    )

    log_event(
        action="buyer.status.changed",
        status=200,
        level="INFO",
        status_code=200,
        message="Buyer account status changed",
        buyer_id=buyer.id,
        previous_status=previous_status,
        new_status=to_status,
        actor_id=actor_id,
        actor_role=actor_role,
        request_id=request_id,
    )
    return BuyerTransitionResult(
        True,
        previous_status,
        to_status,
        buyer.auth_user_id,
        cutoff is not None,
        cutoff,
        notification_queued=email is not None or sms is not None,
    )


async def revoke_buyer_sessions_after_commit(
    result: BuyerTransitionResult,
    *,
    buyer_id: int,
    request_id: str | None,
) -> str:
    """Best-effort defense in depth after portal state is authoritative."""
    if not result.changed or not result.revoke_sessions or not result.auth_user_id:
        return "not_required"
    try:
        if result.sessions_valid_after is None:
            raise RuntimeError("Captured session cutoff is required")
        await auth_invoke(
            result.auth_user_id,
            "revoke-sessions",
            payload={"cutoff": result.sessions_valid_after.isoformat()},
        )
    except Exception:  # noqa: BLE001 - status remains authoritative
        log_event(
            action="buyer.sessions.revoke_failed",
            status=502,
            level="ERROR",
            status_code=502,
            message="Buyer sessions could not be revoked after restrictive status change",
            buyer_id=buyer_id,
            request_id=request_id,
        )

        return "cleanup_pending"
    return "success"

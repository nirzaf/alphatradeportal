"""Canonical buyer business-account lifecycle and durable side effects."""

from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.models import User
from app.modules.notifications.public import (
    buyer_account_status_sms,
    create_notification,
    queue_email,
    queue_sms,
)
from app.platform.auth.admin_client import AuthAuditLog, invoke as auth_invoke
from app.platform.observability.audit import record_event as record_audit_event
from app.platform.observability.observability import log_event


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


def _reason_required(previous_status: str, next_status: str) -> bool:
    return next_status in RESTRICTIVE_STATUSES or (
        previous_status == "rejected" and next_status == "active"
    )


def _usable_email(value: str | None) -> str | None:
    email = (value or "").strip().lower()
    if not email or email.endswith("@phone.invalid"):
        return None
    return email


def _message_metadata(previous_status: str, next_status: str) -> tuple[str, str, str, str, str]:
    initial_approval = next_status == "active" and previous_status in {
        "email_unverified",
        "pending",
        "pending_approval",
    }
    if next_status == "active":
        if initial_approval:
            return (
                "Buyer account approved",
                "Your buyer account has been approved.",
                "notificationBuyerApprovedTitle",
                "notificationBuyerApprovedBody",
                "application-approved",
            )
        return (
            "Buyer account reactivated",
            "Your buyer account is active again.",
            "notificationBuyerReactivatedTitle",
            "notificationBuyerReactivatedBody",
            "account-reactivated",
        )
    if next_status == "rejected":
        return (
            "Buyer application rejected",
            "Your buyer application was not approved.",
            "notificationBuyerRejectedTitle",
            "notificationBuyerRejectedBody",
            "application-rejected",
        )
    if next_status == "suspended":
        return (
            "Buyer account suspended",
            "Your buyer account has been suspended.",
            "notificationBuyerSuspendedTitle",
            "notificationBuyerSuspendedBody",
            "account-suspended",
        )
    if next_status == "disabled":
        return (
            "Buyer account disabled",
            "Your buyer account is unavailable.",
            "notificationBuyerDisabledTitle",
            "notificationBuyerDisabledBody",
            "account-disabled",
        )
    return (
        "Buyer application received",
        "Your buyer application is awaiting review.",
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
            metadata_json={
                "previous_status": previous_status,
                "status": to_status,
                "reason": normalized_reason,
                "actor_role": actor_role,
            },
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

    title, body, title_key, body_key, email_template = _message_metadata(
        previous_status, to_status
    )
    variables = {
        "businessName": buyer.business_name or "Buyer",
        "reason": normalized_reason or "",
    }
    await create_notification(
        db,
        user_id=buyer.id,
        notification_type="buyer_status",
        title=title,
        body=body,
        title_key=title_key,
        body_key=body_key,
        variables=variables,
        entity_type="buyer",
        entity_id=str(buyer.id),
    )
    administrators = (
        await db.execute(
            select(User).where(
                User.role.in_(["admin", "super_admin"]),
                User.status == "active",
            )
        )
    ).scalars().all()
    for recipient in administrators:
        await create_notification(
            db,
            user_id=recipient.id,
            notification_type="buyer_status",
            title=title,
            body=body,
            title_key=title_key,
            body_key=body_key,
            variables=variables,
            entity_type="buyer",
            entity_id=str(buyer.id),
        )

    language = buyer.language_preference if buyer.language_preference in {"en", "si", "ta"} else "en"
    await queue_email(
        db,
        email_template,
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
    await queue_sms(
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
        to_status in RESTRICTIVE_STATUSES,
    )


async def revoke_buyer_sessions_after_commit(
    result: BuyerTransitionResult,
    *,
    buyer_id: int,
    request_id: str | None,
) -> None:
    """Best-effort defense in depth after portal state is authoritative."""
    if not result.changed or not result.revoke_sessions or not result.auth_user_id:
        return
    try:
        await auth_invoke(result.auth_user_id, "revoke-sessions")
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

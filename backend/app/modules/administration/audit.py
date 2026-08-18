"""Business audit trail helpers (spec §16).

Events are append-only. Never pass sensitive values (passwords, tokens,
MFA secrets) into previous/new values.
"""
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.administration.audit_event import AuditEvent
from app.platform.observability.redaction import redact_sensitive


async def record_event(
    db: AsyncSession,
    *,
    event_type: str,
    actor_id: int | None = None,
    target_type: str | None = None,
    target_id: str | int | None = None,
    previous: dict[str, Any] | None = None,
    new: dict[str, Any] | None = None,
    reason: str | None = None,
    request_id: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
) -> None:
    db.add(
        AuditEvent(
            event_type=event_type,
            actor_id=actor_id,
            target_type=target_type,
            target_id=str(target_id) if target_id is not None else None,
            previous_values=redact_sensitive(previous),
            new_values=redact_sensitive(new),
            reason=redact_sensitive(reason),
            request_id=request_id,
            ip_address=ip_address,
            user_agent=user_agent,
        )
    )

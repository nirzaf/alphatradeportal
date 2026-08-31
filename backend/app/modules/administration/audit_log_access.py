"""Shared audit-ledger recording for privileged administration reads."""

from typing import Any

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.platform.auth.admin_client import AuthAuditLog


def audit_log_access(
    db: AsyncSession,
    *,
    actor_id: int,
    event: str,
    outcome: str,
    request: Request,
    metadata: dict[str, Any],
) -> None:
    db.add(
        AuthAuditLog(
            auth_user_id=None,
            portal_user_id=actor_id,
            actor_user_id=actor_id,
            event_type=event,
            outcome=outcome,
            ip_address=request.client.host if request.client else None,
            user_agent=request.headers.get("user-agent"),
            metadata_json=metadata,
        )
    )

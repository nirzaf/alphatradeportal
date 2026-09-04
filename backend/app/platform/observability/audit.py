"""General business audit trail (spec §16).

Events are append-only. Never pass sensitive values (passwords, tokens,
MFA secrets) into previous/new values.
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, BigInteger, DateTime, String, Text, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base
from app.platform.observability.redaction import redact_sensitive


class AuditEvent(Base):
    """General business audit trail (spec §16). Append-only."""

    __tablename__ = "audit_events"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    event_type: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    actor_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, index=True)
    target_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    previous_values: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    new_values: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(512), nullable=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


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
    """Record an audited business event in the database."""
    support = db.info.get("support_identity")
    if isinstance(support, dict):
        actor_id = support["actor_id"]
        new = {**(new or {}), "support": support}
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


record_audit_event = record_event

"""Durable, low-cardinality worker liveness records.

The queue rows expose the heartbeat of an active job, but they cannot tell the
operator whether an idle worker is still alive.  This small table gives the
cockpit a durable service-group heartbeat without exposing host details or
requiring a second monitoring system.
"""

from __future__ import annotations

import re
import socket
from datetime import datetime, timezone

from sqlalchemy import DateTime, String
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base, async_session
from app.platform.queueing import worker_identity


class WorkerHeartbeat(Base):
    """Latest liveness record for one supervised worker group."""

    __tablename__ = "worker_heartbeats"

    worker_name: Mapped[str] = mapped_column(String(80), primary_key=True)
    worker_group: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    heartbeat_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


def heartbeat_worker_name(worker_group: str) -> str:
    """Build a bounded, non-sensitive identity for a worker service group."""
    raw = worker_identity(f"worker-{worker_group}") or socket.gethostname()
    safe = re.sub(r"[^A-Za-z0-9_.:-]", "-", raw)
    return safe[:80] or f"worker-{worker_group}"[:80]


async def touch_worker_heartbeat(
    worker_group: str,
    *,
    worker_name: str | None = None,
    db: AsyncSession | None = None,
) -> None:
    """Persist one heartbeat using a short, independent database session.

    A caller may provide a session for deterministic tests or a transaction it
    already owns.  The worker loop intentionally leaves this unset so a stuck
    queue transaction cannot prevent the liveness record from advancing.
    """
    name = (worker_name or heartbeat_worker_name(worker_group)).strip()[:80]
    group = re.sub(r"[^A-Za-z0-9_.:-]", "-", worker_group.strip())[:40]
    now = datetime.now(timezone.utc)

    if db is None:
        async with async_session() as owned_session:
            await touch_worker_heartbeat(worker_group, worker_name=name, db=owned_session)
            await owned_session.commit()
        return

    session = db
    bind = session.get_bind()
    dialect = bind.dialect.name if bind is not None else "postgresql"
    insert = sqlite_insert if dialect == "sqlite" else pg_insert
    statement = (
        insert(WorkerHeartbeat)
        .values(
            worker_name=name,
            worker_group=group,
            heartbeat_at=now,
            updated_at=now,
        )
        .on_conflict_do_update(
            index_elements=[WorkerHeartbeat.worker_name],
            set_={
                "worker_group": group,
                "heartbeat_at": now,
                "updated_at": now,
            },
        )
    )
    await session.execute(statement)


__all__ = ["WorkerHeartbeat", "heartbeat_worker_name", "touch_worker_heartbeat"]

"""Private append-only order notes; never part of the shared buyer projection."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, String, Text, func
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, validates

from app.platform.database.database import Base


class OrderOperationalNote(Base):
    __tablename__ = "order_operational_notes"
    __table_args__ = (
        CheckConstraint(
            "char_length(body) BETWEEN 1 AND 2000 AND char_length(btrim(body, E' \\t\\n\\r')) > 0",
            name="order_note_body_length",
        ),
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="order_note_request_hash"),
        Index("ix_order_notes_order_time_id", "order_id", "created_at", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    order_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("orders.id", ondelete="RESTRICT"), nullable=False
    )
    body: Mapped[str] = mapped_column(Text, nullable=False)
    # Deliberately no user FK/cascade: recorded authorship survives account removal.
    actor_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    actor_name_snapshot: Mapped[str | None] = mapped_column(String(120), nullable=True)
    operator_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    operator_name_snapshot: Mapped[str | None] = mapped_column(String(120), nullable=True)
    operation_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False, unique=True)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    @validates("body")
    def validate_body(self, _key: str, value: str) -> str:
        if not isinstance(value, str) or "\x00" in value:
            raise ValueError("INPUT_INVALID")
        value = value.strip()
        if not 1 <= len(value) <= 2000:
            raise ValueError("INPUT_INVALID")
        return value

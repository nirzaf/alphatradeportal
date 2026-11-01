"""Assigned tasks and retained, append-only operational evidence."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.platform.database.database import Base


class InternalTask(Base):
    __tablename__ = "internal_tasks"
    __table_args__ = (
        CheckConstraint(
            "char_length(title) <= 160 AND char_length(btrim(title, E' \\t\\n\\r')) > 0",
            name="internal_task_title",
        ),
        CheckConstraint("priority IN ('low','normal','high')", name="internal_task_priority"),
        CheckConstraint(
            "status IN ('pending','in_progress','blocked','completed')", name="internal_task_status"
        ),
        CheckConstraint("version > 0", name="internal_task_version"),
        CheckConstraint(
            "(status='completed' AND completed_at IS NOT NULL AND completed_by IS NOT NULL) "
            "OR (status<>'completed' AND completed_at IS NULL AND completed_by IS NULL)",
            name="internal_task_completion",
        ),
        Index("ix_internal_task_assignee_status_time", "assignee_id", "status", "created_at", "id"),
        Index("ix_internal_task_manager_status_time", "status", "created_at", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str] = mapped_column(String(2000), nullable=False, server_default="")
    assignee_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    priority: Mapped[str] = mapped_column(String(8), nullable=False, server_default="normal")
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reminder_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False, server_default="pending")
    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT")
    )
    order_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("orders.id", ondelete="RESTRICT")
    )
    product_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("products.id", ondelete="RESTRICT")
    )
    location_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("inventory_locations.id", ondelete="RESTRICT")
    )


class TaskHistory(Base):
    __tablename__ = "task_history"
    __table_args__ = (
        CheckConstraint(
            "action IN ('created','edited','assigned','transitioned','context_changed')",
            name="task_history_action",
        ),
        CheckConstraint("jsonb_typeof(new_json)='object'", name="task_history_new"),
        CheckConstraint(
            "previous_json IS NULL OR jsonb_typeof(previous_json)='object'",
            name="task_history_previous",
        ),
        Index("ix_task_history_task_time", "task_id", "created_at", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    task_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("internal_tasks.id", ondelete="RESTRICT"), nullable=False
    )
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    actor_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    actor_name_snapshot: Mapped[str] = mapped_column(String(120), nullable=False)
    previous_json: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    new_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    reason: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class TaskOperation(Base):
    __tablename__ = "task_operations"
    __table_args__ = (
        CheckConstraint(
            "action IN ('create','transition','context')", name="task_operation_action"
        ),
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="task_operation_hash"),
        CheckConstraint("jsonb_typeof(result_json)='object'", name="task_operation_result"),
    )

    operation_id: Mapped[UUID] = mapped_column(primary_key=True)
    actor_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    task_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("internal_tasks.id", ondelete="RESTRICT"), nullable=False
    )
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    result_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class TaskComment(Base):
    """Append-only, identity-bound discussion attached to an internal task."""

    __tablename__ = "task_comments"
    __table_args__ = (
        CheckConstraint("char_length(body) BETWEEN 1 AND 1000", name="task_comment_body_length"),
        CheckConstraint("request_hash ~ '^[0-9a-f]{64}$'", name="task_comment_request_hash"),
        UniqueConstraint("operation_id", name="uq_task_comment_operation"),
        Index("ix_task_comments_task_time", "task_id", "created_at", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    operation_id: Mapped[UUID] = mapped_column(nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    task_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("internal_tasks.id", ondelete="RESTRICT"), nullable=False
    )
    author_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    author_name_snapshot: Mapped[str] = mapped_column(String(120), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class TaskReminderReceipt(Base):
    """One in-app due reminder per task assignment and due-time occurrence."""

    __tablename__ = "task_reminder_receipts"
    __table_args__ = (
        UniqueConstraint("task_id", "assignee_id", "due_at", name="uq_task_reminder_occurrence"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    task_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("internal_tasks.id", ondelete="RESTRICT"), nullable=False
    )
    assignee_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("portal_users.id", ondelete="RESTRICT"), nullable=False
    )
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

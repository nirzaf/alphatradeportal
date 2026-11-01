"""Boundary validation for new assigned-task commands."""

from uuid import uuid4

import pytest
from app.modules.tasks.schemas import TaskCreate, TaskPatch
from pydantic import ValidationError


def task_create(**changes):
    return {
        "operation_id": str(uuid4()),
        "title": " Review delivery ",
        "assignee_id": "42",
        "reason": "Delegating this task",
        **changes,
    }


def test_task_create_validates_canonical_ids_utc_and_unknown_fields():
    task = TaskCreate(**task_create(due_at="2026-10-30T12:00:00+05:30"))
    assert task.title == "Review delivery"
    assert task.due_at.isoformat() == "2026-10-30T06:30:00+00:00"
    for changes in (
        {"assignee_id": "01"},
        {"assignee_id": "0"},
        {"assignee_id": "9" * 100},
        {"due_at": "2026-10-30T12:00:00"},
        {"due_at": 1234},
        {"title": "  "},
        {"priority": "urgent"},
        {"reminder_enabled": "true"},
        {"reminder_enabled": True},
        {"reason": "short"},
        {"status": "completed"},
        {"operation_id": str(uuid4()).upper()},
    ):
        with pytest.raises(ValidationError):
            TaskCreate(**task_create(**changes))


def test_task_patch_omission_and_explicit_due_date_clear_are_distinct():
    base = {"expected_version": 1, "reason": "Updating this task"}
    patch = TaskPatch(**base, title="New title")
    assert "due_at" not in patch.model_fields_set
    patch = TaskPatch(**base, due_at=None)
    assert "due_at" in patch.model_fields_set and patch.due_at is None
    with pytest.raises(ValidationError):
        TaskPatch(**base, reminder_enabled=None)
    for changes in ({}, {"title": None}, {"priority": None}, {"expected_version": True}):
        with pytest.raises(ValidationError):
            TaskPatch(**(base | changes))

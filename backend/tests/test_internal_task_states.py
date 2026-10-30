"""The task transition matrix is independent of business workflows."""

import itertools
from uuid import uuid4

import pytest
from app.modules.tasks.schemas import TaskTransition
from app.modules.tasks.state_machine import TASK_TRANSITIONS, validate_task_transition
from pydantic import ValidationError


@pytest.mark.parametrize("source,target", list(itertools.product(TASK_TRANSITIONS, repeat=2)))
def test_task_transition_matrix_all_source_target_pairs(source, target):
    if source == target:
        assert validate_task_transition(source, target, manager=False) is False
    elif target in TASK_TRANSITIONS[source]:
        assert validate_task_transition(source, target, manager=True) is True
        if source == "completed":
            with pytest.raises(PermissionError):
                validate_task_transition(source, target, manager=False)
        else:
            assert validate_task_transition(source, target, manager=False) is True
    else:
        with pytest.raises(ValueError, match="INVALID_TRANSITION"):
            validate_task_transition(source, target, manager=True)


def test_transition_schema_rejects_invalid_reason_and_identifiers():
    valid = {"operation_id": str(uuid4()), "expected_version": 1, "to_status": "blocked"}
    assert TaskTransition(**valid).reason is None
    for changes in (
        {"reason": "short"},
        {"reason": "\x00" * 10},
        {"to_status": "unknown"},
        {"expected_version": True},
        {"operation_id": str(uuid4()).upper()},
        {"other": "ignored"},
    ):
        with pytest.raises(ValidationError):
            TaskTransition(**(valid | changes))

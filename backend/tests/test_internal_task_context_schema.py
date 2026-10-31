"""Wire validation for typed task context references."""

import uuid

import pytest
from app.modules.tasks.schemas import TaskContextOut, TaskContextPut
from pydantic import ValidationError


def test_context_distinguishes_omitted_and_explicitly_removed_slots():
    body = TaskContextPut(
        operation_id=str(uuid.uuid4()),
        expected_version=1,
        reason="Remove old context",
        order_id=None,
    )
    assert body.model_fields_set & {"order_id", "product_id", "location_id"} == {"order_id"}
    assert body.order_id is None


@pytest.mark.parametrize(
    "value", [True, 1, 1.0, "0", "01", "-1", "9223372036854775808", ["1", "2"]]
)
def test_context_rejects_noncanonical_or_multiple_references(value):
    with pytest.raises(ValidationError):
        TaskContextPut(
            operation_id=str(uuid.uuid4()),
            expected_version=1,
            reason="Review context",
            product_id=value,
        )


def test_restricted_context_cannot_contain_identifiers():
    with pytest.raises(ValidationError):
        TaskContextOut(order={"restricted": True, "id": "1", "name": "Hidden"})
    assert TaskContextOut(order={"restricted": True}).model_dump(exclude_none=True) == {
        "order": {"restricted": True}
    }

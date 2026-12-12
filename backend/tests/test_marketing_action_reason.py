"""All Marketing Hub action notes are optional, bounded and replay-stable."""

from uuid import uuid4

import pytest
from app.modules.administration.promotion_schemas import (
    PromotionActionIn,
    PromotionReviewIn,
    PromotionRevisionCreate,
    PromotionRevisionUpdate,
    PromotionScheduleCancelIn,
    PromotionScheduleIn,
)
from app.modules.whatsapp.admin_router import StaffAssignment
from app.modules.whatsapp.campaigns import CampaignCommit
from pydantic import ValidationError

OPERATION = str(uuid4())
REVISION = str(uuid4())
PRODUCT = dict(
    productId=1,
    captionEn="Tea",
    captionTa="தேநீர்",
    captionSi="තේ",
    campaignType="promotional_offers",
)


@pytest.mark.parametrize(
    ("schema", "body"),
    [
        (PromotionRevisionCreate, dict(operationId=OPERATION, **PRODUCT)),
        (PromotionRevisionUpdate, dict(operationId=OPERATION, expectedVersion=1, **PRODUCT)),
        (PromotionActionIn, dict(operationId=OPERATION, revisionId=REVISION)),
        (PromotionReviewIn, dict(operationId=OPERATION, revisionId=REVISION, action="approve")),
        (
            PromotionScheduleIn,
            dict(
                operationId=OPERATION,
                revisionId=REVISION,
                startsAt="2030-02-01T00:00:00Z",
                endsAt="2030-02-03T00:00:00Z",
                expectedVersion=0,
            ),
        ),
        (PromotionScheduleCancelIn, dict(operationId=OPERATION, expectedVersion=1)),
        (CampaignCommit, dict(operation_id=OPERATION, revision_id=REVISION, preview="fixture")),
        (StaffAssignment, dict(operation_id=OPERATION, staff_id=1, expected_version=1)),
    ],
)
def test_action_reason_is_optional_and_preserves_exact_supplied_notes(schema, body):
    omitted = schema(**body)
    assert omitted.reason == ""
    for blank in ("", " \n\t "):
        assert schema(**body, reason=blank).model_dump_json() == omitted.model_dump_json()
    for valid in ("🫖" * 10, "x" * 500, "Selected\nby reviewer"):
        assert schema(**body, reason=f" {valid} ").reason == valid
    for invalid in (" 123456789 ", "x" * 501, "x" * 10 + "\0", 123, None):
        with pytest.raises(ValidationError):
            schema(**body, reason=invalid)

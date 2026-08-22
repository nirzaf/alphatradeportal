from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.buyers.public import CurrentBuyerModel
from app.modules.feedback.schemas import FeedbackSubmissionIn, FeedbackSubmissionOut
from app.modules.feedback.service import create_feedback, to_submission_out
from app.platform.auth.access import Admin
from app.platform.database.database import get_db
from app.platform.settings.config import settings

router = APIRouter(prefix="/api/v1", tags=["feedback"])


@router.post("/feedback", response_model=FeedbackSubmissionOut, status_code=status.HTTP_201_CREATED)
async def submit_buyer_feedback(
    body: FeedbackSubmissionIn,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    buyer: CurrentBuyerModel,
) -> FeedbackSubmissionOut:
    entry = await create_feedback(db, buyer, "buyer", body, settings)
    return to_submission_out(entry)


@router.post("/admin/feedback", response_model=FeedbackSubmissionOut, status_code=status.HTTP_201_CREATED)
async def submit_admin_feedback(
    body: FeedbackSubmissionIn,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Admin,
) -> FeedbackSubmissionOut:
    entry = await create_feedback(db, admin, "admin", body, settings)
    return to_submission_out(entry)

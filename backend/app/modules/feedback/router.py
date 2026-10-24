from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.feedback.schemas import (
    FeedbackCategory,
    FeedbackSource,
    FeedbackSubmissionIn,
    FeedbackSubmissionOut,
    ScreenshotCaptureFailureCode,
)
from app.modules.feedback.service import create_feedback, to_submission_out
from app.platform.auth.access import CatalogManager, require_role
from app.platform.auth.identity import AuthenticatedUser
from app.platform.database.database import get_commit_before_response_db
from app.platform.settings.config import settings

router = APIRouter(prefix="/api/v1", tags=["feedback"])


async def _validate_form_keys(request: Request) -> None:
    allowed = {
        "category",
        "subject",
        "message",
        "pagePath",
        "clientReleaseSha",
        "screenshotCaptureFailureCode",
        "screenshot",
        "diagnostics",
    }
    form = await request.form()
    unknown = set(form.keys()) - allowed
    if unknown:
        raise HTTPException(
            status_code=422,
            detail={
                "code": "FEEDBACK_FORM_FIELDS_INVALID",
                "message": "Unsupported feedback fields.",
            },
        )


async def _read_upload_bounded(upload: UploadFile, maximum_bytes: int) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(min(64 * 1024, maximum_bytes + 1 - total))
        if not chunk:
            break
        chunks.append(chunk)
        total += len(chunk)
        if total > maximum_bytes:
            break
    return b"".join(chunks)


async def _submit_feedback(
    *,
    request: Request,
    db: AsyncSession,
    submitter: AuthenticatedUser,
    source_portal: FeedbackSource,
    category: FeedbackCategory,
    subject: str,
    message: str,
    page_path: str | None,
    client_release_sha: str | None,
    screenshot_failure_code: ScreenshotCaptureFailureCode | None,
    screenshot: UploadFile | None,
    diagnostics: UploadFile,
) -> FeedbackSubmissionOut:
    await _validate_form_keys(request)
    body = FeedbackSubmissionIn(
        category=category, subject=subject, message=message, pagePath=page_path
    )
    diagnostics_raw = await _read_upload_bounded(
        diagnostics, settings.feedback_diagnostics_max_bytes
    )
    screenshot_raw = (
        await _read_upload_bounded(screenshot, settings.feedback_screenshot_upload_max_bytes)
        if screenshot is not None
        else None
    )
    entry = await create_feedback(
        db,
        submitter,
        source_portal,
        body,
        settings,
        diagnostics_raw=diagnostics_raw,
        screenshot_raw=screenshot_raw,
        screenshot_failure_code=screenshot_failure_code,
        client_release_sha=client_release_sha,
        request_id=request.headers.get("x-request-id") or request.headers.get("x-correlation-id"),
    )
    return to_submission_out(entry)


@router.post("/feedback", response_model=FeedbackSubmissionOut, status_code=status.HTTP_201_CREATED)
async def submit_buyer_feedback(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    buyer: Annotated[AuthenticatedUser, Depends(require_role("buyer"))],
    category: FeedbackCategory = Form(...),
    subject: str = Form(...),
    message: str = Form(...),
    page_path: str | None = Form(default=None, alias="pagePath"),
    client_release_sha: str | None = Form(default=None, alias="clientReleaseSha"),
    screenshot_failure_code: ScreenshotCaptureFailureCode | None = Form(
        default=None, alias="screenshotCaptureFailureCode"
    ),
    screenshot: UploadFile | None = File(default=None),
    diagnostics: UploadFile = File(...),
) -> FeedbackSubmissionOut:
    return await _submit_feedback(
        request=request,
        db=db,
        submitter=buyer,
        source_portal="buyer",
        category=category,
        subject=subject,
        message=message,
        page_path=page_path,
        client_release_sha=client_release_sha,
        screenshot_failure_code=screenshot_failure_code,
        screenshot=screenshot,
        diagnostics=diagnostics,
    )


@router.post(
    "/admin/feedback", response_model=FeedbackSubmissionOut, status_code=status.HTTP_201_CREATED
)
async def submit_admin_feedback(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_commit_before_response_db, scope="function")],
    admin: CatalogManager,
    category: FeedbackCategory = Form(...),
    subject: str = Form(...),
    message: str = Form(...),
    page_path: str | None = Form(default=None, alias="pagePath"),
    client_release_sha: str | None = Form(default=None, alias="clientReleaseSha"),
    screenshot_failure_code: ScreenshotCaptureFailureCode | None = Form(
        default=None, alias="screenshotCaptureFailureCode"
    ),
    screenshot: UploadFile | None = File(default=None),
    diagnostics: UploadFile = File(...),
) -> FeedbackSubmissionOut:
    return await _submit_feedback(
        request=request,
        db=db,
        submitter=admin,
        source_portal="admin",
        category=category,
        subject=subject,
        message=message,
        page_path=page_path,
        client_release_sha=client_release_sha,
        screenshot_failure_code=screenshot_failure_code,
        screenshot=screenshot,
        diagnostics=diagnostics,
    )

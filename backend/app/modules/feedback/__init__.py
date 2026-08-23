"""Portal feedback submission and Super Admin review."""

from app.modules.feedback.diagnostics import DiagnosticDocument, canonicalize_diagnostics
from app.modules.feedback.models import FeedbackAttachment, FeedbackEntry
from app.modules.feedback.schemas import (
    FeedbackAttachmentOut,
    FeedbackDetail,
    FeedbackListItem,
    FeedbackListOut,
    FeedbackSubmissionIn,
    FeedbackSubmissionOut,
    FeedbackUpdateIn,
)
from app.modules.feedback.service import create_feedback, to_submission_out

__all__ = [
    "FeedbackDetail",
    "FeedbackAttachment",
    "FeedbackAttachmentOut",
    "FeedbackEntry",
    "FeedbackListItem",
    "FeedbackListOut",
    "FeedbackSubmissionIn",
    "FeedbackSubmissionOut",
    "FeedbackUpdateIn",
    "DiagnosticDocument",
    "canonicalize_diagnostics",
    "create_feedback",
    "to_submission_out",
]

from . import router, super_admin_router

__all__ += ["router", "super_admin_router"]

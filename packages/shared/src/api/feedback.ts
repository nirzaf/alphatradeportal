import { requestFormData } from "./client";
import type { components } from "./generated";

export type FeedbackCategory = "general" | "bug" | "feature_request" | "support" | "other";
export type FeedbackSubmission = {
  category: FeedbackCategory;
  subject: string;
  message: string;
  pagePath?: string | null;
};
export type FeedbackSubmissionResponse = components["schemas"]["FeedbackSubmissionOut"];
export type ScreenshotCaptureFailureCode =
  "SCREENSHOT_CAPTURE_UNSUPPORTED" | "SCREENSHOT_CAPTURE_FAILED";
export type FeedbackArtifacts = {
  screenshot: Blob | null;
  diagnostics: Blob;
  screenshotCaptureFailureCode?: ScreenshotCaptureFailureCode;
  clientReleaseSha?: string;
};
export type SubmitFeedback = (
  body: FeedbackSubmission,
  artifacts: FeedbackArtifacts,
) => Promise<FeedbackSubmissionResponse>;

function submit(path: string, body: FeedbackSubmission, artifacts: FeedbackArtifacts) {
  const form = new FormData();
  form.set("category", body.category);
  form.set("subject", body.subject);
  form.set("message", body.message);
  if (body.pagePath) form.set("pagePath", body.pagePath);
  if (artifacts.clientReleaseSha) form.set("clientReleaseSha", artifacts.clientReleaseSha);
  if (artifacts.screenshotCaptureFailureCode)
    form.set("screenshotCaptureFailureCode", artifacts.screenshotCaptureFailureCode);
  if (artifacts.screenshot) form.append("screenshot", artifacts.screenshot, "feedback.webp");
  form.append("diagnostics", artifacts.diagnostics, "diagnostics.json");
  return requestFormData<FeedbackSubmissionResponse>(path, form);
}

export const submitBuyerFeedback = (body: FeedbackSubmission, artifacts: FeedbackArtifacts) =>
  submit("/feedback", body, artifacts);
export const submitAdminFeedback = (body: FeedbackSubmission, artifacts: FeedbackArtifacts) =>
  submit("/admin/feedback", body, artifacts);

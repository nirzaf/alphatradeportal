import { request } from "./client";
import type { components } from "./generated";

export type FeedbackCategory = components["schemas"]["FeedbackSubmissionIn"]["category"];
export type FeedbackSubmission = components["schemas"]["FeedbackSubmissionIn"];
export type FeedbackSubmissionResponse = components["schemas"]["FeedbackSubmissionOut"];

export function submitBuyerFeedback(body: FeedbackSubmission) {
  return request<FeedbackSubmissionResponse>("/feedback", { method: "POST", body: JSON.stringify(body) });
}

export function submitAdminFeedback(body: FeedbackSubmission) {
  return request<FeedbackSubmissionResponse>("/admin/feedback", { method: "POST", body: JSON.stringify(body) });
}

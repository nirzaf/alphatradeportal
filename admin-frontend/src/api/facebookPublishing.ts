import { request } from "@alphatrade/shared/api";

export type FacebookPage = { pageId: string; pageName: string; connectedAt: string };
export type FacebookPageChoice = Pick<FacebookPage, "pageId" | "pageName">;
export type FacebookPublication = {
  operationId: string;
  pageId: string;
  revisionId: string;
  language: "en" | "ta" | "si";
  status: "publishing" | "published" | "failed" | "unknown";
  postUrl: string | null;
  errorCode: string | null;
  retryable: boolean;
  correlationId: string | null;
  attemptNumber: number;
  retryOfOperationId: string | null;
  createdAt: string | null;
};
export type FacebookPublicationHistoryItem = FacebookPublication & {
  productName: string;
  revisionVersion: number;
  pageName: string;
  submittedBy: string | null;
};

export function listFacebookPages(signal?: AbortSignal) {
  return request<{ canConnect: boolean; pages: FacebookPage[] }>("/admin/facebook/pages", {
    signal,
  });
}

export function startFacebookOAuth() {
  return request<{ authorizeUrl: string }>("/admin/facebook/oauth/start", {
    method: "POST",
    body: "{}",
    noAutomaticRetry: true,
  });
}

export function listFacebookOAuthCandidates(handoffCode: string) {
  return request<{ pages: FacebookPageChoice[] }>("/admin/facebook/oauth/candidates", {
    method: "POST",
    body: JSON.stringify({ handoffCode }),
    noAutomaticRetry: true,
  });
}

export function completeFacebookOAuth(handoffCode: string, pageId: string) {
  return request<FacebookPage>("/admin/facebook/oauth/complete", {
    method: "POST",
    body: JSON.stringify({ handoffCode, pageId }),
    noAutomaticRetry: true,
  });
}

export function disconnectFacebookPage(pageId: string) {
  return request<void>(`/admin/facebook/pages/${encodeURIComponent(pageId)}`, {
    method: "DELETE",
    noAutomaticRetry: true,
  });
}

export function getFacebookPublication(pageId: string, revisionId: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ pageId });
  return request<{ publication: FacebookPublication | null }>(
    `/admin/facebook/publications/${encodeURIComponent(revisionId)}?${query}`,
    { signal },
  );
}

export function listFacebookPublicationHistory(
  input: { limit?: number; offset?: number } = {},
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  if (input.limit !== undefined) query.set("limit", String(input.limit));
  if (input.offset !== undefined) query.set("offset", String(input.offset));
  const suffix = query.size > 0 ? `?${query}` : "";
  return request<{
    items: FacebookPublicationHistoryItem[];
    total: number;
    limit: number;
    offset: number;
  }>(`/admin/facebook/publications${suffix}`, { signal });
}

export type FacebookPreviewInput = {
  operationId: string;
  pageId: string;
  revisionId: string;
  language: "en" | "ta" | "si";
  retryOfOperationId?: string;
};

export type FacebookPublishPreview = FacebookPageChoice & {
  imageUrl: string;
  caption: string;
  link: string;
  language: FacebookPreviewInput["language"];
  previewToken: string;
};

export function previewFacebookDraft(input: FacebookPreviewInput) {
  return request<FacebookPublishPreview>("/admin/facebook/publish/preview", {
    method: "POST",
    body: JSON.stringify(input),
    noAutomaticRetry: true,
  });
}

export function publishFacebookPage(input: FacebookPreviewInput & { previewToken?: string }) {
  return request<FacebookPublication>("/admin/facebook/publish", {
    method: "POST",
    body: JSON.stringify(input),
    noAutomaticRetry: true,
  });
}

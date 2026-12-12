import type { components } from "@alphatrade/shared";
import { RequestError, request } from "@alphatrade/shared/api";
import type { CampaignAudience, CampaignJobResponse } from "@/api/businessContent";

export type PromotionProductOption = { id: number; name: string; assetUrl: string };
export type PromotionRevision = {
  draftId: string;
  revisionId: string;
  version: number;
  createdBy: string;
  createdAt: string;
  productId: number;
  productName: string;
  assetUrl: string;
  destinationUrl: string;
  captionEn: string;
  captionTa: string;
  captionSi: string;
  campaignType: "new_products" | "promotional_offers";
  audience: CampaignAudience;
  status: "draft" | "submitted" | "approved" | "rejected" | "revoked";
  latestReason: string;
  contentHash: string;
};
export type PromotionSchedule = {
  id: number;
  revisionId: string;
  revisionVersion: number;
  startsAt: string;
  endsAt: string;
  version: number;
  active: boolean;
};
export type PromotionList = {
  revisions: PromotionRevision[];
  schedules: PromotionSchedule[];
  scheduleVersion: number;
};
export type PromotionRevisionDraft = {
  productId: number;
  captionEn: string;
  captionTa: string;
  captionSi: string;
  campaignType: PromotionRevision["campaignType"];
  audience?: CampaignAudience;
  reason: string;
};
export type PromotionOperation = { operationId: string; revisionId: string; reason: string };
export type PromotionBroadcastIntent = {
  idempotencyKey: string;
  promotionRevisionId: string;
  expectedAudienceCount: number;
  audience?: CampaignAudience;
};

export type PromotionAggregate = components["schemas"]["PromotionAggregate"];

export function getPromotionAggregate(revisionId: string, signal?: AbortSignal) {
  return request<PromotionAggregate>(
    `/admin/analytics/promotions/${encodeURIComponent(revisionId)}`,
    { signal },
  );
}

export function listPromotionProducts(signal?: AbortSignal, productSearch?: string) {
  const term = productSearch?.trim();
  const query = term ? `?${new URLSearchParams({ productSearch: term })}` : "";
  return request<PromotionProductOption[]>(`/admin/promotions/products${query}`, { signal });
}

export async function getPromotionProduct(productId: number, signal?: AbortSignal) {
  if (!Number.isSafeInteger(productId) || productId < 1) {
    throw new RequestError(
      "The selected product is unavailable.",
      404,
      "PROMOTION_PRODUCT_NOT_FOUND",
    );
  }
  const query = new URLSearchParams({ productId: String(productId) });
  const result = await request<PromotionProductOption[]>(`/admin/promotions/products?${query}`, {
    signal,
  });
  if (
    !Array.isArray(result) ||
    result.length !== 1 ||
    result[0]?.id !== productId ||
    typeof result[0]?.name !== "string" ||
    typeof result[0]?.assetUrl !== "string"
  ) {
    throw new RequestError(
      "The selected product is unavailable.",
      404,
      "PROMOTION_PRODUCT_NOT_FOUND",
    );
  }
  return result[0];
}

export function listPromotions(signal?: AbortSignal) {
  return request<PromotionList>("/admin/promotions", { signal });
}

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function getPromotionRevision(revisionId: string, signal?: AbortSignal) {
  if (!CANONICAL_UUID.test(revisionId)) {
    throw new RequestError(
      "The requested promotion revision is unavailable.",
      404,
      "PROMOTION_REVISION_NOT_FOUND",
    );
  }
  const revision = await request<PromotionRevision>(
    `/admin/promotions/revisions/${encodeURIComponent(revisionId)}`,
    { signal },
  );
  if (!revision || revision.revisionId !== revisionId) {
    throw new RequestError(
      "The requested promotion revision is unavailable.",
      404,
      "PROMOTION_REVISION_NOT_FOUND",
    );
  }
  return revision;
}

export function createPromotionRevision(
  body: PromotionRevisionDraft,
  operationId: string = crypto.randomUUID(),
) {
  return request<PromotionRevision>("/admin/promotions", {
    method: "POST",
    body: JSON.stringify({ ...body, operationId }),
  });
}

export function updatePromotionRevision(
  draftId: string,
  body: PromotionRevisionDraft & { expectedVersion: number },
  operationId: string = crypto.randomUUID(),
) {
  return request<PromotionRevision>(`/admin/promotions/${encodeURIComponent(draftId)}`, {
    method: "PUT",
    body: JSON.stringify({ ...body, operationId }),
  });
}

export function submitPromotionRevision(
  revisionId: string,
  reason: string,
  operationId: string = crypto.randomUUID(),
) {
  return request<PromotionRevision>("/admin/promotions/revisions/submit", {
    method: "POST",
    body: JSON.stringify({ operationId, revisionId, reason }),
  });
}

export function reviewPromotionRevision(
  revisionId: string,
  action: "approve" | "reject" | "revoke",
  reason: string,
  operationId: string = crypto.randomUUID(),
) {
  return request<PromotionRevision>("/admin/promotions/revisions/review", {
    method: "POST",
    body: JSON.stringify({ operationId, revisionId, action, reason }),
  });
}

export function schedulePromotionBanner(
  body: {
    revisionId: string;
    expectedVersion: number;
    startsAt: string;
    endsAt: string;
    reason: string;
  },
  operationId: string = crypto.randomUUID(),
) {
  return request<PromotionSchedule>("/admin/promotions/schedules", {
    method: "POST",
    body: JSON.stringify({ ...body, operationId }),
  });
}

export function cancelPromotionSchedule(
  scheduleId: number,
  expectedVersion: number,
  reason: string,
  operationId: string = crypto.randomUUID(),
) {
  return request<PromotionSchedule>(`/admin/promotions/schedules/${scheduleId}/cancel`, {
    method: "POST",
    body: JSON.stringify({ operationId, expectedVersion, reason }),
  });
}

export function previewPromotionAudience(revision: PromotionRevision) {
  return request<{
    audience_count: number;
    audience_criteria: CampaignAudience;
    promotion_revision_id: string;
    content_hash: string;
  }>("/admin/business-content/broadcast/preview", {
    method: "POST",
    body: JSON.stringify({
      promotionRevisionId: revision.revisionId,
      ...(Object.keys(revision.audience).length ? { audience: revision.audience } : {}),
    }),
  });
}

export function broadcastPromotion(intent: PromotionBroadcastIntent) {
  return request<CampaignJobResponse & { ok: boolean }>("/admin/business-content/broadcast", {
    method: "POST",
    headers: { "Idempotency-Key": intent.idempotencyKey },
    noAutomaticRetry: true,
    body: JSON.stringify({
      promotionRevisionId: intent.promotionRevisionId,
      expectedAudienceCount: intent.expectedAudienceCount,
      ...(intent.audience && Object.keys(intent.audience).length
        ? { audience: intent.audience }
        : {}),
    }),
  });
}

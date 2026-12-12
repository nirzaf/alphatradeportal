import { expect, it, vi } from "vitest";
import { request } from "@alphatrade/shared/api";
import {
  broadcastPromotion,
  cancelPromotionSchedule,
  createPromotionRevision,
  getPromotionProduct,
  getPromotionRevision,
  listPromotionProducts,
  listPromotions,
  previewPromotionAudience,
  reviewPromotionRevision,
  schedulePromotionBanner,
  submitPromotionRevision,
  updatePromotionRevision,
} from "@/api/promotions";
import type { PromotionRevision, PromotionRevisionDraft } from "@/api/promotions";

vi.mock("@alphatrade/shared/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@alphatrade/shared/api")>();
  return { ...actual, request: vi.fn() };
});

const revision: PromotionRevision = {
  draftId: "draft/1",
  revisionId: "revision-1",
  version: 3,
  createdBy: "2",
  createdAt: "2026-10-31T00:00:00Z",
  productId: 7,
  productName: "Tea",
  assetUrl: "https://cdn.example.test/tea.webp",
  destinationUrl: "https://buyer.example.test/?product=7",
  captionEn: "Tea offer",
  captionTa: "தேநீர்",
  captionSi: "තේ",
  campaignType: "promotional_offers",
  audience: { province: "Western" },
  contentHash: "a".repeat(64),
  status: "approved",
  latestReason: "Reviewed independently",
};
const generatedOperationId = "00000000-0000-4000-8000-000000000001";

it("encodes a promotion product name or SKU as one search term and forwards cancellation", async () => {
  const signal = new AbortController().signal;
  await listPromotionProducts(signal, "  A+B & 50%_  ");
  expect(request).toHaveBeenLastCalledWith(
    "/admin/promotions/products?productSearch=A%2BB+%26+50%25_",
    {
      signal,
    },
  );
  await listPromotionProducts(signal, "   ");
  expect(request).toHaveBeenLastCalledWith("/admin/promotions/products", { signal });
});

it("serializes revision, review, schedule, preview and campaign requests", async () => {
  const signal = new AbortController().signal;
  const draft: PromotionRevisionDraft = {
    productId: 7,
    captionEn: "Tea offer",
    captionTa: "தேநீர்",
    captionSi: "තේ",
    campaignType: "promotional_offers",
    audience: { province: "Western" },
    reason: "Prepare the campaign draft",
  };
  vi.spyOn(crypto, "randomUUID").mockReturnValue(generatedOperationId);

  await listPromotionProducts(signal);
  expect(request).toHaveBeenLastCalledWith("/admin/promotions/products", { signal });
  await listPromotions();
  expect(request).toHaveBeenLastCalledWith("/admin/promotions", { signal: undefined });
  await createPromotionRevision(draft);
  expect(request).toHaveBeenLastCalledWith("/admin/promotions", {
    method: "POST",
    body: JSON.stringify({ ...draft, operationId: generatedOperationId }),
  });
  await updatePromotionRevision("draft/1", { ...draft, expectedVersion: 3 }, "update-op");
  expect(request).toHaveBeenLastCalledWith("/admin/promotions/draft%2F1", {
    method: "PUT",
    body: JSON.stringify({ ...draft, expectedVersion: 3, operationId: "update-op" }),
  });
  await submitPromotionRevision(revision.revisionId, "Submit for review");
  expect(request).toHaveBeenLastCalledWith("/admin/promotions/revisions/submit", {
    method: "POST",
    body: JSON.stringify({
      operationId: generatedOperationId,
      revisionId: revision.revisionId,
      reason: "Submit for review",
    }),
  });
  await reviewPromotionRevision(revision.revisionId, "approve", "Independent review", "review-op");
  expect(request).toHaveBeenLastCalledWith("/admin/promotions/revisions/review", {
    method: "POST",
    body: JSON.stringify({
      operationId: "review-op",
      revisionId: revision.revisionId,
      action: "approve",
      reason: "Independent review",
    }),
  });

  const schedule = {
    revisionId: revision.revisionId,
    expectedVersion: 3,
    startsAt: "2026-11-01T00:00:00Z",
    endsAt: "2026-11-02T00:00:00Z",
    reason: "Schedule the approved banner",
  };
  await schedulePromotionBanner(schedule);
  expect(request).toHaveBeenLastCalledWith("/admin/promotions/schedules", {
    method: "POST",
    body: JSON.stringify({ ...schedule, operationId: generatedOperationId }),
  });
  await cancelPromotionSchedule(4, 5, "Retire this schedule");
  expect(request).toHaveBeenLastCalledWith("/admin/promotions/schedules/4/cancel", {
    method: "POST",
    body: JSON.stringify({
      operationId: generatedOperationId,
      expectedVersion: 5,
      reason: "Retire this schedule",
    }),
  });
  await previewPromotionAudience(revision);
  expect(request).toHaveBeenLastCalledWith("/admin/business-content/broadcast/preview", {
    method: "POST",
    body: JSON.stringify({ promotionRevisionId: revision.revisionId, audience: revision.audience }),
  });
  await broadcastPromotion({
    idempotencyKey: "campaign-op",
    promotionRevisionId: revision.revisionId,
    expectedAudienceCount: 8,
    audience: revision.audience,
  });
  expect(request).toHaveBeenLastCalledWith("/admin/business-content/broadcast", {
    method: "POST",
    headers: { "Idempotency-Key": "campaign-op" },
    noAutomaticRetry: true,
    body: JSON.stringify({
      promotionRevisionId: revision.revisionId,
      expectedAudienceCount: 8,
      audience: revision.audience,
    }),
  });
});

it("omits empty campaign audiences from preview and broadcast requests", async () => {
  const withoutAudience = { ...revision, audience: {} };
  await previewPromotionAudience(withoutAudience);
  expect(request).toHaveBeenLastCalledWith("/admin/business-content/broadcast/preview", {
    method: "POST",
    body: JSON.stringify({ promotionRevisionId: revision.revisionId }),
  });
  await broadcastPromotion({
    idempotencyKey: "all-buyers",
    promotionRevisionId: revision.revisionId,
    expectedAudienceCount: 0,
    audience: {},
  });
  expect(request).toHaveBeenLastCalledWith("/admin/business-content/broadcast", {
    method: "POST",
    headers: { "Idempotency-Key": "all-buyers" },
    noAutomaticRetry: true,
    body: JSON.stringify({ promotionRevisionId: revision.revisionId, expectedAudienceCount: 0 }),
  });
});

it("loads the exact eligible product and exact saved revision with abort support", async () => {
  vi.mocked(request).mockReset();
  const signal = new AbortController().signal;
  const exactProduct = {
    id: 481,
    name: "Selected product",
    assetUrl: "https://cdn.test/item.webp",
  };
  vi.mocked(request).mockResolvedValueOnce([exactProduct] as never);

  await expect(getPromotionProduct(481, signal)).resolves.toEqual(exactProduct);
  expect(request).toHaveBeenLastCalledWith("/admin/promotions/products?productId=481", { signal });

  const revisionId = "6c514418-7f58-4779-9b6e-1f6c9e4eb5e5";
  const exactRevision = { ...revision, revisionId };
  vi.mocked(request).mockResolvedValueOnce(exactRevision as never);
  await expect(getPromotionRevision(revisionId, signal)).resolves.toEqual(exactRevision);
  expect(request).toHaveBeenLastCalledWith(`/admin/promotions/revisions/${revisionId}`, { signal });
});

it("rejects mismatched exact product and revision responses without substituting another record", async () => {
  vi.mocked(request).mockReset();
  vi.mocked(request).mockResolvedValueOnce([
    { id: 482, name: "Different product", assetUrl: "https://cdn.test/other.webp" },
  ] as never);
  await expect(getPromotionProduct(481)).rejects.toMatchObject({
    code: "PROMOTION_PRODUCT_NOT_FOUND",
  });

  vi.mocked(request).mockResolvedValueOnce({ ...revision, revisionId: "revision-other" } as never);
  await expect(getPromotionRevision("6c514418-7f58-4779-9b6e-1f6c9e4eb5e5")).rejects.toMatchObject({
    code: "PROMOTION_REVISION_NOT_FOUND",
  });
});

import { expect, it, vi } from "vitest";
import { request, requestFile } from "@alphatrade/shared/api";
import { listAdminClaims, updateAdminClaim, downloadAdminClaimAttachment } from "@/api/adminClaims";
import { previewPromo, broadcastPromo } from "@/api/businessContent";
vi.mock("@alphatrade/shared/api", () => ({ request: vi.fn(), requestFile: vi.fn() }));

it("preserves claim filters and reason and keeps attachments on the authorized endpoint", async () => {
  const signal = new AbortController().signal;
  await listAdminClaims();
  await listAdminClaims(signal, "beforeId=4&status=submitted");
  expect(request).toHaveBeenLastCalledWith("/admin/claims?beforeId=4&status=submitted", { signal });
  await updateAdminClaim(4, "approved", "  Verified damage  ");
  expect(request).toHaveBeenLastCalledWith("/admin/claims/4", {
    method: "PATCH",
    body: '{"status":"approved","reason":"Verified damage"}',
  });
  await updateAdminClaim(4, "under_review");
  expect(request).toHaveBeenLastCalledWith("/admin/claims/4", {
    method: "PATCH",
    body: '{"status":"under_review"}',
  });
  await downloadAdminClaimAttachment(4, 7);
  expect(requestFile).toHaveBeenCalledWith("/admin/claims/4/attachments/7");
});

it("sends audience criteria and the confirmed preview count", async () => {
  await previewPromo();
  expect(request).toHaveBeenLastCalledWith("/admin/business-content/broadcast/preview", {
    method: "POST",
    body: "{}",
  });
  await previewPromo({ province: "Western" });
  expect(request).toHaveBeenLastCalledWith("/admin/business-content/broadcast/preview", {
    method: "POST",
    body: '{"audience":{"province":"Western"}}',
  });
  await broadcastPromo({
    idempotencyKey: "campaign-intent-1",
    audience: { province: "Western" },
    expectedAudienceCount: 12,
  });
  expect(request).toHaveBeenLastCalledWith("/admin/business-content/broadcast", {
    method: "POST",
    headers: { "Idempotency-Key": "campaign-intent-1" },
    noAutomaticRetry: true,
    body: '{"audience":{"province":"Western"},"expectedAudienceCount":12}',
  });
  await broadcastPromo({ idempotencyKey: "campaign-intent-2", expectedAudienceCount: 0 });
  expect(request).toHaveBeenLastCalledWith("/admin/business-content/broadcast", {
    method: "POST",
    headers: { "Idempotency-Key": "campaign-intent-2" },
    noAutomaticRetry: true,
    body: '{"expectedAudienceCount":0}',
  });
});

import { beforeEach, expect, it, vi } from "vitest";
import { request, requestFile, requestFormData } from "@alphatrade/shared/api";
import * as api from "@/api/buyerFeatures";

vi.mock("@alphatrade/shared/api", () => ({
  request: vi.fn(),
  requestFile: vi.fn(),
  requestFormData: vi.fn(),
}));
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(request).mockResolvedValue({ productIds: [1] });
});

it("uses canonical saved routes and explicit import confirmation", async () => {
  expect(await api.getSavedProductIds()).toEqual([1]);
  const signal = new AbortController().signal;
  await api.getSavedProductIds(signal);
  expect(request).toHaveBeenLastCalledWith("/buyer/saved-products", { signal });
  await api.saveProduct(1);
  expect(request).toHaveBeenLastCalledWith("/buyer/saved-products/1", { method: "POST" });
  await api.removeSavedProduct(1);
  expect(request).toHaveBeenLastCalledWith("/buyer/saved-products/1", { method: "DELETE" });
  await api.importLegacyFavorites([1]);
  expect(request).toHaveBeenLastCalledWith("/buyer/saved-products/import", {
    method: "POST",
    body: JSON.stringify({ productIds: [1], confirmed: true }),
  });
});

it("transmits draft CAS versions and notification preferences", async () => {
  await api.getDraftCart();
  const signal = new AbortController().signal;
  await api.getDraftCart(signal);
  expect(request).toHaveBeenLastCalledWith("/buyer/draft-cart", { signal });
  await api.saveDraftCart([{ productId: 1, quantity: 3 }], 9);
  expect(request).toHaveBeenLastCalledWith("/buyer/draft-cart", {
    method: "PUT",
    body: JSON.stringify({ items: [{ productId: 1, quantity: 3 }], expectedVersion: 9 }),
  });
  await api.getBuyerNotificationPreferences();
  await api.getBuyerNotificationPreferences(signal);
  expect(request).toHaveBeenLastCalledWith("/buyer/notification-preferences", { signal });
  await api.patchBuyerNotificationPreferences({ stockAlertEmail: true });
  expect(request).toHaveBeenLastCalledWith("/buyer/notification-preferences", {
    method: "PATCH",
    body: '{"stockAlertEmail":true}',
  });
  await api.subscribeStockAlert(1);
  await api.subscribeStockAlert(1, ["email"]);
  expect(request).toHaveBeenLastCalledWith("/notifications/stock-alerts", {
    method: "POST",
    body: '{"productId":1,"channels":["email"]}',
  });
  await api.removeStockAlert(1);
  expect(request).toHaveBeenLastCalledWith("/notifications/stock-alerts/1", { method: "DELETE" });
  await api.listStockAlerts(signal);
  expect(request).toHaveBeenLastCalledWith("/notifications/stock-alerts", { signal });
});

it("preserves claim idempotency, encoded order numbers, filters and private evidence transport", async () => {
  const signal = new AbortController().signal;
  await api.getReorderPreview("AT/1");
  await api.getReorderPreview("AT/1", signal);
  expect(request).toHaveBeenLastCalledWith("/orders/AT%2F1/reorder", { signal });
  await api.listClaims();
  await api.listClaims(signal, "beforeId=20&status=submitted");
  expect(request).toHaveBeenLastCalledWith("/claims?beforeId=20&status=submitted", { signal });
  const payload = { reason: "damaged", items: [{ order_item_id: 1, quantity: 2 }] };
  await api.createClaim("AT/1", payload, "stable-retry-key");
  expect(request).toHaveBeenLastCalledWith("/orders/AT%2F1/claims", {
    method: "POST",
    headers: { "Idempotency-Key": "stable-retry-key" },
    body: JSON.stringify(payload),
  });
  const file = new File(["image"], "proof.png", { type: "image/png" });
  await api.uploadClaimAttachment(1, file);
  expect(requestFormData).toHaveBeenCalledWith("/claims/1/attachments", expect.any(FormData));
  expect(vi.mocked(requestFormData).mock.calls[0][1].get("file")).toBe(file);
  await api.downloadClaimAttachment(1, 2);
  expect(requestFile).toHaveBeenCalledWith("/claims/1/attachments/2");
});

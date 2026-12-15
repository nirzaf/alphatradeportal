import { request, requestFile, requestFormData } from "@alphatrade/shared/api";
import type { PriceUnit } from "@alphatrade/shared";

export type DraftCartItem = { productId: number; quantity: number };
export type DraftCartSnapshot = {
  items: DraftCartItem[];
  version: number;
  updatedAt?: string | null;
  notices?: Array<{
    productId: number;
    requestedQuantity: number;
    quantity: number | null;
    code: string;
  }>;
};

export type BuyerNotificationPreferences = {
  promotionalInApp: boolean;
  promotionalEmail: boolean;
  promotionalSms: boolean;
  stockAlertInApp: boolean;
  stockAlertEmail: boolean;
  stockAlertSms: boolean;
  orderUpdateInApp: boolean;
  orderUpdateEmail: boolean;
  orderUpdateSms: boolean;
};

export type StockAlert = {
  id: number;
  productId: number;
  channels: Array<"in_app" | "email" | "sms">;
  active: boolean;
  notifiedCycle: number | null;
};

export type Claim = {
  id: number;
  order_number: string;
  status: "submitted" | "under_review" | "approved" | "rejected" | "cancelled";
  reason: string;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  items: Array<{ order_item_id: number; product_id: number; quantity: number }>;
  attachments: Array<{
    id: number;
    filename: string;
    mime_type: string;
    size_bytes: number;
    created_at: string;
  }>;
};

export type ReorderPreview = {
  order_number: string;
  items: Array<{
    order_item_id: number;
    product_id: number;
    name?: string | null;
    sku?: string | null;
    pack?: string | null;
    requested_quantity: number;
    suggested_quantity?: number | null;
    current_price?: number | string | null;
    historical_price?: number | string | null;
    current_price_unit?: PriceUnit | null;
    historical_price_unit?: PriceUnit | null;
    current_pieces_per_unit?: number | null;
    historical_pieces_per_unit?: number | null;
    current_custom_unit_label?: string | null;
    historical_custom_unit_label?: string | null;
    issues: string[];
    state: "available" | "adjusted" | "unavailable";
  }>;
};

export function getSavedProductIds(signal?: AbortSignal) {
  return request<{ productIds: number[] }>(
    "/buyer/saved-products",
    signal ? { signal } : undefined,
  ).then(({ productIds }) => productIds);
}

export function saveProduct(productId: number) {
  return request<{ productIds: number[] }>(`/buyer/saved-products/${productId}`, {
    method: "POST",
  });
}

export function removeSavedProduct(productId: number) {
  return request<{ productIds: number[] }>(`/buyer/saved-products/${productId}`, {
    method: "DELETE",
  });
}

export function importLegacyFavorites(productIds: number[]) {
  return request<{ productIds: number[] }>("/buyer/saved-products/import", {
    method: "POST",
    body: JSON.stringify({ productIds, confirmed: true }),
  });
}

export function getDraftCart(signal?: AbortSignal) {
  return request<DraftCartSnapshot>("/buyer/draft-cart", signal ? { signal } : undefined);
}

export function saveDraftCart(items: DraftCartItem[], expectedVersion: number) {
  return request<DraftCartSnapshot>("/buyer/draft-cart", {
    method: "PUT",
    body: JSON.stringify({ items, expectedVersion }),
  });
}

export function getBuyerNotificationPreferences(signal?: AbortSignal) {
  return request<BuyerNotificationPreferences>(
    "/buyer/notification-preferences",
    signal ? { signal } : undefined,
  );
}

export function patchBuyerNotificationPreferences(values: Partial<BuyerNotificationPreferences>) {
  return request<BuyerNotificationPreferences>("/buyer/notification-preferences", {
    method: "PATCH",
    body: JSON.stringify(values),
  });
}

export function subscribeStockAlert(
  productId: number,
  channels: StockAlert["channels"] = ["in_app"],
) {
  return request<StockAlert>("/notifications/stock-alerts", {
    method: "POST",
    body: JSON.stringify({ productId, channels }),
  });
}

export function removeStockAlert(productId: number) {
  return request<void>(`/notifications/stock-alerts/${productId}`, { method: "DELETE" });
}

export function listStockAlerts(signal?: AbortSignal) {
  return request<StockAlert[]>("/notifications/stock-alerts", { signal });
}

export function getReorderPreview(orderNumber: string, signal?: AbortSignal) {
  return request<ReorderPreview>(
    `/orders/${encodeURIComponent(orderNumber)}/reorder`,
    signal ? { signal } : undefined,
  );
}

export function listClaims(signal?: AbortSignal, filters = "") {
  return request<Claim[]>(`/claims?${filters}`, signal ? { signal } : undefined);
}

export function getClaim(claimId: number, signal?: AbortSignal) {
  return request<Claim>(
    `/claims/${encodeURIComponent(String(claimId))}`,
    signal ? { signal } : undefined,
  );
}

export function createClaim(
  orderNumber: string,
  body: {
    reason: string;
    notes?: string;
    items: Array<{ order_item_id: number; quantity: number }>;
  },
  idempotencyKey: string,
) {
  return request<Claim>(`/orders/${encodeURIComponent(orderNumber)}/claims`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
}

export function uploadClaimAttachment(claimId: number, file: File) {
  const form = new FormData();
  form.append("file", file);
  return requestFormData<Claim[`attachments`][number]>(`/claims/${claimId}/attachments`, form);
}

export function downloadClaimAttachment(claimId: number, attachmentId: number) {
  return requestFile(`/claims/${claimId}/attachments/${attachmentId}`);
}

export function getPromotedPreview(productId: number, signal: AbortSignal) {
  return request<import("@alphatrade/shared").components["schemas"]["ProductPreview"]>(
    `/business-content/product-preview/${productId}`,
    { signal, cache: "no-store" },
  );
}

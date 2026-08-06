import { request } from "@alphatrade/shared/api";
import type { BuyerRow } from "@alphatrade/shared";

export function getBuyers() {
  return request<{ buyers: BuyerRow[] }>("/admin/buyers");
}

export function updateBuyerStatus(id: number, status: string, reason?: string) {
  return request<{ ok: boolean }>(`/admin/buyers/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ id, status, ...(reason ? { reason } : {}) }),
  });
}

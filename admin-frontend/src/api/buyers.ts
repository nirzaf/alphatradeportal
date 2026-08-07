import { request } from "@alphatrade/shared/api";
import type { BuyerRow } from "@alphatrade/shared";

export function getBuyers(filters: { page?: number; search?: string; status?: string } = {}) {
  const params = new URLSearchParams({ page: String(filters.page ?? 1), limit: "10" });
  if (filters.search) params.set("search", filters.search);
  if (filters.status) params.set("status", filters.status);
  return request<{ buyers: BuyerRow[]; page: number; limit: number; totalCount: number; nextPage: number | null }>(`/admin/buyers?${params}`);
}

export function updateBuyerStatus(id: number, status: string, reason?: string) {
  return request<{ ok: boolean }>(`/admin/buyers/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ id, status, ...(reason ? { reason } : {}) }),
  });
}

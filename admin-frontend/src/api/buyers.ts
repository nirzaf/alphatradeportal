import { request } from "@alphatrade/shared/api";
import type { BuyerRow } from "@alphatrade/shared";

export type AdminBuyerFilters = { page?: number; search?: string; status?: string };

export type AdminBuyerListResponse = {
  buyers: BuyerRow[];
  page: number;
  limit: number;
  totalCount: number;
  nextPage: number | null;
};

export function getBuyers(filters: AdminBuyerFilters = {}, signal?: AbortSignal) {
  const params = new URLSearchParams({ page: String(filters.page ?? 1), limit: "10" });
  if (filters.search) params.set("search", filters.search);
  if (filters.status) params.set("status", filters.status);
  const path = `/admin/buyers?${params}`;
  return signal
    ? request<AdminBuyerListResponse>(path, { signal })
    : request<AdminBuyerListResponse>(path);
}

export function updateBuyerStatus(id: number, status: string, reason?: string) {
  return request<{ ok: boolean }>(`/admin/buyers/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ id, status, ...(reason ? { reason } : {}) }),
  });
}

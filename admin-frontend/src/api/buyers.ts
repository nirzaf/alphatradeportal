import { request } from "@alphatrade/shared/api";
import type { BuyerRow } from "@alphatrade/shared";
import type { components, operations } from "@alphatrade/shared/api/generated";

export type AdminBuyerFilters = {
  page?: number;
  search?: string;
  status?: string;
  buyerId?: number | null;
};

type AdminBuyerListWire = components["schemas"]["BuyerListResponse"];
type BuyerStatusUpdate = components["schemas"]["BuyerStatusUpdate"];
type BuyerStatusResponse =
  operations["update_buyer_status_api_v1_admin_buyers__buyer_id__status_patch"]["responses"][200]["content"]["application/json"];

export type AdminBuyerListResponse = {
  buyers: BuyerRow[];
  page: number;
  limit: number;
  totalCount: number;
  nextPage: number | null;
};

function mapAdminBuyerList(response: AdminBuyerListWire): AdminBuyerListResponse {
  return {
    buyers: response.buyers.map((buyer): BuyerRow => ({
      ...buyer,
      district: buyer.district ?? null,
      type: buyer.type ?? null,
      spend: Number(buyer.spend),
      lastActive: buyer.lastActive || "",
    })),
    page: response.page,
    limit: response.limit,
    totalCount: response.totalCount,
    nextPage: response.nextPage ?? null,
  };
}

export async function getBuyers(
  filters: AdminBuyerFilters = {},
  signal?: AbortSignal,
): Promise<AdminBuyerListResponse> {
  const params = new URLSearchParams({ page: String(filters.page ?? 1), limit: "10" });
  if (filters.search) params.set("search", filters.search);
  if (filters.status) params.set("status", filters.status);
  if (filters.buyerId) params.set("buyerId", String(filters.buyerId));
  const path = `/admin/buyers?${params}`;
  const response = signal
    ? await request<AdminBuyerListWire>(path, { signal })
    : await request<AdminBuyerListWire>(path);
  return mapAdminBuyerList(response);
}

export function updateBuyerStatus(
  id: number,
  status: BuyerStatusUpdate["status"],
  reason?: string,
  expectedStatus?: string,
) {
  const body: BuyerStatusUpdate = { id, status, reason, expected_status: expectedStatus };
  return request<BuyerStatusResponse>(`/admin/buyers/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

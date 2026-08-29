import { request } from "@alphatrade/shared/api";
import type { AdminOrderListResponse, AdminOrderRow, OrderDetail } from "@alphatrade/shared";

export type AdminOrderFilters = {
  page?: number;
  limit?: number;
  status?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  sort?: string;
};

export function listAdminOrders(
  filters: AdminOrderFilters = {},
  signal?: AbortSignal,
): Promise<AdminOrderListResponse> {
  const params = new URLSearchParams();
  if (filters.page) params.set("page", String(filters.page));
  if (filters.limit) params.set("limit", String(filters.limit));
  if (filters.status) params.set("status", filters.status);
  if (filters.search) params.set("search", filters.search);
  if (filters.dateFrom) params.set("date_from", filters.dateFrom);
  if (filters.dateTo) params.set("date_to", filters.dateTo);
  if (filters.sort) params.set("sort", filters.sort);
  const query = params.toString();
  const path = `/admin/orders${query ? `?${query}` : ""}`;
  const response = signal ? request<any>(path, { signal }) : request<any>(path);
  return response.then((response) => ({
    items: (response.items || response.orders || []).map((o: any): AdminOrderRow => ({
      id: Number(o.id) || o.id,
      order_number: o.order_number || String(o.id),
      buyer_id: Number(o.buyer_id) || 0,
      business: o.business || o.business_name || o.buyer || null,
      status: o.status,
      total: String(o.total || o.amount || "0"),
      items: Number(o.items ?? o.item_count ?? 0),
      created_at: o.created_at || o.date || "",
    })),
    page: Number(response.page) || 1,
    limit: Number(response.limit) || 10,
    totalCount: Number(response.totalCount ?? response.total_count ?? 0),
    nextPage: response.nextPage ?? null,
  }));
}

export function getAdminOrder(orderId: number) {
  return request<OrderDetail>(`/admin/orders/${orderId}`);
}

export type AlterOrderPayload = {
  items: Array<{ item_id: number; quantity: number }>;
  reason_code: string;
  custom_reason?: string;
  reason?: string;
};

export function approveOrder(orderId: number) {
  return request<{ ok: boolean; order_number: string; status: string }>(
    `/admin/orders/${orderId}/approve`,
    { method: "POST" },
  );
}

export function rejectOrder(
  orderId: number,
  reason: string,
  extra?: { reason_code?: string; custom_reason?: string },
) {
  return request<{ ok: boolean; order_number: string; status: string }>(
    `/admin/orders/${orderId}/reject`,
    {
      method: "POST",
      body: JSON.stringify({
        reason,
        reason_code: extra?.reason_code,
        custom_reason: extra?.custom_reason,
      }),
    },
  );
}

export function alterOrder(orderId: number, payload: AlterOrderPayload) {
  return request<{
    ok: boolean;
    order_number: string;
    status: string;
    total: string;
    items: number;
    reason: string;
  }>(`/admin/orders/${orderId}/alter`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateOrderStatus(
  orderId: number,
  status: "processing" | "dispatched" | "delivered" | "cancelled",
  reason?: string,
) {
  return request<{ ok: boolean; order_number: string; status: string }>(
    `/admin/orders/${orderId}/status`,
    { method: "PATCH", body: JSON.stringify({ status, reason }) },
  );
}

export function updateFulfillment(
  orderId: number,
  items: Array<{ item_id: number; fulfilled_quantity: number }>,
) {
  return request<{ ok: boolean; order_number: string }>(`/admin/orders/${orderId}/items`, {
    method: "PUT",
    body: JSON.stringify({ items }),
  });
}

export function recordShipment(
  orderId: number,
  body: { carrier?: string; tracking_reference?: string },
) {
  return request<{ ok: boolean; order_number: string }>(`/admin/orders/${orderId}/shipment`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

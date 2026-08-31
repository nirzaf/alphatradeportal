import { mapOrderDetail, request, type OrderDetailWire } from "@alphatrade/shared/api";
import type { AdminOrderListResponse, AdminOrderRow } from "@alphatrade/shared";

type JsonRecord = Record<string, unknown>;

type AdminOrderListPayload = JsonRecord & {
  items?: unknown;
  orders?: unknown;
  page?: unknown;
  limit?: unknown;
  totalCount?: unknown;
  total_count?: unknown;
  nextPage?: unknown;
};

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null ? (value as JsonRecord) : null;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asOrderRows(value: unknown): JsonRecord[] {
  return Array.isArray(value)
    ? value.map(asRecord).filter((item): item is JsonRecord => item !== null)
    : [];
}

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
  const responsePromise = signal
    ? request<AdminOrderListPayload>(path, { signal })
    : request<AdminOrderListPayload>(path);
  return responsePromise.then((response) => {
    const responseRows = response.items ?? response.orders;
    return {
      items: asOrderRows(responseRows).map((order): AdminOrderRow => {
        const id = asNumber(order.id);
        const business =
          asString(order.business) ||
          asString(order.business_name) ||
          asString(order.buyer) ||
          null;
        return {
          id,
          order_number: asString(order.order_number, String(id)),
          buyer_id: asNumber(order.buyer_id),
          business,
          status: asString(order.status),
          total: asString(order.total) || asString(order.amount, "0"),
          items: asNumber(order.items ?? order.item_count),
          created_at: asString(order.created_at) || asString(order.date),
        };
      }),
      page: asNumber(response.page, 1),
      limit: asNumber(response.limit, 10),
      totalCount: asNumber(response.totalCount ?? response.total_count),
      nextPage:
        response.nextPage === null || response.nextPage === undefined
          ? null
          : asNumber(response.nextPage),
    } satisfies AdminOrderListResponse;
  });
}

export function getAdminOrder(orderId: number) {
  return request<OrderDetailWire>(`/admin/orders/${orderId}`).then(mapOrderDetail);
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

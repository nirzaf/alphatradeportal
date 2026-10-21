import { request } from "@alphatrade/shared/api";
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
  orderNumber?: string;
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
  if (filters.orderNumber) params.set("orderNumber", filters.orderNumber);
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

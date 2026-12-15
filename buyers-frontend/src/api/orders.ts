import {
  mapOrderDetail,
  request,
  requestFile,
  RequestError,
  type OrderDetailWire,
} from "@alphatrade/shared/api";
import type { OrderRow } from "@alphatrade/shared";
import type { components } from "@alphatrade/shared";

type OrderListWire = components["schemas"]["OrderListResponse"];
type OrderItemCreate = components["schemas"]["OrderItemCreate"];
type OrderCreateResponse = components["schemas"]["OrderCreateResponse"];
export type DeliveryDetails = components["schemas"]["DeliveryDetails"];
export type BuyerOrderPayload = {
  delivery?: DeliveryDetails;
  items: OrderItemCreate[];
  po_reference?: string;
  payment_terms?: string;
  requested_delivery_date?: string;
  delivery_address?: string;
  billing_address?: string;
  notes?: string;
};

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `buyer-order-${crypto.randomUUID()}`;
  }
  return `buyer-order-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function submitOrder(
  itemsOrPayload: OrderItemCreate[] | BuyerOrderPayload,
  idempotencyKey = createIdempotencyKey(),
) {
  const payload = Array.isArray(itemsOrPayload) ? { items: itemsOrPayload } : itemsOrPayload;
  return request<OrderCreateResponse>("/orders", {
    method: "POST",
    noAutomaticRetry: true,
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(payload),
  });
}

export function getMyOrders(
  options: { page?: number; search?: string; signal?: AbortSignal; deliveredOnly?: boolean } = {},
) {
  const params = new URLSearchParams({ page: String(options.page ?? 1), limit: "10" });
  if (options.search?.trim()) params.set("search", options.search.trim());
  if (options.deliveredOnly) params.set("deliveredOnly", "true");
  return request<OrderListWire>(`/orders?${params}`, { signal: options.signal }).then(
    (response) => ({
      ...response,
      orders: response.orders.map((order): OrderRow => ({
        ...order,
        amount: Number(order.amount),
        buyer: order.buyer ?? undefined,
        invoice_available: order.invoice_available,
        invoice_generated_at: order.invoice_generated_at ?? null,
      })),
    }),
  );
}

export function getOrderDetail(orderNumber: string, signal?: AbortSignal) {
  const path = `/orders/${orderNumber}`;
  const response = signal
    ? request<OrderDetailWire>(path, { signal })
    : request<OrderDetailWire>(path);
  return response.then(mapOrderDetail);
}

export function cancelMyOrder(orderNumber: string, reason?: string) {
  return request<{ ok: boolean; order_number: string; status: string; reason: string }>(
    `/orders/${orderNumber}/cancel`,
    {
      method: "POST",
      body: JSON.stringify({ reason: reason || "Cancelled by buyer" }),
      noAutomaticRetry: true,
    },
  );
}

export async function getInvoicePdf(orderNumber: string) {
  const file = await requestFile(`/orders/${encodeURIComponent(orderNumber)}/invoice`);
  if (file.blob.type !== "application/pdf" || (await file.blob.slice(0, 5).text()) !== "%PDF-") {
    throw new RequestError("Invalid invoice PDF", 200, "INVALID_INVOICE_PDF", null, file.requestId);
  }
  return file;
}

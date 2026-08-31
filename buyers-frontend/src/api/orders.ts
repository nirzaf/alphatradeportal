import { request, requestFile } from "@alphatrade/shared/api";
import type { OrderDetail, OrderRow } from "@alphatrade/shared";
import type { components } from "@alphatrade/shared";

type OrderListWire = components["schemas"]["OrderListResponse"];
type OrderDetailWire = components["schemas"]["OrderDetailOut"];
type OrderItemCreate = components["schemas"]["OrderItemCreate"];
type OrderCreateResponse = components["schemas"]["OrderCreateResponse"];

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `buyer-order-${crypto.randomUUID()}`;
  }
  return `buyer-order-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function toOrderDetail(order: OrderDetailWire): OrderDetail {
  return {
    ...order,
    total: Number(order.total),
    business: order.business ?? null,
    contact: order.contact ?? null,
    phone: order.phone ?? null,
    delivery_address: order.delivery_address ?? null,
    billing_address: order.billing_address ?? null,
    po_reference: order.po_reference ?? null,
    payment_terms: order.payment_terms ?? null,
    requested_delivery_date: order.requested_delivery_date ?? null,
    carrier: order.carrier ?? null,
    tracking_reference: order.tracking_reference ?? null,
    cancel_reason: order.cancel_reason ?? null,
    rejection_reason: order.rejection_reason ?? null,
    notes: order.notes ?? null,
    items: order.items.map((item) => ({
      ...item,
      sku: item.sku ?? null,
      name: item.name ?? null,
      pack: item.pack ?? null,
      unit_price: Number(item.unit_price),
      original_price: item.original_price == null ? null : Number(item.original_price),
      line_total: item.line_total == null ? null : Number(item.line_total),
    })),
    history: order.history.map((entry) => ({
      ...entry,
      from_status: entry.from_status ?? null,
      actor_role: entry.actor_role ?? null,
      reason: entry.reason ?? null,
    })),
  };
}

export function submitOrder(items: OrderItemCreate[], idempotencyKey = createIdempotencyKey()) {
  return request<OrderCreateResponse>("/orders", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ items }),
  });
}

export function getMyOrders() {
  return request<OrderListWire>("/orders").then((response) => ({
    ...response,
    orders: response.orders.map((order): OrderRow => ({
      ...order,
      amount: Number(order.amount),
      buyer: order.buyer ?? undefined,
      invoice_available: order.invoice_available,
      invoice_generated_at: order.invoice_generated_at ?? null,
    })),
  }));
}

export function getOrderDetail(orderNumber: string, signal?: AbortSignal) {
  const path = `/orders/${orderNumber}`;
  const response = signal
    ? request<OrderDetailWire>(path, { signal })
    : request<OrderDetailWire>(path);
  return response.then(toOrderDetail);
}

export function cancelMyOrder(orderNumber: string, reason?: string) {
  return request<{ ok: boolean; order_number: string; status: string; reason: string }>(
    `/orders/${orderNumber}/cancel`,
    {
      method: "POST",
      body: JSON.stringify({ reason: reason || "Cancelled by buyer" }),
    },
  );
}

export function getInvoicePdf(orderNumber: string) {
  return requestFile(`/orders/${encodeURIComponent(orderNumber)}/invoice`);
}

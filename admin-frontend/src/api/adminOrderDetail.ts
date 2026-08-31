import { mapOrderDetail, request, type OrderDetailWire } from "@alphatrade/shared/api";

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

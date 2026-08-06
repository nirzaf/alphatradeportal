import { request } from "@alphatrade/shared/api";
import type { OrderDetail, OrderRow } from "@alphatrade/shared";

export function submitOrder(items: Array<{ product_id: number; quantity: number }>) {
  return request<{ ok: boolean; order_number: string; total: number; items: number }>("/orders", {
    method: "POST",
    body: JSON.stringify({ items }),
  });
}

export function getMyOrders() {
  return request<{ orders: OrderRow[] }>("/orders");
}

export function getOrderDetail(orderNumber: string) {
  return request<OrderDetail>(`/orders/${orderNumber}`);
}

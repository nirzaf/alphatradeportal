import type { components } from "./generated";
import type { OrderDetail } from "../types";

export type OrderDetailWire = components["schemas"]["OrderDetailOut"];

export function mapOrderDetail(order: OrderDetailWire): OrderDetail {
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
      price_unit: item.price_unit ?? null,
      pieces_per_unit: item.pieces_per_unit ?? null,
      custom_unit_label: item.custom_unit_label ?? null,
      original_price: item.original_price == null ? null : Number(item.original_price),
      line_total: item.line_total == null ? null : Number(item.line_total),
    })),
    history: (order.history ?? []).map((entry) => ({
      ...entry,
      from_status: entry.from_status ?? null,
      actor_role: entry.actor_role ?? null,
      reason: entry.reason ?? null,
    })),
  };
}

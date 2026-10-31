import type { components } from "@alphatrade/shared";
import { request } from "@alphatrade/shared/api";

type Schemas = components["schemas"];
export type OrderActivity = Schemas["ActivityPage"];
export type ActivityPerson = Schemas["ActivityPerson"];
export type OrderNoteCommand = Schemas["NoteCreate"];
export type OrderNoteResult = Schemas["NoteOut"];

export function getOrderActivity(orderId: number, page = 1, signal?: AbortSignal) {
  return request<OrderActivity>(`/admin/orders/${orderId}/activity?page=${page}&limit=25`, {
    signal,
  });
}

export function postOrderNote(orderId: number, command: OrderNoteCommand, signal?: AbortSignal) {
  return request<OrderNoteResult>(`/admin/orders/${orderId}/notes`, {
    method: "POST",
    body: JSON.stringify(command),
    signal,
  });
}

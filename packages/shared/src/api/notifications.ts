import { request } from "./client";
import type { NotificationListResponse } from "../types";

export function getNotifications(limit = 25) {
  return request<NotificationListResponse>(`/notifications?limit=${limit}`);
}

export function markNotificationRead(id: number) {
  return request<{ ok: boolean }>(`/notifications/${id}/read`, { method: "PATCH" });
}

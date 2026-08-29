import { request } from "./client";
import type { NotificationListResponse } from "../types";

export function getNotifications(limit = 25, signal?: AbortSignal) {
  const path = `/notifications?limit=${limit}`;
  return signal
    ? request<NotificationListResponse>(path, { signal })
    : request<NotificationListResponse>(path);
}

export function markNotificationRead(id: number) {
  return request<{ ok: boolean }>(`/notifications/${id}/read`, { method: "PATCH" });
}

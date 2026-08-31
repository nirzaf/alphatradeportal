import { request } from "./client";
import type { components, operations } from "./generated";
import type { NotificationItem, NotificationListResponse } from "../types";

type NotificationListWire = components["schemas"]["NotificationListResponse"];
type MarkNotificationReadResponse =
  operations["mark_read_api_v1_notifications__notification_id__read_patch"]["responses"][200]["content"]["application/json"];

function mapNotifications(response: NotificationListWire): NotificationListResponse {
  return {
    notifications: response.notifications.map((notification): NotificationItem => ({
      ...notification,
      body: notification.body ?? null,
      title_key: notification.title_key ?? null,
      body_key: notification.body_key ?? null,
      variables: notification.variables ?? null,
      entity_type: notification.entity_type ?? null,
      entity_id: notification.entity_id ?? null,
      read: notification.read ?? false,
    })),
    unreadCount: response.unreadCount ?? 0,
    totalCount: response.totalCount ?? null,
    nextPage: response.nextPage ?? null,
  };
}

export function getNotifications(limit = 25, signal?: AbortSignal) {
  const path = `/notifications?limit=${limit}`;
  const response = signal
    ? request<NotificationListWire>(path, { signal })
    : request<NotificationListWire>(path);
  return response.then(mapNotifications);
}

export function markNotificationRead(id: number) {
  return request<MarkNotificationReadResponse>(`/notifications/${id}/read`, { method: "PATCH" });
}

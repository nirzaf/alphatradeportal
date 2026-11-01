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
      bodyTruncated: notification.bodyTruncated ?? false,
      title_key: notification.title_key ?? null,
      body_key: notification.body_key ?? null,
      variables: notification.variables ?? null,
      entity_type: notification.entity_type ?? null,
      entity_id: notification.entity_id ?? null,
      read: notification.read ?? false,
      readAt: notification.readAt ?? null,
      target: notification.target ?? null,
    })),
    unreadCount: response.unreadCount ?? 0,
    totalCount: response.totalCount ?? null,
    nextPage: response.nextPage ?? null,
    nextCursor: response.nextCursor ?? null,
    asOfUtc: response.asOfUtc ?? undefined,
    partialData: false,
  };
}

export function getNotifications(limit = 25, signal?: AbortSignal) {
  const path = `/notifications?limit=${limit}`;
  const response = signal
    ? request<NotificationListWire>(path, { signal })
    : request<NotificationListWire>(path);
  return response.then(mapNotifications);
}

export type NotificationListOptions = { unreadOnly?: boolean; cursor?: string | null };

export function getNotificationPage(
  limit = 20,
  options: NotificationListOptions = {},
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (options.unreadOnly) params.set("unreadOnly", "true");
  if (options.cursor) params.set("cursor", options.cursor);
  const response = request<unknown>(`/notifications?${params}`, signal ? { signal } : {});
  return response.then(mapNotificationEnvelope);
}

function mapNotificationEnvelope(value: unknown): NotificationListResponse {
  if (!value || typeof value !== "object") throw new Error("Invalid notifications response");
  const envelope = value as Record<string, unknown>;
  if (
    !Array.isArray(envelope.notifications) ||
    !Number.isSafeInteger(envelope.unreadCount) ||
    (envelope.unreadCount as number) < 0
  ) {
    throw new Error("Invalid notifications response");
  }
  let partialData = false;
  const notifications = envelope.notifications.flatMap((item): NotificationItem[] => {
    if (
      !item ||
      typeof item !== "object" ||
      !Number.isSafeInteger((item as Record<string, unknown>).id) ||
      ((item as Record<string, unknown>).id as number) <= 0
    ) {
      partialData = true;
      return [];
    }
    const row = item as Record<string, unknown>;
    const safe: NotificationItem = {
      id: row.id as number,
      type: typeof row.type === "string" ? row.type : "unknown",
      title: typeof row.title === "string" ? row.title : "Notification",
      body: typeof row.body === "string" ? row.body : null,
      title_key: typeof row.title_key === "string" ? row.title_key : null,
      body_key: typeof row.body_key === "string" ? row.body_key : null,
      variables:
        row.variables && typeof row.variables === "object" && !Array.isArray(row.variables)
          ? Object.fromEntries(
              Object.entries(row.variables as Record<string, unknown>)
                .flatMap(([key, entry]) =>
                  typeof entry === "string" ||
                  (typeof entry === "number" && Number.isFinite(entry)) ||
                  entry === null
                    ? [[key.slice(0, 80), typeof entry === "string" ? entry.slice(0, 500) : entry]]
                    : [],
                )
                .slice(0, 32),
            )
          : null,
      entity_type: typeof row.entity_type === "string" ? row.entity_type : null,
      entity_id: typeof row.entity_id === "string" ? row.entity_id : null,
      read: row.read === true,
      readAt: typeof row.readAt === "string" ? row.readAt : null,
      target:
        row.target && typeof row.target === "object" && !Array.isArray(row.target)
          ? (row.target as Record<string, string | number | null>)
          : null,
      created_at: typeof row.created_at === "string" ? row.created_at : "",
      bodyTruncated: row.bodyTruncated === true,
    };
    if (
      typeof row.title !== "string" ||
      (row.body !== undefined && row.body !== null && typeof row.body !== "string")
    )
      partialData = true;
    return [safe];
  });
  const totalCount = envelope.totalCount;
  if (
    totalCount !== undefined &&
    totalCount !== null &&
    (!Number.isSafeInteger(totalCount) || (totalCount as number) < 0)
  )
    throw new Error("Invalid notifications response");
  return {
    notifications,
    unreadCount: envelope.unreadCount as number,
    totalCount: typeof totalCount === "number" ? totalCount : null,
    nextPage: typeof envelope.nextPage === "number" ? envelope.nextPage : null,
    nextCursor: typeof envelope.nextCursor === "string" ? envelope.nextCursor : null,
    asOfUtc: typeof envelope.asOfUtc === "string" ? envelope.asOfUtc : undefined,
    partialData,
  };
}

export function markNotificationRead(id: number) {
  return request<MarkNotificationReadResponse>(`/notifications/${id}/read`, { method: "PATCH" });
}

export function markNotificationsRead(ids: number[]) {
  return request<unknown>("/notifications/read", {
    method: "PATCH",
    body: JSON.stringify({
      ids: [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0),
    }),
  }).then((value) => {
    if (!value || typeof value !== "object") throw new Error("Invalid notification read receipt");
    const receipt = value as Record<string, unknown>;
    const acknowledged = receipt.acknowledged;
    const unavailable = receipt.unavailable;
    const validIds = (ids: unknown): ids is number[] =>
      Array.isArray(ids) &&
      ids.every((id) => Number.isSafeInteger(id) && (id as number) > 0) &&
      new Set(ids).size === ids.length;
    if (
      !validIds(acknowledged) ||
      !validIds(unavailable) ||
      !Number.isSafeInteger(receipt.unreadCount) ||
      (receipt.unreadCount as number) < 0 ||
      acknowledged.some((id) => unavailable.includes(id))
    ) {
      throw new Error("Invalid notification read receipt");
    }
    return { acknowledged, unavailable, unreadCount: receipt.unreadCount as number };
  });
}

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getNotificationPage } from "../api/notifications";
import { queryKeys } from "../query/keys";
import type { NotificationListResponse } from "../types";

export type UseNotificationsOptions = {
  pollIntervalMs?: number;
  realtime?: boolean;
  unreadOnly?: boolean;
  cursor?: string | null;
  surface?: "buyer" | "admin" | "super_admin";
  role?: string;
};

const NOTIFICATION_SAFETY_REFRESH_MS = 60_000;
const RECONNECT_INITIAL_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

function useNotificationRealtime(
  userId: number,
  limit: number,
  enabled: boolean,
  unreadOnly = false,
  surface: "buyer" | "admin" | "super_admin" = "buyer",
  role = "buyer",
): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled || userId <= 0) return;

    const notificationQueryKey = queryKeys.notifications(
      userId,
      limit,
      unreadOnly ? { unreadOnly: true } : {},
    );
    let disposed = false;
    let stopRealtime: (() => void) | null = null;

    void import("../api/notification-realtime")
      .then(({ startNotificationRealtime }) => {
        if (disposed) return;
        stopRealtime = startNotificationRealtime({
          notificationQueryKey,
          queryClient,
          surface,
          role,
        });
      })
      .catch(() => {
        // The REST query and its 60-second safety refresh remain authoritative
        // if a realtime chunk cannot be loaded.
      });

    return () => {
      disposed = true;
      stopRealtime?.();
    };
  }, [enabled, limit, queryClient, role, surface, unreadOnly, userId]);
}

export function useNotifications(
  userId: number,
  limit = 20,
  options: UseNotificationsOptions = {},
) {
  const realtime = options.realtime === true;
  const pollIntervalMs = realtime
    ? NOTIFICATION_SAFETY_REFRESH_MS
    : options.pollIntervalMs !== undefined && options.pollIntervalMs > 0
      ? options.pollIntervalMs
      : false;

  const listOptions = {
    ...(options.unreadOnly ? { unreadOnly: true } : {}),
    ...(options.cursor ? { cursor: options.cursor } : {}),
  };
  const notificationQueryKey = queryKeys.notifications(userId, limit, listOptions);
  useNotificationRealtime(
    userId,
    limit,
    realtime,
    options.unreadOnly,
    options.surface,
    options.role,
  );

  return useQuery<NotificationListResponse, Error>({
    queryKey: notificationQueryKey,
    enabled: userId > 0,
    staleTime: 5_000,
    refetchInterval: pollIntervalMs,
    retry: 0,
    queryFn: async ({ signal }) => {
      return getNotificationPage(limit, listOptions, signal);
    },
  });
}

export {
  NOTIFICATION_SAFETY_REFRESH_MS,
  RECONNECT_INITIAL_MS,
  RECONNECT_MAX_MS,
  useNotificationRealtime,
};

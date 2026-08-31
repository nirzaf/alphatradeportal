import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getNotifications } from "../api/notifications";
import { queryKeys } from "../query/keys";
import type { NotificationListResponse } from "../types";

export type UseNotificationsOptions = {
  pollIntervalMs?: number;
  realtime?: boolean;
};

const NOTIFICATION_SAFETY_REFRESH_MS = 60_000;
const RECONNECT_INITIAL_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

function useNotificationRealtime(userId: number, limit: number, enabled: boolean): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled || userId <= 0) return;

    const notificationQueryKey = queryKeys.notifications(userId, limit);
    let disposed = false;
    let stopRealtime: (() => void) | null = null;

    void import("../api/notification-realtime")
      .then(({ startNotificationRealtime }) => {
        if (disposed) return;
        stopRealtime = startNotificationRealtime({
          notificationQueryKey,
          queryClient,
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
  }, [enabled, limit, queryClient, userId]);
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

  useNotificationRealtime(userId, limit, realtime);

  return useQuery<NotificationListResponse, Error>({
    queryKey: queryKeys.notifications(userId, limit),
    enabled: userId > 0,
    staleTime: 5_000,
    refetchInterval: pollIntervalMs,
    retry: 0,
    queryFn: ({ signal }) => getNotifications(limit, signal),
  });
}

export {
  NOTIFICATION_SAFETY_REFRESH_MS,
  RECONNECT_INITIAL_MS,
  RECONNECT_MAX_MS,
  useNotificationRealtime,
};

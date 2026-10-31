import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getNotificationPage } from "../api/notifications";
import {
  invalidateStockReads,
  STOCK_RESUME_REFRESH_MIN_INTERVAL_MS,
  STOCK_SAFETY_REFRESH_MS,
} from "../api/stock-invalidation";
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
  const lastStockRefreshAt = useRef(0);
  const stockRefreshInFlight = useRef(false);
  const refreshStockReads = useCallback(() => {
    if (
      userId <= 0 ||
      (typeof navigator !== "undefined" && navigator.onLine === false) ||
      document.visibilityState === "hidden" ||
      stockRefreshInFlight.current ||
      Date.now() - lastStockRefreshAt.current < STOCK_RESUME_REFRESH_MIN_INTERVAL_MS
    )
      return;
    lastStockRefreshAt.current = Date.now();
    stockRefreshInFlight.current = true;
    void invalidateStockReads(queryClient, surface, role)
      .catch(() => undefined)
      .finally(() => {
        stockRefreshInFlight.current = false;
      });
  }, [queryClient, role, surface, userId]);

  useEffect(() => {
    if (!enabled || userId <= 0) return;
    const interval = window.setInterval(refreshStockReads, STOCK_SAFETY_REFRESH_MS);
    const resume = () => refreshStockReads();
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", resume);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [enabled, refreshStockReads, userId]);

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
          refreshStockReads,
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
  }, [enabled, limit, queryClient, refreshStockReads, role, surface, unreadOnly, userId]);
}

export function useNotifications(
  userId: number,
  limit = 20,
  options: UseNotificationsOptions = {},
) {
  const realtime = options.realtime === true;
  const pollIntervalMs = realtime
    ? STOCK_SAFETY_REFRESH_MS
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
  STOCK_SAFETY_REFRESH_MS,
  STOCK_RESUME_REFRESH_MIN_INTERVAL_MS,
  RECONNECT_INITIAL_MS,
  RECONNECT_MAX_MS,
  useNotificationRealtime,
};

import { useQuery } from "@tanstack/react-query";
import { getNotifications } from "../api/notifications";
import { queryKeys } from "../query/keys";
import type { NotificationListResponse } from "../types";

export type UseNotificationsOptions = {
  pollIntervalMs?: number;
};

export function useNotifications(
  userId: number,
  limit = 20,
  options: UseNotificationsOptions = {},
) {
  const pollIntervalMs =
    options.pollIntervalMs !== undefined && options.pollIntervalMs > 0
      ? options.pollIntervalMs
      : false;

  return useQuery<NotificationListResponse, Error>({
    queryKey: queryKeys.notifications(userId, limit),
    enabled: userId > 0,
    staleTime: 5_000,
    refetchInterval: pollIntervalMs,
    retry: 0,
    queryFn: ({ signal }) => getNotifications(limit, signal),
  });
}

import { useQuery } from "@tanstack/react-query";
import { getNotifications } from "../api/notifications";
import { queryKeys } from "../query/keys";
import type { NotificationListResponse } from "../types";

export function useNotifications(userId: number, limit = 20) {
  return useQuery<NotificationListResponse, Error>({
    queryKey: queryKeys.notifications(userId, limit),
    enabled: userId > 0,
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => getNotifications(limit, signal),
  });
}

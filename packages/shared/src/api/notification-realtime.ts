import type { QueryClient } from "@tanstack/react-query";
import { RequestError, requestStream } from "./client";
import { consumeNotificationStream, NOTIFICATION_STREAM_PATH } from "./notification-stream";
import { invalidateStockReads } from "./stock-invalidation";
import type { NotificationItem, NotificationListResponse } from "../types";

const RECONNECT_INITIAL_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const STABLE_CONNECTION_MS = 10_000;

type StartNotificationRealtimeOptions = {
  notificationQueryKey: readonly unknown[];
  queryClient: QueryClient;
  surface: "buyer" | "admin" | "super_admin";
  role: string;
  refreshStockReads?: () => void;
};

function notificationSignature(item: NotificationItem): string {
  return JSON.stringify([item.id, item.type, item.entity_type, item.entity_id, item.target]);
}

export function invalidateChangedDomains(
  queryClient: QueryClient,
  before: NotificationListResponse | undefined,
  after: NotificationListResponse | undefined,
  surface: "buyer" | "admin" | "super_admin",
  role: string,
  forceWorkspace: boolean,
) {
  if (!after) return;
  const previous = new Set((before?.notifications ?? []).map(notificationSignature));
  const changed =
    forceWorkspace ||
    after.notifications.some((item) => !previous.has(notificationSignature(item)));
  if (!changed) return;

  const families = new Set<string>();
  const changedBuyerOrderNumbers = new Set<string>();
  for (const item of after.notifications) {
    if (previous.has(notificationSignature(item))) continue;
    switch (item.entity_type) {
      case "order":
        families.add("orders");
        if (typeof item.entity_id === "string" && item.entity_id.trim()) {
          changedBuyerOrderNumbers.add(item.entity_id.trim());
        }
        break;
      case "buyer":
        families.add("buyers");
        break;
      case "claim":
        families.add("claims");
        break;
      case "product":
        families.add("products");
        break;
      case "product_image":
        families.add("images");
        break;
      case "media_asset":
        families.add("media");
        break;
      default:
        break;
    }
  }
  if (forceWorkspace) {
    if (surface === "buyer") {
      families.add("orders");
      families.add("claims");
      families.add("products");
    }
    if (surface === "admin" && role !== "catalog_staff") {
      families.add("orders");
      families.add("buyers");
      families.add("claims");
    }
  }

  const invalidate = (key: readonly unknown[]) => {
    void queryClient.invalidateQueries({ queryKey: key });
  };
  if (surface === "buyer") {
    if (families.has("orders")) invalidate(["buyer", "orders"]);
    for (const orderNumber of changedBuyerOrderNumbers) {
      invalidate(["buyer", "order", orderNumber]);
    }
    if (forceWorkspace) invalidate(["buyer", "order"]);
    if (families.has("claims")) invalidate(["buyer", "claims"]);
    if (families.has("products")) invalidate(["catalog"]);
    return;
  }
  if (surface === "admin") {
    if (families.has("orders") && role !== "catalog_staff") invalidate(["admin", "orders"]);
    if (families.has("buyers") && role !== "catalog_staff") invalidate(["admin", "buyers"]);
    if (families.has("claims") && role !== "catalog_staff") {
      window.dispatchEvent(new CustomEvent("alpha:notification-claims-changed"));
    }
    if (families.has("products") || families.has("images")) {
      invalidate(["admin", "catalog"]);
      invalidate(["admin", "product"]);
      invalidate(["admin", "image-enhancements"]);
    }
    if (families.has("media")) {
      invalidate(["admin", "media-list"]);
      invalidate(["admin", "media", "asset"]);
    }
    return;
  }
  if (surface === "super_admin" && families.has("feedback"))
    invalidate(["super-admin", "feedback"]);
}

export function startNotificationRealtime({
  notificationQueryKey,
  queryClient,
  surface,
  role,
  refreshStockReads: refreshStockReadsOption,
}: StartNotificationRealtimeOptions): () => void {
  let disposed = false;
  let activeController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let wakeRetry: (() => void) | null = null;
  let reconnectImmediately = false;
  let offline = typeof navigator !== "undefined" && navigator.onLine === false;
  let onlineWaiter: (() => void) | null = null;
  let hasConnectedBefore = false;
  const refreshStockReads =
    refreshStockReadsOption ?? (() => void invalidateStockReads(queryClient, surface, role));

  const wakeRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    const resolve = wakeRetry;
    wakeRetry = null;
    resolve?.();
  };

  const waitForRetry = (delayMs: number) =>
    new Promise<void>((resolve) => {
      if (disposed) {
        resolve();
        return;
      }
      wakeRetry = resolve;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        wakeRetry = null;
        resolve();
      }, delayMs);
    });

  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let refreshInFlight = false;
  let refreshPending = false;
  let refreshPendingWorkspace = false;
  const ownerNotificationQueryKey = notificationQueryKey.slice(0, 2);
  const refreshNotifications = (forceWorkspace = false) => {
    if (refreshTimer !== null) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (refreshInFlight) {
        refreshPending = true;
        refreshPendingWorkspace ||= forceWorkspace;
        return;
      }
      refreshInFlight = true;
      const before = queryClient.getQueriesData<NotificationListResponse>({
        queryKey: ownerNotificationQueryKey,
      });
      void queryClient
        .refetchQueries({ queryKey: ownerNotificationQueryKey, type: "active" })
        .then(() => {
          if (disposed) return;
          const after = queryClient.getQueriesData<NotificationListResponse>({
            queryKey: ownerNotificationQueryKey,
          });
          const afterByKey = new Map(after.map(([key, data]) => [JSON.stringify(key), data]));
          for (const [key, previous] of before) {
            invalidateChangedDomains(
              queryClient,
              previous,
              afterByKey.get(JSON.stringify(key)),
              surface,
              role,
              forceWorkspace,
            );
          }
        })
        .finally(() => {
          refreshInFlight = false;
          if (refreshPending && !disposed) {
            refreshPending = false;
            const pendingWorkspace = refreshPendingWorkspace;
            refreshPendingWorkspace = false;
            refreshNotifications(pendingWorkspace);
          }
        });
    }, 200);
  };

  const handleOnline = () => {
    offline = false;
    reconnectImmediately = true;
    activeController?.abort();
    wakeRetryTimer();
    onlineWaiter?.();
  };
  const handleOffline = () => {
    offline = true;
    activeController?.abort();
    wakeRetryTimer();
  };
  const waitUntilOnline = async () => {
    while (!disposed && offline) {
      await new Promise<void>((resolve) => {
        const resume = () => {
          window.removeEventListener("online", resume);
          if (onlineWaiter === resume) onlineWaiter = null;
          resolve();
        };
        onlineWaiter = resume;
        window.addEventListener("online", resume, { once: true });
      });
    }
  };

  const run = async () => {
    let backoffMs = RECONNECT_INITIAL_MS;

    while (!disposed) {
      await waitUntilOnline();
      if (disposed) break;
      const controller = new AbortController();
      activeController = controller;
      const connectedAt = Date.now();
      try {
        const response = await requestStream(NOTIFICATION_STREAM_PATH, {
          signal: controller.signal,
          // Realtime is an optional background transport. A terminal 401
          // means this connection cannot be used; it must not log the active
          // portal session out while the REST query remains authoritative.
          suppressUnauthorizedRedirect: true,
        });
        if (disposed) break;

        refreshNotifications(true);
        if (hasConnectedBefore) refreshStockReads();
        hasConnectedBefore = true;
        window.dispatchEvent(new Event("atc:app-update-state-check"));
        await consumeNotificationStream(
          response,
          controller.signal,
          refreshNotifications,
          refreshStockReads,
          () => window.dispatchEvent(new Event("atc:app-update-requested")),
        );
        if (Date.now() - connectedAt >= STABLE_CONNECTION_MS) {
          backoffMs = RECONNECT_INITIAL_MS;
        }
      } catch (error) {
        if (disposed) break;
        if (error instanceof RequestError && error.status === 401) break;
        // The durable REST query and the next reconnect provide recovery;
        // avoid surfacing a transient transport failure as page error UI.
      } finally {
        if (activeController === controller) activeController = null;
      }

      if (disposed) break;
      if (reconnectImmediately) {
        reconnectImmediately = false;
        continue;
      }
      const jitteredDelay = Math.round(backoffMs * (0.8 + Math.random() * 0.4));
      await waitForRetry(jitteredDelay);
      backoffMs = Math.min(RECONNECT_MAX_MS, backoffMs * 2);
    }
  };

  window.addEventListener("online", handleOnline);
  window.addEventListener("offline", handleOffline);
  void run();

  return () => {
    disposed = true;
    onlineWaiter?.();
    activeController?.abort();
    wakeRetryTimer();
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    window.removeEventListener("online", handleOnline);
    window.removeEventListener("offline", handleOffline);
  };
}

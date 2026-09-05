import type { QueryClient } from "@tanstack/react-query";
import { RequestError, requestStream } from "./client";
import { queryKeys } from "../query/keys";
import { consumeNotificationStream, NOTIFICATION_STREAM_PATH } from "./notification-stream";

const RECONNECT_INITIAL_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const STABLE_CONNECTION_MS = 10_000;

type StartNotificationRealtimeOptions = {
  notificationQueryKey: readonly unknown[];
  queryClient: QueryClient;
};

export function startNotificationRealtime({
  notificationQueryKey,
  queryClient,
}: StartNotificationRealtimeOptions): () => void {
  let disposed = false;
  let activeController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let wakeRetry: (() => void) | null = null;
  let reconnectImmediately = false;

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

  const refreshNotifications = () => {
    void queryClient.invalidateQueries({ queryKey: notificationQueryKey });
    void queryClient.invalidateQueries({ queryKey: queryKeys.buyerOrders() });
    void queryClient.invalidateQueries({ queryKey: ["buyer", "order"] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.portalData("buyer") });
  };

  const handleOnline = () => {
    reconnectImmediately = true;
    refreshNotifications();
    activeController?.abort();
    wakeRetryTimer();
  };

  const run = async () => {
    let backoffMs = RECONNECT_INITIAL_MS;
    let hasConnected = false;

    while (!disposed) {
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

        if (hasConnected) {
          refreshNotifications();
          await queryClient.refetchQueries({
            queryKey: notificationQueryKey,
            type: "active",
          });
        }
        hasConnected = true;
        await consumeNotificationStream(response, controller.signal, refreshNotifications);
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
      await waitForRetry(backoffMs);
      backoffMs = Math.min(RECONNECT_MAX_MS, backoffMs * 2);
    }
  };

  window.addEventListener("online", handleOnline);
  void run();

  return () => {
    disposed = true;
    activeController?.abort();
    wakeRetryTimer();
    window.removeEventListener("online", handleOnline);
  };
}

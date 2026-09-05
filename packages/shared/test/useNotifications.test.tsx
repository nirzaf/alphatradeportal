import { act, cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  getNotifications: vi.fn(),
  requestStream: vi.fn(),
  consumeNotificationStream: vi.fn(),
}));

vi.mock("../src/api/notifications", () => ({
  getNotifications: apiMocks.getNotifications,
}));
vi.mock("../src/api/client", () => ({
  RequestError: class RequestError extends Error {
    status = 0;
  },
  isAbortError: vi.fn(() => false),
  requestStream: apiMocks.requestStream,
}));
vi.mock("../src/api/notification-stream", () => ({
  consumeNotificationStream: apiMocks.consumeNotificationStream,
  NOTIFICATION_STREAM_PATH: "/notifications/stream",
}));

import { useNotifications } from "../src/hooks/useNotifications";
import { queryKeys } from "../src/query/keys";

let queryClient: QueryClient;
let onChanged: (() => void) | undefined;
let finishStream: (() => void) | undefined;

function Harness() {
  useNotifications(12, 20, { realtime: true });
  queryClient = useQueryClient();
  return null;
}

describe("realtime notification query integration", () => {
  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    onChanged = undefined;
    finishStream = undefined;
    apiMocks.getNotifications.mockReset().mockResolvedValue({
      notifications: [],
      unreadCount: 0,
      totalCount: 0,
      nextPage: null,
    });
    apiMocks.requestStream.mockReset().mockResolvedValue(new Response("", { status: 200 }));
    apiMocks.consumeNotificationStream
      .mockReset()
      .mockImplementation((_response: Response, _signal: AbortSignal, changed: () => void) => {
        onChanged = changed;
        return new Promise<void>((resolve) => {
          finishStream = resolve;
        });
      });
  });

  afterEach(() => {
    finishStream?.();
    cleanup();
    queryClient.clear();
  });

  it("invalidates the keyed REST query on notification.changed", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(onChanged).toBeDefined());
    expect(apiMocks.requestStream).toHaveBeenCalledWith(
      "/notifications/stream",
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        suppressUnauthorizedRedirect: true,
      }),
    );
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await act(async () => onChanged?.());

    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.notifications(12, 20),
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.buyerOrders() });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.portalData("buyer") });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["buyer", "order"] });
  });

  it("keeps the low-frequency safety refresh at one minute", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(queryClient.getQueryCache().find()).toBeDefined());
    expect(
      queryClient.getQueryCache().find(queryKeys.notifications(12, 20))?.observers[0],
    ).toBeDefined();
    expect(
      queryClient.getQueryCache().find(queryKeys.notifications(12, 20))?.options.refetchInterval,
    ).toBe(60_000);
  });

  it("refetches the authoritative query after reconnecting", async () => {
    const streamResolvers: Array<() => void> = [];
    apiMocks.consumeNotificationStream.mockImplementation(
      (_response: Response, _signal: AbortSignal, _changed: () => void) =>
        new Promise<void>((resolve) => streamResolvers.push(resolve)),
    );
    const refetch = vi.spyOn(queryClient, "refetchQueries");
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(streamResolvers).toHaveLength(1));
    streamResolvers.shift()?.();
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    await waitFor(() => expect(streamResolvers).toHaveLength(1));

    expect(refetch).toHaveBeenCalledWith({
      queryKey: queryKeys.notifications(12, 20),
      type: "active",
    });
    unmount();
    streamResolvers.forEach((resolve) => resolve());
  });

  it("aborts the stream when the consumer unmounts", async () => {
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(onChanged).toBeDefined());
    const signal = apiMocks.consumeNotificationStream.mock.calls[0]?.[1] as AbortSignal;
    unmount();

    expect(signal.aborted).toBe(true);
  });
});

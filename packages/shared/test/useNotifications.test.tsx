import { cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  getNotificationPage: vi.fn(),
  requestStream: vi.fn(),
  consumeNotificationStream: vi.fn(),
}));
vi.mock("../src/api/notifications", () => ({ getNotificationPage: apiMocks.getNotificationPage }));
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
  useNotifications(12, 20, { realtime: true, surface: "super_admin", role: "super_admin" });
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
    apiMocks.getNotificationPage.mockReset().mockResolvedValue({
      notifications: [],
      unreadCount: 0,
      totalCount: 0,
      nextPage: null,
      nextCursor: null,
      asOfUtc: "2026-10-21T00:00:00Z",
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

  it("coalesces stream events into an active notification query refresh only", async () => {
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
    const refetch = vi.spyOn(queryClient, "refetchQueries");
    onChanged?.();
    onChanged?.();
    await waitFor(
      () =>
        expect(refetch).toHaveBeenCalledWith({
          queryKey: queryKeys.notifications(12, 20),
          exact: true,
          type: "active",
        }),
      { timeout: 1000 },
    );
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryCache().find({ queryKey: queryKeys.buyerOrders() })).toBeUndefined();
    expect(
      queryClient.getQueryCache().find({ queryKey: queryKeys.portalData("buyer") }),
    ).toBeUndefined();
  });

  it("keeps one-minute REST safety refresh and the current keyed query", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(queryClient.getQueryCache().find(queryKeys.notifications(12, 20))).toBeDefined(),
    );
    expect(
      queryClient.getQueryCache().find(queryKeys.notifications(12, 20))?.observers[0],
    ).toBeDefined();
    expect(
      queryClient.getQueryCache().find(queryKeys.notifications(12, 20))?.options.refetchInterval,
    ).toBe(60_000);
  });

  it("reconciles once after the first successful stream connection", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    );
    const refetch = vi.spyOn(queryClient, "refetchQueries");
    await waitFor(
      () =>
        expect(refetch).toHaveBeenCalledWith({
          queryKey: queryKeys.notifications(12, 20),
          exact: true,
          type: "active",
        }),
      { timeout: 1000 },
    );
    expect(refetch).toHaveBeenCalledTimes(1);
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

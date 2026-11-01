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
let onStockChanged: (() => void) | undefined;
let finishStream: (() => void) | undefined;
function Harness() {
  useNotifications(12, 20, { realtime: true, surface: "buyer", role: "buyer" });
  queryClient = useQueryClient();
  return null;
}

describe("realtime notification query integration", () => {
  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    onChanged = undefined;
    onStockChanged = undefined;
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
      .mockImplementation(
        (
          _response: Response,
          _signal: AbortSignal,
          changed: () => void,
          stockChanged: () => void,
        ) => {
          onChanged = changed;
          onStockChanged = stockChanged;
          return new Promise<void>((resolve) => {
            finishStream = resolve;
          });
        },
      );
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
          queryKey: ["notifications", 12],
          type: "active",
        }),
      { timeout: 1000 },
    );
    expect(
      refetch.mock.calls.filter(
        ([filters]) => filters.queryKey?.[0] === "notifications" && filters.queryKey?.[1] === 12,
      ),
    ).toHaveLength(1);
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

  it("refreshes stock readers on a stock wake and bounds duplicate wakes", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(onStockChanged).toBeDefined());
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    onStockChanged?.();
    onStockChanged?.();

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ["catalog"], type: "active" }),
    );
    expect(
      invalidate.mock.calls.filter(
        ([filters]) => JSON.stringify(filters.queryKey) === JSON.stringify(["catalog"]),
      ),
    ).toHaveLength(1);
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
          queryKey: ["notifications", 12],
          type: "active",
        }),
      { timeout: 1000 },
    );
    expect(
      refetch.mock.calls.filter(
        ([filters]) => filters.queryKey?.[0] === "notifications" && filters.queryKey?.[1] === 12,
      ),
    ).toHaveLength(1);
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

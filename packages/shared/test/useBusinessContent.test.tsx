import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getBusinessContent } = vi.hoisted(() => ({ getBusinessContent: vi.fn() }));

vi.mock("../src/api/businessContent", () => ({ getBusinessContent }));

import { DEFAULT_BUSINESS_CONTENT, useBusinessContent } from "../src/hooks/useBusinessContent";
import { queryKeys } from "../src/query/keys";
import { createQueryWrapper, createTestQueryClient } from "./queryTestUtils";

describe("useBusinessContent", () => {
  beforeEach(() => getBusinessContent.mockReset());

  it("normalizes the response while keeping the legacy hook contract", async () => {
    getBusinessContent.mockResolvedValue({
      content: {
        delivery_headline: "Updated delivery",
        promoBannerUrl: "https://cdn.example.test/banner.webp",
        localized: {},
      },
    });

    const { result } = renderHook(() => useBusinessContent(true), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.isFetching).toBe(false));

    expect(result.current.error).toBe("");
    expect(result.current.sourceContent).toEqual({
      delivery_headline: "Updated delivery",
      promoBannerUrl: "https://cdn.example.test/banner.webp",
      localized: {},
    });
    expect(result.current.sourceUpdatedAtMs).toBeGreaterThan(0);
    expect(result.current.sourceIsSuccess).toBe(true);
    expect(result.current.content).toMatchObject({
      delivery_headline: "Updated delivery",
      promo_banner_url: "https://cdn.example.test/banner.webp",
      promoBannerUrl: "https://cdn.example.test/banner.webp",
    });
    expect(getBusinessContent).toHaveBeenCalledOnce();
  });

  it("returns defaults when the server omits optional content", async () => {
    getBusinessContent.mockResolvedValue({ content: undefined });

    const { result } = renderHook(() => useBusinessContent(), { wrapper: createQueryWrapper() });
    await waitFor(() => expect(result.current.isFetching).toBe(false));

    expect(result.current.content).toEqual(DEFAULT_BUSINESS_CONTENT);
    expect(result.current.sourceContent).toBeUndefined();
    expect(result.current.error).toBe("");
  });

  it("refreshes when a scheduled banner reaches its change time", async () => {
    getBusinessContent
      .mockResolvedValueOnce({
        content: {
          promo_banner_active: true,
          promo_banner_url: "https://cdn.example.test/soon.webp",
          promo_banner_next_change_at: new Date(Date.now() + 50).toISOString(),
        },
      })
      .mockResolvedValueOnce({ content: { promo_banner_active: false } });
    const { result } = renderHook(() => useBusinessContent(), { wrapper: createQueryWrapper() });

    await waitFor(() => expect(getBusinessContent).toHaveBeenCalledTimes(2), { timeout: 2000 });
    await waitFor(() => expect(result.current.content.promo_banner_active).toBe(false));
  });

  it("clears a pending scheduled-banner timer when the hook unmounts", async () => {
    const setTimeout = vi.spyOn(window, "setTimeout");
    const clearTimeout = vi.spyOn(window, "clearTimeout");
    getBusinessContent.mockResolvedValue({
      content: {
        promo_banner_active: true,
        promo_banner_next_change_at: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    const { unmount } = renderHook(() => useBusinessContent(), { wrapper: createQueryWrapper() });
    await waitFor(() => expect(getBusinessContent).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(setTimeout.mock.calls.some(([, delay]) => Number(delay) > 50_000)).toBe(true),
    );
    const scheduledTimer = setTimeout.mock.results.find(
      (result, index) => Number(setTimeout.mock.calls[index]?.[1]) > 50_000,
    )?.value;
    expect(scheduledTimer).toBeDefined();
    unmount();
    expect(clearTimeout).toHaveBeenCalledWith(scheduledTimer);
  });

  it("exposes a safe API error while retaining normalized defaults", async () => {
    getBusinessContent.mockRejectedValueOnce(new Error("Unable to load content"));
    const { result } = renderHook(() => useBusinessContent(), { wrapper: createQueryWrapper() });

    await waitFor(() => expect(result.current.error).toBe("Unable to load content"));
    expect(result.current.content).toEqual(DEFAULT_BUSINESS_CONTENT);
  });

  it("retains the original successful timestamp on a failed refresh without marking it successful", async () => {
    getBusinessContent
      .mockResolvedValueOnce({ content: { delivery_headline: "Original" } })
      .mockRejectedValueOnce(new Error("Unavailable"));
    const { result } = renderHook(() => useBusinessContent(), { wrapper: createQueryWrapper() });
    await waitFor(() => expect(result.current.sourceIsSuccess).toBe(true));
    const updated = result.current.sourceUpdatedAtMs;
    await result.current.refetch();
    await waitFor(() => expect(result.current.error).toBe("Unavailable"));
    expect(result.current.sourceIsSuccess).toBe(false);
    expect(result.current.sourceContent?.delivery_headline).toBe("Original");
    expect(result.current.sourceUpdatedAtMs).toBe(updated);
  });

  it("deduplicates concurrent consumers and reuses fresh cache data", async () => {
    let resolveRequest!: (value: { content: { delivery_headline: string } }) => void;
    getBusinessContent.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve;
      }),
    );
    const queryClient = createTestQueryClient();
    const wrapper = createQueryWrapper(queryClient);
    const first = renderHook(() => useBusinessContent(), { wrapper });
    const second = renderHook(() => useBusinessContent(), { wrapper });

    await waitFor(() => expect(getBusinessContent).toHaveBeenCalledOnce());
    resolveRequest({ content: { delivery_headline: "Cached delivery" } });
    await waitFor(() =>
      expect(first.result.current.content.delivery_headline).toBe("Cached delivery"),
    );
    expect(second.result.current.content.delivery_headline).toBe("Cached delivery");

    first.unmount();
    second.unmount();
    const cached = renderHook(() => useBusinessContent(), { wrapper });
    await waitFor(() => expect(cached.result.current.isFetching).toBe(false));
    expect(getBusinessContent).toHaveBeenCalledOnce();
  });

  it("refetches after the shared query is invalidated", async () => {
    getBusinessContent
      .mockResolvedValueOnce({ content: { delivery_headline: "First" } })
      .mockResolvedValueOnce({ content: { delivery_headline: "Updated" } });
    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useBusinessContent(), {
      wrapper: createQueryWrapper(queryClient),
    });
    await waitFor(() => expect(result.current.content.delivery_headline).toBe("First"));

    await queryClient.invalidateQueries({ queryKey: queryKeys.businessContent() });
    await waitFor(() => expect(result.current.content.delivery_headline).toBe("Updated"));
    expect(getBusinessContent).toHaveBeenCalledTimes(2);
  });

  it("passes cancellation to the shared API client when the consumer unmounts", async () => {
    let requestSignal!: AbortSignal;
    getBusinessContent.mockImplementation((signal: AbortSignal | undefined) => {
      requestSignal = signal;
      return new Promise((resolve) => {
        if (!signal) {
          resolve({ content: undefined });
          return;
        }
        signal.addEventListener("abort", () => resolve({ content: undefined }), { once: true });
      });
    });
    const { unmount } = renderHook(() => useBusinessContent(), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(getBusinessContent).toHaveBeenCalledOnce());
    expect(requestSignal).toBeInstanceOf(AbortSignal);

    unmount();
    expect(requestSignal.aborted).toBe(true);
  });
});

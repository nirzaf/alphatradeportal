import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getCatalogPage, getCatalogProduct } = vi.hoisted(() => ({
  getCatalogPage: vi.fn(),
  getCatalogProduct: vi.fn(),
}));

vi.mock("../src/api", () => ({ getCatalogPage, getCatalogProduct }));

import {
  useCatalogData,
  useCatalogProduct,
  useCatalogProductsByIds,
} from "../src/hooks/useCatalogData";
import { RequestError } from "../src/api/request-error";
import { createQueryWrapper } from "./queryTestUtils";

const filters = {
  category: "Glasswares",
  sort: "featured_rank",
  inStockOnly: true,
  specialOffersOnly: false,
  search: "cup",
  favourites: false,
};

const page = (id: number, nextCursor: string | null = null) => ({
  products: [{ id, name: `Product ${id}` }],
  items: [{ id, name: `Product ${id}` }],
  nextCursor,
  limit: 24,
  totalCount: 2,
  hasMore: nextCursor !== null,
  facets: null,
});

describe("useCatalogData", () => {
  beforeEach(() => {
    getCatalogPage.mockReset();
    getCatalogProduct.mockReset();
  });

  it("loads facet metadata once and sends cursor continuation requests without facets", async () => {
    getCatalogPage.mockResolvedValueOnce(page(1, "next")).mockResolvedValueOnce(page(2));

    const { result } = renderHook(() => useCatalogData(filters), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));

    expect(getCatalogPage).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "Glasswares",
        search: "cup",
        in_stock: true,
        include_facets: true,
      }),
      expect.any(AbortSignal),
    );

    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));

    expect(getCatalogPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "next", include_facets: false }),
      expect.any(AbortSignal),
    );
  });

  it("retains stale results on 503 and discards them on access denial", async () => {
    getCatalogPage.mockResolvedValueOnce(page(1));
    const { result } = renderHook(() => useCatalogData(filters), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    const lastSuccessfulAt = result.current.dataUpdatedAt;

    for (const status of [503, 403, 503]) {
      getCatalogPage.mockRejectedValueOnce(new RequestError("failed", status));
      await act(async () => {
        await result.current.refetch();
      });
      await waitFor(() => expect(result.current.error).toMatchObject({ status }));
      if (status === 403) {
        expect(result.current.accessDenied).toBe(true);
        expect(result.current.data).toBeUndefined();
      } else if (getCatalogPage.mock.calls.length === 2) {
        expect(result.current.data?.pages[0]).toEqual(page(1));
        expect(result.current.dataUpdatedAt).toBe(lastSuccessfulAt);
      } else {
        expect(result.current.data).toBeUndefined();
      }
      expect(getCatalogPage).toHaveBeenLastCalledWith(
        expect.objectContaining({ category: "Glasswares", search: "cup", in_stock: true }),
        expect.any(AbortSignal),
      );
    }
  });

  it("restarts an expired cursor from the current filters", async () => {
    getCatalogPage
      .mockResolvedValueOnce(page(1, "expired"))
      .mockRejectedValueOnce(new RequestError("expired", 409, "CATALOG_CURSOR_EXPIRED"))
      .mockResolvedValueOnce(page(2));
    const { result } = renderHook(() => useCatalogData(filters), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.data?.pages[0]).toEqual(page(1, "expired")));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toEqual([page(2)]));
    expect(getCatalogPage.mock.calls.map(([request]) => request.cursor)).toEqual([
      undefined,
      "expired",
      undefined,
    ]);
    expect(getCatalogPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: "Glasswares", search: "cup", in_stock: true }),
      expect.any(AbortSignal),
    );
  });

  it("keeps product detail reads independently cacheable and disabled without an id", async () => {
    const product = { id: 7, name: "Catalog item" };
    getCatalogProduct.mockResolvedValue(product);

    const disabled = renderHook(() => useCatalogProduct(null), {
      wrapper: createQueryWrapper(),
    });
    expect(disabled.result.current.fetchStatus).toBe("idle");
    expect(getCatalogProduct).not.toHaveBeenCalled();

    const { result } = renderHook(() => useCatalogProduct(7), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.data).toEqual(product));
    expect(getCatalogProduct).toHaveBeenCalledWith(7, expect.any(AbortSignal));
  });

  it("[NAV-DATA-001] normalizes saved IDs, preserves input order, and uses shared product query keys", async () => {
    getCatalogProduct.mockImplementation(async (productId: number) => ({
      id: productId,
      name: `Product ${productId}`,
    }));

    const { result } = renderHook(
      () => useCatalogProductsByIds([9, 5, 9, -1, 2.5, 0, Number.NaN] as number[]),
      { wrapper: createQueryWrapper() },
    );

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.products.map((product) => product.id)).toEqual([9, 5]);
    expect(result.current.error).toBeNull();
    expect(getCatalogProduct.mock.calls.map(([productId]) => productId)).toEqual([9, 5]);
  });

  it("[NAV-DATA-001] does not fetch in disabled mode", () => {
    const { result } = renderHook(() => useCatalogProductsByIds([7, 8], false), {
      wrapper: createQueryWrapper(),
    });

    expect(result.current).toEqual({
      products: [],
      isPending: false,
      error: null,
      refetch: expect.any(Function),
    });
    expect(getCatalogProduct).not.toHaveBeenCalled();
  });

  it("[NAV-DATA-001] returns partial success and the first detail error", async () => {
    getCatalogProduct.mockImplementation(async (productId: number) => {
      if (productId === 5) throw new Error("Product 5 unavailable");
      return { id: productId, name: `Product ${productId}` };
    });

    const { result } = renderHook(() => useCatalogProductsByIds([5, 9, 11]), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.products.map((product) => product.id)).toEqual([9, 11]);
    expect(result.current.error).toEqual(new Error("Product 5 unavailable"));
  });

  it("deduplicates concurrent detail reads through the existing cache key", async () => {
    getCatalogProduct.mockResolvedValue({ id: 42, name: "Shared product" });

    const { result } = renderHook(
      () => ({
        first: useCatalogProductsByIds([42]),
        second: useCatalogProductsByIds([42]),
      }),
      { wrapper: createQueryWrapper() },
    );

    await waitFor(() => expect(result.current.first.products).toHaveLength(1));
    expect(result.current.second.products).toHaveLength(1);
    expect(getCatalogProduct).toHaveBeenCalledTimes(1);
  });

  it("retries saved-product failures without scanning the catalog and restores saved order", async () => {
    getCatalogProduct.mockImplementation(async (id: number) => {
      if (id === 5) throw new Error("temporarily unavailable");
      return { id, name: `Product ${id}` };
    });
    const { result } = renderHook(() => useCatalogProductsByIds([5, 9, 5]), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.products.map(({ id }) => id)).toEqual([9]);
    expect(result.current.error?.message).toBe("temporarily unavailable");

    getCatalogProduct.mockImplementation(async (id: number) => ({ id, name: `Product ${id}` }));
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.products.map(({ id }) => id)).toEqual([5, 9]);
    expect(getCatalogProduct.mock.calls.map(([id]) => id)).toEqual([5, 9, 5, 9]);
    expect(getCatalogPage).not.toHaveBeenCalled();
  });

  it("reflects reordered and removed favourites without refetching fresh cached products", async () => {
    getCatalogProduct.mockImplementation(async (id: number) => ({ id, name: `Product ${id}` }));
    const { result, rerender } = renderHook(({ ids }) => useCatalogProductsByIds(ids), {
      initialProps: { ids: [5, 9] },
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.products).toHaveLength(2));
    const originalProducts = result.current.products;
    rerender({ ids: [5, 9] });
    expect(result.current.products).toBe(originalProducts);
    rerender({ ids: [9, 5] });
    expect(result.current.products.map(({ id }) => id)).toEqual([9, 5]);
    rerender({ ids: [9] });
    expect(result.current.products.map(({ id }) => id)).toEqual([9]);
    await act(async () => {
      await result.current.refetch();
    });
    expect(getCatalogProduct.mock.calls.map(([id]) => id)).toEqual([5, 9, 9]);
  });
});

it("keeps the original server boundary after pagination and discards continuation cursors", async () => {
  vi.useFakeTimers();
  const now = new Date("2030-01-01T00:00:00Z");
  vi.setSystemTime(now);
  getCatalogPage.mockReset();
  getCatalogPage
    .mockResolvedValueOnce({
      ...page(1, "old-cursor"),
      receivedAt: now.getTime(),
      asOfUtc: now.toISOString(),
      nextOfferBoundaryAt: new Date(now.getTime() + 8000).toISOString(),
    })
    .mockResolvedValueOnce(page(2))
    .mockResolvedValue(page(3));
  const hook = renderHook(() => useCatalogData({ ...filters, specialOffersOnly: true }), {
    wrapper: createQueryWrapper(),
  });
  try {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await act(async () => {
      await hook.result.current.fetchNextPage();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hook.result.current.data?.pages).toHaveLength(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5999);
    });
    expect(getCatalogPage).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(getCatalogPage).toHaveBeenCalledTimes(3);
    expect(getCatalogPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: undefined, include_facets: true }),
      expect.any(AbortSignal),
    );
    expect(hook.result.current.data?.pages).toHaveLength(1);
  } finally {
    hook.unmount();
    vi.useRealTimers();
  }
});

it("refreshes favourites from their own server boundary and cancels the timer on unmount", async () => {
  vi.useFakeTimers();
  const now = new Date("2030-01-01T00:00:00Z");
  vi.setSystemTime(now);
  getCatalogProduct.mockReset();
  getCatalogProduct
    .mockResolvedValueOnce({
      id: 7,
      price: 75,
      asOfUtc: now.toISOString(),
      nextOfferBoundaryAt: new Date(now.getTime() + 8000).toISOString(),
    })
    .mockResolvedValue({ id: 7, price: 100 });
  const hook = renderHook(() => useCatalogProductsByIds([7]), { wrapper: createQueryWrapper() });
  try {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(getCatalogProduct).toHaveBeenCalledTimes(2);
    expect(hook.result.current.products[0].price).toBe(100);
    hook.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(getCatalogProduct).toHaveBeenCalledTimes(2);
  } finally {
    hook.unmount();
    vi.useRealTimers();
  }
});

import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getCatalogPage, getCatalogProduct } = vi.hoisted(() => ({
  getCatalogPage: vi.fn(),
  getCatalogProduct: vi.fn(),
}));

vi.mock("../src/api", () => ({ getCatalogPage, getCatalogProduct }));

import { useCatalogData, useCatalogProduct } from "../src/hooks/useCatalogData";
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
});

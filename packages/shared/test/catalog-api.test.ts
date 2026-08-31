import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../src/api/client", () => ({ request }));

import { getCatalogPage } from "../src/api/catalog";

describe("catalog API transport", () => {
  beforeEach(() => request.mockReset());

  it("maps serialized prices and facet records into the catalog view model", async () => {
    request.mockResolvedValue({
      products: [
        {
          id: 7,
          sku: "TEA-7",
          name: "Tea",
          category: "Beverages",
          pack: "12 boxes",
          price: "1250.50",
          oldPrice: "1400.00",
          stock: 0,
          availability: "out_of_stock",
        },
      ],
      items: [],
      limit: 24,
      hasMore: false,
      facets: {
        totalCount: 1,
        inStockCount: 0,
        offerCount: 1,
        categoryCounts: { Beverages: 1 },
        priceBuckets: [{ min: 1000, max: 1500, count: 1 }],
      },
    });

    await expect(getCatalogPage({ limit: 24 })).resolves.toMatchObject({
      products: [
        {
          id: 7,
          price: 1250.5,
          oldPrice: 1400,
          stock: 0,
          inStock: false,
          availability: "out_of_stock",
          min: 1,
          images: [],
        },
      ],
      nextCursor: null,
      totalCount: null,
      facets: {
        categoryCounts: { Beverages: 1 },
        priceBuckets: [{ min: 1000, max: 1500, count: 1 }],
      },
    });
    expect(request).toHaveBeenCalledWith("/catalog/v2?limit=24", { signal: undefined });
  });
});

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
          priceUnit: "12pc",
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
          priceUnit: "12pc",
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

it("normalizes detail decimal prices and ignores invalid boundary hints", async () => {
  const { getCatalogProduct } = await import("../src/api/catalog");
  request.mockResolvedValue({
    id: 8,
    sku: "OFFER",
    name: "Offer",
    category: "Tea",
    pack: "case",
    priceUnit: "24pc",
    price: "75.00",
    oldPrice: "100.00",
    asOfUtc: "2030-10-20T09:00:00Z",
    nextOfferBoundaryAt: "not-a-date",
    offerEndsAt: "2030-10-20T12:00:00Z",
  });
  await expect(getCatalogProduct(8)).resolves.toMatchObject({
    price: 75,
    priceUnit: "24pc",
    oldPrice: 100,
    asOfUtc: "2030-10-20T09:00:00Z",
    nextOfferBoundaryAt: null,
    offerEndsAt: "2030-10-20T12:00:00Z",
  });
});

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

  it.each(["40pc", "60pc"] as const)(
    "accepts the newly supported %s unit from the catalog API",
    async (priceUnit) => {
      const catalogProduct = {
        id: 9,
        sku: `UNIT-${priceUnit}`,
        name: "Unit test product",
        category: "Beverages",
        pack: "case",
        priceUnit,
        price: "100.00",
        images: [],
      };
      request.mockResolvedValue({
        products: [catalogProduct],
        items: [catalogProduct],
        limit: 24,
        hasMore: false,
      });

      await expect(getCatalogPage({ limit: 24 })).resolves.toMatchObject({
        products: [{ priceUnit }],
        items: [{ priceUnit }],
      });
    },
  );

  it.each([
    ["pcs", 48, null],
    ["card", 6, null],
    ["case", 72, null],
    ["box", 36, null],
    ["bottle", 1, null],
    ["custom", 30, "Tray"],
  ] as const)("maps configured %s composition", async (priceUnit, count, label) => {
    const product = {
      id: 19,
      sku: `UNIT-${priceUnit}`,
      name: "Configured product",
      category: "Beverages",
      pack: "optional carton text",
      priceUnit,
      piecesPerUnit: count,
      customUnitLabel: label,
      price: "100.00",
      images: [],
    };
    request.mockResolvedValue({ products: [product], items: [product], limit: 24, hasMore: false });

    await expect(getCatalogPage({ limit: 24 })).resolves.toMatchObject({
      products: [
        { priceUnit, piecesPerUnit: count, customUnitLabel: label, pack: "optional carton text" },
      ],
      items: [{ priceUnit, piecesPerUnit: count, customUnitLabel: label }],
    });
  });

  it("fails closed when a new selling-unit token has no configured count", async () => {
    request.mockResolvedValue({
      products: [
        {
          id: 20,
          sku: "UNIT-BOX-MISSING-COUNT",
          name: "Box without count",
          category: "Beverages",
          pack: "",
          priceUnit: "box",
          price: "100.00",
          images: [],
        },
      ],
      items: [],
      limit: 24,
      hasMore: false,
    });

    await expect(getCatalogPage({ limit: 24 })).rejects.toThrow(
      "The server omitted the configured selling-unit piece count",
    );
  });

  it("rejects an unsupported present unit from the catalog API", async () => {
    request.mockResolvedValue({
      products: [
        {
          id: 10,
          sku: "UNIT-INVALID",
          name: "Invalid unit product",
          category: "Beverages",
          pack: "case",
          priceUnit: "30pc",
          price: "100.00",
          images: [],
        },
      ],
      items: [],
      limit: 24,
      hasMore: false,
    });

    await expect(getCatalogPage({ limit: 24 })).rejects.toThrow(
      "The server returned an unsupported product price unit",
    );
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

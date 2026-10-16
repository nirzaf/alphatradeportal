import type { Product } from "@alphatrade/shared";
import { describe, expect, it } from "vitest";
import {
  canPurchaseProduct,
  getMaximumValidQuantity,
  getNextPurchaseQuantity,
  getPreviousPurchaseQuantity,
  normalizeManualPurchaseQuantity,
  normalizePurchaseQuantity,
} from "@/components/catalog/productRules";

const baseProduct: Product = {
  id: 1,
  sku: "SKU-1",
  name: "Bulk tea",
  category: "Tea",
  pack: "Case",
  priceUnit: "each",
  price: 10,
  images: [],
  min: 100,
  increment: 10,
  maxQuantity: 130,
  stock: 123,
  inStock: true,
};

describe("catalog purchase rules", () => {
  it("normalizes quantities to MOQ and order increments", () => {
    expect(normalizePurchaseQuantity(baseProduct, 1)).toBe(100);
    expect(normalizePurchaseQuantity(baseProduct, 109)).toBe(110);
    expect(normalizePurchaseQuantity(baseProduct, 119)).toBe(120);
    expect(normalizePurchaseQuantity(baseProduct, 100.5)).toBe(110);
    expect(normalizePurchaseQuantity(baseProduct, 999)).toBe(120);
    expect(getNextPurchaseQuantity(baseProduct, 120)).toBe(120);
    expect(getPreviousPurchaseQuantity(baseProduct, 110)).toBe(100);
    expect(getPreviousPurchaseQuantity(baseProduct, 100)).toBe(0);
    expect(getMaximumValidQuantity(baseProduct)).toBe(120);
  });

  it("does not allow a product whose stock is below its MOQ", () => {
    const unavailable = { ...baseProduct, stock: 50 };
    expect(getMaximumValidQuantity(unavailable)).toBe(0);
    expect(canPurchaseProduct(unavailable)).toBe(false);
    expect(normalizePurchaseQuantity(unavailable, 100)).toBe(0);
  });

  it("does not use physical stock as a purchase limit when inventory is disabled", () => {
    const inventoryDisabled = {
      ...baseProduct,
      inventoryEnabled: false,
      inStock: true,
      stock: 0,
    };
    expect(getMaximumValidQuantity(inventoryDisabled)).toBe(130);
    expect(canPurchaseProduct(inventoryDisabled)).toBe(true);
  });

  it("keeps valid manual quantities and rounds off-step input upward", () => {
    expect(normalizeManualPurchaseQuantity(baseProduct, 100)).toBe(100);
    expect(normalizeManualPurchaseQuantity(baseProduct, 110)).toBe(110);
    expect(normalizeManualPurchaseQuantity(baseProduct, 109)).toBe(110);
    expect(normalizeManualPurchaseQuantity(baseProduct, 119)).toBe(120);
    expect(normalizeManualPurchaseQuantity(baseProduct, 1)).toBe(100);
    expect(normalizeManualPurchaseQuantity(baseProduct, 999)).toBe(120);
  });
});

import { describe, expect, it } from "vitest";
import type { PriceQuote } from "@/api/pricing";
import type { Product } from "@alphatrade/shared";
import { quoteKey, quoteMatchesCart } from "@/components/catalog/quoteState";

const quote: PriceQuote = {
  items: [
    {
      product_id: "7",
      quantity: 2,
      regular_price: "100.00",
      effective_price: "85.00",
      comparison_price: null,
      line_total: "170.00",
      price_source: "buyer_rule",
      price_rule_id: "3",
      price_rule_version: 1,
      price_unit: "each",
      pieces_per_unit: 1,
      custom_unit_label: null,
      inventory_unit_version: 1,
      quantity_pricing_available: true,
    },
  ],
  total: "170.00",
  currency: "LKR",
  pricing_revision: 1,
  as_of_utc: "2026-10-30T00:00:00Z",
  next_offer_boundary_at: null,
};

describe("quantity quote identity", () => {
  it("changes its key when quantity or principal changes", () => {
    const key = (buyer: number, cart: Record<number, number>) =>
      quoteKey(buyer, cart, () => undefined, []);
    expect(key(1, { 7: 2 })).not.toBe(key(1, { 7: 3 }));
    expect(key(1, { 7: 2 })).not.toBe(key(2, { 7: 2 }));
    expect(key(1, { 7: 2, 4: 1 })).toBe(key(1, { 4: 1, 7: 2 }));
  });
  it("keys both cart and catalog unit composition, but not unrelated data", () => {
    const unit = {
      id: 7,
      priceUnit: "custom",
      piecesPerUnit: 12,
      customUnitLabel: "Box",
    } as Product;
    const key = (cartProduct: Product | undefined, catalogProduct: Product | undefined) =>
      quoteKey(1, { 7: 2 }, () => cartProduct, catalogProduct ? [catalogProduct] : []);
    const baseline = key(unit, unit);
    for (const changed of [
      { ...unit, priceUnit: "each" as const },
      { ...unit, piecesPerUnit: 24 },
      { ...unit, customUnitLabel: "Tray" },
    ]) {
      expect(key(changed, unit)).not.toBe(baseline);
      expect(key(unit, changed)).not.toBe(baseline);
    }
    expect(key(undefined, unit)).not.toBe(baseline);
    expect(key(unit, undefined)).not.toBe(baseline);
    expect(key({ ...unit, price: 200 }, unit)).toBe(baseline);
  });
  it("accepts only complete exact responses for the current quantities", () => {
    expect(quoteMatchesCart(quote, { 7: 2 })).toBe(true);
    expect(quoteMatchesCart(quote, { 7: 3 })).toBe(false);
    expect(
      quoteMatchesCart({ ...quote, items: [{ ...quote.items[0], price_rule_id: null }] }, { 7: 2 }),
    ).toBe(false);
    expect(
      quoteMatchesCart({ ...quote, pricing_revision: Number.MAX_SAFE_INTEGER + 1 }, { 7: 2 }),
    ).toBe(false);
    expect(
      quoteMatchesCart({ ...quote, items: [...quote.items, quote.items[0]] }, { 7: 2, 8: 1 }),
    ).toBe(false);
    expect(quoteMatchesCart({ ...quote, total: "170" }, { 7: 2 })).toBe(false);
    expect(
      quoteMatchesCart(
        { ...quote, items: [{ ...quote.items[0], effective_price: "NaN" }] },
        { 7: 2 },
      ),
    ).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import type { PriceQuote } from "@/api/pricing";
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
    expect(quoteKey(1, { 7: 2 })).not.toBe(quoteKey(1, { 7: 3 }));
    expect(quoteKey(1, { 7: 2 })).not.toBe(quoteKey(2, { 7: 2 }));
    expect(quoteKey(1, { 7: 2, 4: 1 })).toBe(quoteKey(1, { 4: 1, 7: 2 }));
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

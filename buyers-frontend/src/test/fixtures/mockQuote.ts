import type { Product } from "@alphatrade/shared";
import type { PriceQuote, PriceQuoteItem } from "@/api/pricing";

/** Derive a test-only server quote from the details fetched by the cart test. */
export async function quoteFromDetails(
  items: PriceQuoteItem[],
  details: (id: number) => Promise<Product>,
): Promise<PriceQuote> {
  const lines = await Promise.all(
    items.map(async ({ product_id, quantity }) => {
      const product = await details(Number(product_id));
      const amount = product.price.toFixed(2);
      const pieces =
        product.piecesPerUnit ??
        (
          { each: 1, "10pc": 10, "12pc": 12, "24pc": 24, "40pc": 40, "60pc": 60 } as Record<
            string,
            number
          >
        )[product.priceUnit] ??
        1;
      return {
        product_id,
        quantity,
        regular_price: amount,
        effective_price: amount,
        comparison_price: null,
        line_total: (product.price * quantity).toFixed(2),
        price_source: "base" as const,
        price_rule_id: null,
        price_rule_version: null,
        price_unit: product.priceUnit,
        pieces_per_unit: pieces,
        custom_unit_label: product.customUnitLabel ?? null,
        inventory_unit_version: 1,
        quantity_pricing_available: false,
      };
    }),
  );
  return {
    items: lines,
    total: lines.reduce((sum, line) => sum + Number(line.line_total), 0).toFixed(2),
    currency: "LKR",
    pricing_revision: 1,
    as_of_utc: "2026-10-30T00:00:00Z",
    next_offer_boundary_at: null,
  };
}

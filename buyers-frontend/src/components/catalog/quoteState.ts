import type { PriceQuote } from "@/api/pricing";
import type { Product } from "@alphatrade/shared";

function unitBasis(product: Product | undefined) {
  return product
    ? [product.priceUnit, product.piecesPerUnit ?? null, product.customUnitLabel ?? null]
    : null;
}

/** Identity, quantities and observed unit composition determine response usability. */
export function quoteKey(
  buyerId: number | undefined,
  cart: Record<number, number>,
  getProduct: (id: number) => Product | undefined,
  catalog: Product[],
): string {
  const catalogById = new Map(catalog.map((product) => [product.id, product]));
  return JSON.stringify([
    buyerId ?? null,
    Object.entries(cart)
      .map(([id, quantity]) => {
        const productId = Number(id);
        return [
          productId,
          quantity,
          unitBasis(getProduct(productId)),
          unitBasis(catalogById.get(productId)),
        ] as const;
      })
      .sort(([a], [b]) => a - b),
  ]);
}

/** Fail closed if a response is incomplete, duplicated, stale or has invalid money. */
export function quoteMatchesCart(quote: PriceQuote, cart: Record<number, number>): boolean {
  const entries = Object.entries(cart);
  if (
    quote.items.length !== entries.length ||
    quote.currency !== "LKR" ||
    !Number.isSafeInteger(quote.pricing_revision) ||
    quote.pricing_revision < 1 ||
    !/^(?:0|[1-9]\d{0,11})\.\d{2}$/.test(quote.total)
  )
    return false;
  const seen = new Set<string>();
  return quote.items.every((item) => {
    const quantity = cart[Number(item.product_id)];
    const isRule = item.price_source === "buyer_rule" || item.price_source === "category_rule";
    if (
      !["base", "offer", "buyer_rule", "category_rule"].includes(item.price_source) ||
      (isRule &&
        (typeof item.price_rule_id !== "string" ||
          !/^[1-9]\d{0,18}$/.test(item.price_rule_id) ||
          item.price_rule_version === null)) ||
      (!isRule && (item.price_rule_id !== null || item.price_rule_version !== null)) ||
      seen.has(item.product_id) ||
      !/^[1-9]\d*$/.test(item.product_id) ||
      !Number.isSafeInteger(Number(item.product_id)) ||
      quantity !== item.quantity ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      !Number.isSafeInteger(item.pieces_per_unit) ||
      item.pieces_per_unit < 1 ||
      !Number.isSafeInteger(item.inventory_unit_version) ||
      item.inventory_unit_version < 1 ||
      (item.price_rule_version !== null &&
        (!Number.isSafeInteger(item.price_rule_version) || item.price_rule_version < 1)) ||
      !/^(?:0|[1-9]\d{0,11})\.\d{2}$/.test(item.effective_price) ||
      !/^(?:0|[1-9]\d{0,11})\.\d{2}$/.test(item.line_total)
    )
      return false;
    seen.add(item.product_id);
    return true;
  });
}

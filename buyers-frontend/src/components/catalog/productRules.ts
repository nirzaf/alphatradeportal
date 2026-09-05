import type { Product } from "@alphatrade/shared";

export const DEFAULT_LOW_STOCK_THRESHOLD = 10;

export type ProductStockState = "in_stock" | "low_stock" | "out_of_stock";

export function getMinimumQuantity(product: Product): number {
  return Math.max(Math.trunc(product.min || 1), 1);
}

export function getOrderIncrement(product: Product): number {
  return Math.max(Math.trunc(product.increment ?? 1), 1);
}

export function getEffectiveMaximum(product: Product): number {
  const limits = [product.maxQuantity, product.stock].filter(
    (value): value is number => value != null && Number.isFinite(value),
  );
  return limits.length ? Math.min(...limits) : Number.POSITIVE_INFINITY;
}

export function getMaximumValidQuantity(product: Product): number {
  const minimum = getMinimumQuantity(product);
  const maximum = getEffectiveMaximum(product);
  if (maximum < minimum) return 0;
  const increment = getOrderIncrement(product);
  return minimum + Math.floor((maximum - minimum) / increment) * increment;
}

export function canPurchaseProduct(product: Product): boolean {
  return (
    product.inStock !== false &&
    !(product.stock != null && product.stock <= 0) &&
    getMaximumValidQuantity(product) >= getMinimumQuantity(product)
  );
}

export function normalizePurchaseQuantity(product: Product, requested: number): number {
  if (!Number.isFinite(requested) || requested <= 0) return 0;
  const minimum = getMinimumQuantity(product);
  const maximum = getMaximumValidQuantity(product);
  if (maximum < minimum) return 0;
  const clamped = Math.min(Math.max(Math.trunc(requested), minimum), maximum);
  return (
    minimum +
    Math.floor((clamped - minimum) / getOrderIncrement(product)) * getOrderIncrement(product)
  );
}

/**
 * Normalize a value entered directly into a quantity field.
 *
 * Unlike cart writes, manual input rounds an off-step value up so the next
 * valid order quantity is not silently lost. Existing valid values are kept
 * unchanged; the cart normalizer remains floor-based for compatibility.
 */
export function normalizeManualPurchaseQuantity(product: Product, requested: number): number {
  const minimum = getMinimumQuantity(product);
  const maximum = getMaximumValidQuantity(product);
  if (maximum < minimum) return 0;
  if (!Number.isFinite(requested) || requested <= 0) return minimum;
  const clamped = Math.min(Math.max(Math.trunc(requested), minimum), maximum);
  const increment = getOrderIncrement(product);
  const remainder = (clamped - minimum) % increment;
  return remainder === 0 ? clamped : Math.min(clamped + increment - remainder, maximum);
}

export function getNextPurchaseQuantity(product: Product, current: number): number {
  return normalizePurchaseQuantity(
    product,
    current > 0 ? current + getOrderIncrement(product) : getMinimumQuantity(product),
  );
}

export function getPreviousPurchaseQuantity(product: Product, current: number): number {
  const minimum = getMinimumQuantity(product);
  if (current <= minimum) return 0;
  return normalizePurchaseQuantity(product, current - getOrderIncrement(product));
}

export function getStockState(product: Product): ProductStockState {
  if (!canPurchaseProduct(product)) return "out_of_stock";
  const threshold = product.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
  if (product.stock != null && product.stock <= threshold) return "low_stock";
  return "in_stock";
}

export function showsExactStock(product: Product): boolean {
  return product.showStockToBuyers === true || product.show_stock_to_buyers === true;
}

export function hasProductDiscount(product: Product): boolean {
  return product.oldPrice != null && product.oldPrice > product.price;
}

export function getProductSavings(product: Product): number {
  return hasProductDiscount(product) ? product.oldPrice! - product.price : 0;
}

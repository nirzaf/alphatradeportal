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
  const limits = [
    product.maxQuantity,
    ...(product.inventoryEnabled === false ? [] : [product.stock]),
  ].filter((value): value is number => value != null && Number.isFinite(value));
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
  const inventoryEnabled = product.inventoryEnabled !== false;
  return (
    (!inventoryEnabled || product.inStock !== false) &&
    (!inventoryEnabled || !(product.stock != null && product.stock <= 0)) &&
    getMaximumValidQuantity(product) >= getMinimumQuantity(product)
  );
}

export function normalizePurchaseQuantity(product: Product, requested: number): number {
  if (!Number.isFinite(requested) || requested <= 0) return 0;
  const minimum = getMinimumQuantity(product);
  const maximum = getMaximumValidQuantity(product);
  if (maximum < minimum) return 0;
  return Math.min(
    maximum,
    minimum +
      Math.ceil((Math.max(requested, minimum) - minimum) / getOrderIncrement(product)) *
        getOrderIncrement(product),
  );
}

/**
 * Normalize a value entered directly into a quantity field.
 *
 * Empty manual input starts at the MOQ; all positive cart writes use the same
 * upward rounding and highest-valid-limit rule.
 */
export function normalizeManualPurchaseQuantity(product: Product, requested: number): number {
  const minimum = getMinimumQuantity(product);
  return normalizePurchaseQuantity(
    product,
    !Number.isFinite(requested) || requested <= 0 ? minimum : requested,
  );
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
  if (product.inventoryEnabled === false) return "in_stock";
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

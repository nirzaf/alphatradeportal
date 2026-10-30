import { request } from "./client";
import type { components } from "./generated";
import { readPiecesPerUnit, readPriceUnit } from "../types";
import type {
  CatalogFacetBucket,
  CatalogFacets,
  LocalizedCategoryValues,
  LocalizedProductValues,
  Product,
} from "../types";

type GeneratedCatalogPage = components["schemas"]["CatalogPageResponse"];
type GeneratedCatalogProduct = components["schemas"]["CatalogProduct"];
export type CatalogListResponse = Omit<
  GeneratedCatalogPage,
  "products" | "items" | "nextCursor" | "facets" | "totalCount"
> & {
  /** Local receipt time keeps first-page boundary timers stable across pagination. */
  receivedAt?: number;
  products: Product[];
  items: Product[];
  nextCursor: string | null;
  totalCount: number | null;
  facets?: CatalogFacets | null;
};

export type CatalogQuery = {
  cursor?: string;
  limit?: number;
  search?: string;
  category?: string;
  on_offer?: boolean;
  in_stock?: boolean;
  sort?: string;
  include_facets?: boolean;
};

function mapLocalizedProductValues(
  value: GeneratedCatalogProduct["localized"],
): LocalizedProductValues | null {
  if (!value) return null;
  const localized: LocalizedProductValues = {};
  for (const language of ["en", "ta", "si"] as const) {
    const fields = value[language];
    if (!fields) continue;
    localized[language] = {
      ...(typeof fields.name === "string" ? { name: fields.name } : {}),
      ...(typeof fields.description === "string" ? { description: fields.description } : {}),
      ...(typeof fields.pack === "string" ? { pack: fields.pack } : {}),
    };
  }
  return localized;
}

function mapLocalizedCategoryValues(
  value: GeneratedCatalogProduct["categoryLocalized"],
): LocalizedCategoryValues | null {
  if (!value) return null;
  return {
    ...(typeof value.en === "string" ? { en: value.en } : {}),
    ...(typeof value.ta === "string" ? { ta: value.ta } : {}),
    ...(typeof value.si === "string" ? { si: value.si } : {}),
  };
}

function validTimestamp(value: string | null | undefined): string | null {
  return value && Number.isFinite(Date.parse(value)) ? value : null;
}

function mapCatalogProduct(product: GeneratedCatalogProduct): Product {
  const stock = product.stock ?? null;
  const priceUnit = readPriceUnit(product.priceUnit);
  return {
    asOfUtc: validTimestamp(product.asOfUtc),
    nextOfferBoundaryAt: validTimestamp(product.nextOfferBoundaryAt),
    offerEndsAt: validTimestamp(product.offerEndsAt),
    id: product.id,
    sku: product.sku,
    name: product.name,
    description: product.description ?? "",
    localized: mapLocalizedProductValues(product.localized),
    category: product.category,
    categoryLocalized: mapLocalizedCategoryValues(product.categoryLocalized),
    pack: product.pack,
    priceUnit,
    piecesPerUnit: readPiecesPerUnit(product.piecesPerUnit, priceUnit),
    customUnitLabel: product.customUnitLabel ?? null,
    price: Number(product.price),
    pricedForQuantity: product.pricedForQuantity ?? product.min ?? 1,
    quantityPricingAvailable: product.quantityPricingAvailable ?? false,
    oldPrice: product.oldPrice == null ? undefined : Number(product.oldPrice),
    stock,
    inStock: product.inStock ?? (stock === null || stock > 0),
    availability: product.availability === "out_of_stock" ? "out_of_stock" : "in_stock",
    showStockToBuyers: product.showStockToBuyers ?? false,
    inventoryEnabled: product.inventoryEnabled ?? true,
    increment: product.increment ?? 1,
    maxQuantity: product.maxQuantity ?? undefined,
    image: product.image ?? null,
    images: product.images ?? [],
    imageSources: product.imageSources ?? [],
    badge: product.badge ?? undefined,
    merchandisingBadge: product.merchandisingBadge ?? undefined,
    discountPercent: product.discountPercent ?? null,
    min: product.min ?? 1,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapPriceBucket(value: unknown): CatalogFacetBucket | null {
  if (!isRecord(value)) return null;
  const { min, max, count } = value;
  if (
    typeof min !== "number" ||
    !Number.isFinite(min) ||
    typeof max !== "number" ||
    !Number.isFinite(max) ||
    typeof count !== "number" ||
    !Number.isFinite(count)
  )
    return null;
  return { min, max, count };
}

function mapCatalogFacets(value: Record<string, unknown> | null | undefined): CatalogFacets | null {
  if (!value) return null;
  const { totalCount, inStockCount, offerCount, categoryCounts, priceBuckets } = value;
  if (
    typeof totalCount !== "number" ||
    !Number.isFinite(totalCount) ||
    typeof inStockCount !== "number" ||
    !Number.isFinite(inStockCount) ||
    typeof offerCount !== "number" ||
    !Number.isFinite(offerCount) ||
    !isRecord(categoryCounts) ||
    !Array.isArray(priceBuckets)
  )
    return null;
  const normalizedCategoryCounts: Record<string, number> = {};
  for (const [category, count] of Object.entries(categoryCounts)) {
    if (typeof count !== "number" || !Number.isFinite(count)) return null;
    normalizedCategoryCounts[category] = count;
  }
  const normalizedPriceBuckets: CatalogFacetBucket[] = [];
  for (const bucket of priceBuckets) {
    const normalized = mapPriceBucket(bucket);
    if (!normalized) return null;
    normalizedPriceBuckets.push(normalized);
  }
  return {
    totalCount,
    inStockCount,
    offerCount,
    categoryCounts: normalizedCategoryCounts,
    priceBuckets: normalizedPriceBuckets,
  };
}

function buildCatalogQuery(params: CatalogQuery): string {
  const query = new URLSearchParams();
  if (params.cursor) query.set("cursor", params.cursor);
  if (params.limit) query.set("limit", String(params.limit));
  if (params.search) query.set("search", params.search);
  if (params.category) query.set("category", params.category);
  if (params.on_offer !== undefined) query.set("on_offer", String(params.on_offer));
  if (params.in_stock !== undefined) query.set("in_stock", String(params.in_stock));
  if (params.sort) query.set("sort", params.sort);
  if (params.include_facets !== undefined)
    query.set("include_facets", String(params.include_facets));
  const search = query.toString();
  return search ? `?${search}` : "";
}

export function getCatalogPage(params: CatalogQuery = {}, signal?: AbortSignal) {
  return request<GeneratedCatalogPage>(`/catalog/v2${buildCatalogQuery(params)}`, { signal }).then(
    (response): CatalogListResponse => ({
      ...response,
      receivedAt: Date.now(),
      asOfUtc: validTimestamp(response.asOfUtc),
      nextOfferBoundaryAt: validTimestamp(response.nextOfferBoundaryAt),
      products: response.products.map(mapCatalogProduct),
      items: response.items.map(mapCatalogProduct),
      nextCursor: response.nextCursor ?? null,
      totalCount: response.totalCount ?? null,
      facets: mapCatalogFacets(response.facets),
    }),
  );
}

export function getCatalogProduct(productId: number, signal?: AbortSignal) {
  return request<GeneratedCatalogProduct>(`/catalog/${productId}`, { signal }).then(
    mapCatalogProduct,
  );
}

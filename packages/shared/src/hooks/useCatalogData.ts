import { useInfiniteQuery, useQueries, useQuery, type InfiniteData } from "@tanstack/react-query";
import { useMemo, useRef } from "react";
import type { CatalogListResponse, CatalogQuery } from "../api/catalog";
import { getCatalogPage, getCatalogProduct } from "../api";
import { queryKeys } from "../query/keys";
import type { Product } from "../types";

export type CatalogReadFilters = {
  category?: string;
  sort: string;
  inStockOnly: boolean;
  specialOffersOnly: boolean;
  search: string;
  favourites: boolean;
};

export type CatalogPageParam = string | null;

export type CatalogReadOptions = {
  pageSize?: number;
  enabled?: boolean;
};

function toCatalogRequest(
  filters: CatalogReadFilters,
  pageParam: CatalogPageParam,
  pageSize: number,
): CatalogQuery {
  return {
    cursor: pageParam ?? undefined,
    limit: pageSize,
    search: filters.search || undefined,
    category: filters.category || undefined,
    on_offer: filters.specialOffersOnly || undefined,
    in_stock: filters.inStockOnly || undefined,
    sort: filters.sort,
    // Facets are needed for the first page only. Cursor continuation pages
    // retain the first page's metadata and avoid repeating aggregate work.
    include_facets: pageParam === null,
  };
}

export function useCatalogData(filters: CatalogReadFilters, options: CatalogReadOptions = {}) {
  const pageSize = options.pageSize ?? 24;
  return useInfiniteQuery<
    CatalogListResponse,
    Error,
    InfiniteData<CatalogListResponse, CatalogPageParam>,
    ReturnType<typeof queryKeys.catalog>,
    CatalogPageParam
  >({
    queryKey: queryKeys.catalog(filters),
    initialPageParam: null,
    enabled: options.enabled ?? true,
    staleTime: 30_000,
    retry: 0,
    queryFn: ({ pageParam, signal }) =>
      getCatalogPage(toCatalogRequest(filters, pageParam, pageSize), signal),
    getNextPageParam: (lastPage) =>
      lastPage?.hasMore && lastPage.nextCursor ? lastPage.nextCursor : undefined,
  });
}

function normalizeProductIds(productIds: readonly number[]): number[] {
  const normalized: number[] = [];
  const seen = new Set<number>();
  for (const productId of productIds) {
    if (!Number.isFinite(productId) || !Number.isInteger(productId) || productId <= 0) continue;
    if (seen.has(productId)) continue;
    seen.add(productId);
    normalized.push(productId);
  }
  return normalized;
}

export type CatalogProductsByIdResult = {
  products: Product[];
  isPending: boolean;
  error: Error | null;
  refetch: () => Promise<unknown[]>;
};

export function useCatalogProductsByIds(
  productIds: readonly number[],
  enabled = true,
): CatalogProductsByIdResult {
  const normalizedIds = useMemo(() => normalizeProductIds(productIds), [productIds]);
  const queries = useQueries({
    queries: normalizedIds.map((productId) => ({
      queryKey: queryKeys.catalogProduct(productId),
      enabled,
      staleTime: 60_000,
      retry: 0,
      queryFn: ({ signal }) => getCatalogProduct(productId, signal),
    })),
  });

  const queriesById = new Map(normalizedIds.map((productId, index) => [productId, queries[index]]));
  const nextProducts = normalizedIds.flatMap((productId) => {
    const product = queriesById.get(productId)?.data;
    return product ? [product] : [];
  });
  const productsRef = useRef<Product[]>([]);
  if (
    productsRef.current.length !== nextProducts.length ||
    productsRef.current.some((product, index) => product !== nextProducts[index])
  ) {
    productsRef.current = nextProducts;
  }

  const firstError = queries.find((query) => query.error)?.error;

  return {
    products: productsRef.current,
    isPending: enabled && normalizedIds.length > 0 && queries.some((query) => query.isPending),
    error:
      firstError instanceof Error ? firstError : firstError ? new Error(String(firstError)) : null,
    refetch: () => Promise.all(queries.map((query) => query.refetch())),
  };
}

export function useCatalogProduct(productId: number | null) {
  return useQuery<Product, Error>({
    queryKey: queryKeys.catalogProduct(productId ?? 0),
    enabled: productId !== null,
    staleTime: 60_000,
    retry: 0,
    queryFn: ({ signal }) => getCatalogProduct(productId as number, signal),
  });
}

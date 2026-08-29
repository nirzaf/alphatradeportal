import { useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";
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
    staleTime: 30_000,
    retry: 0,
    queryFn: ({ pageParam, signal }) =>
      getCatalogPage(toCatalogRequest(filters, pageParam, pageSize), signal),
    getNextPageParam: (lastPage) =>
      lastPage?.hasMore && lastPage.nextCursor ? lastPage.nextCursor : undefined,
  });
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

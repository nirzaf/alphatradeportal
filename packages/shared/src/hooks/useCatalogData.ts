import {
  useInfiniteQuery,
  useQueries,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { RequestError } from "../api/client";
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

type BoundarySource = {
  receivedAt?: number;
  asOfUtc?: string | null;
  nextOfferBoundaryAt?: string | null;
};

function useOfferBoundaryRefresh(
  sources: Array<{ data?: BoundarySource; updatedAt: number }>,
  enabled: boolean,
) {
  const client = useQueryClient();
  const [revision, setRevision] = useState(0);
  const deadline = sources.reduce((earliest, source) => {
    const boundary = Date.parse(source.data?.nextOfferBoundaryAt ?? "");
    const serverNow = Date.parse(source.data?.asOfUtc ?? "");
    if (!Number.isFinite(boundary) || !Number.isFinite(serverNow)) return earliest;
    return Math.min(
      earliest,
      (source.data?.receivedAt ?? source.updatedAt) + Math.max(0, boundary - serverNow),
    );
  }, Infinity);
  const handled = useRef<number | null>(null);
  useEffect(() => {
    if (!enabled || !Number.isFinite(deadline) || handled.current === deadline) return;
    const wallStart = Date.now();
    const monotonicStart = performance.now();
    let timer: ReturnType<typeof setTimeout>;
    let disposed = false;
    function check() {
      if (disposed) return;
      clearTimeout(timer);
      const elapsed = Math.max(Date.now() - wallStart, performance.now() - monotonicStart);
      const remaining = deadline - wallStart - elapsed;
      if (remaining > 0) {
        timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
        return;
      }
      handled.current = deadline;
      disposed = true;
      // Truncate cursor chains before invalidation; price sort and facets may
      // have changed, so a continuation cannot be reused across a boundary.
      client.setQueriesData<InfiniteData<CatalogListResponse, CatalogPageParam>>(
        {
          predicate: (query) =>
            query.queryKey[0] === "catalog" && typeof query.queryKey[1] === "object",
        },
        (data) => (data ? { pages: data.pages.slice(0, 1), pageParams: [null] } : data),
      );
      void client.invalidateQueries({ queryKey: ["catalog"] });
      window.dispatchEvent(new Event("catalog-offer-boundary"));
      setRevision((value) => value + 1);
    }
    const resume = () => {
      if (document.visibilityState !== "hidden") check();
    };
    check();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
    };
  }, [client, deadline, enabled]);
  return revision;
}

export function useCatalogData(filters: CatalogReadFilters, options: CatalogReadOptions = {}) {
  const pageSize = options.pageSize ?? 24;
  const client = useQueryClient();
  const result = useInfiniteQuery<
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
  const accessDenied =
    result.error instanceof RequestError &&
    (result.error.status === 401 || result.error.status === 403);
  useOfferBoundaryRefresh(
    [{ data: accessDenied ? undefined : result.data?.pages[0], updatedAt: result.dataUpdatedAt }],
    options.enabled ?? true,
  );
  useEffect(() => {
    if (!(result.error instanceof RequestError)) return;
    const key = queryKeys.catalog(filters);
    if (accessDenied) {
      const cached = client.getQueryCache().find({ queryKey: key, exact: true });
      if (cached?.state.error === result.error)
        cached.setState({ data: undefined, dataUpdatedAt: 0 });
      return;
    }
    if (result.error.code !== "CATALOG_CURSOR_EXPIRED") return;
    client.setQueryData<InfiniteData<CatalogListResponse, CatalogPageParam>>(key, (data) =>
      data ? { pages: data.pages.slice(0, 1), pageParams: [null] } : data,
    );
    window.dispatchEvent(new Event("catalog-offer-boundary"));
    void client.invalidateQueries({ queryKey: key, exact: true });
  }, [accessDenied, client, filters, result.error]);
  return {
    ...result,
    accessDenied,
    data: accessDenied ? undefined : result.data,
    dataUpdatedAt: accessDenied ? 0 : result.dataUpdatedAt,
    hasNextPage: !accessDenied && result.hasNextPage,
  };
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

  useOfferBoundaryRefresh(
    queries.map((query) => ({ data: query.data, updatedAt: query.dataUpdatedAt })),
    enabled,
  );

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
  const result = useQuery<Product, Error>({
    queryKey: queryKeys.catalogProduct(productId ?? 0),
    enabled: productId !== null,
    staleTime: 60_000,
    retry: 0,
    queryFn: ({ signal }) => getCatalogProduct(productId as number, signal),
  });
  useOfferBoundaryRefresh(
    [{ data: result.data, updatedAt: result.dataUpdatedAt }],
    productId !== null,
  );
  return result;
}

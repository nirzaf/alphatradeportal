import { useEffectiveAccess } from "@alphatrade/shared";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  queryKeys,
  type AdminRetentionData,
  type AdminOrderListResponse,
  type MediaAssetItem,
  type MediaListResponse,
  type ProductImageAsset,
} from "@alphatrade/shared";
import { getAdminRetention } from "@alphatrade/shared/api";
import { getBuyers, type AdminBuyerFilters, type AdminBuyerListResponse } from "@/api/buyers";
import { listAdminOrders, type AdminOrderFilters } from "@/api/adminOrders";
import {
  getImageEnhancements,
  getProductDetail,
  listAdminProducts,
  listCategories,
  type AdminProductDetail,
  type AdminProductListResponse,
  type ProductCategory,
} from "@/api/catalog";
import { getMediaAsset, listMediaAssets, type ListMediaParams } from "@/api/media";
import { getBusinessContent, type BusinessContentValues } from "@/api/businessContent";

export function useAdminBuyerOrderingActivity(enabled: boolean) {
  const access = useEffectiveAccess();
  return useQuery<AdminRetentionData, Error>({
    queryKey: queryKeys.adminBuyerOrderingActivity(),
    enabled: enabled && access.canAll("reports.read", "buyers.read"),
    staleTime: 15_000,
    retry: 0,
    queryFn: ({ signal }) => getAdminRetention(signal),
  });
}

export function useAdminBuyers(filters: AdminBuyerFilters, enabled: boolean) {
  const access = useEffectiveAccess();
  const queryFilters = {
    page: filters.page ?? 1,
    search: filters.search ?? "",
    status: filters.status ?? "",
    ...(filters.buyerId ? { buyerId: filters.buyerId } : {}),
  };
  return useQuery<AdminBuyerListResponse, Error>({
    queryKey: queryKeys.adminBuyers(queryFilters),
    enabled: enabled && access.can("buyers.read"),
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => getBuyers(queryFilters, signal),
  });
}

export function useAdminOrders(filters: AdminOrderFilters, enabled: boolean) {
  const access = useEffectiveAccess();
  const queryFilters = {
    page: filters.page ?? 1,
    limit: filters.limit ?? 10,
    search: filters.search ?? "",
    status: filters.status ?? "",
    ...(filters.orderNumber ? { orderNumber: filters.orderNumber } : {}),
  };
  return useQuery<AdminOrderListResponse, Error>({
    queryKey: queryKeys.adminOrders(queryFilters),
    enabled: enabled && access.can("orders.read"),
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => listAdminOrders(queryFilters, signal),
  });
}

function useDebouncedValue<T>(value: T, delayMs: number) {
  const [debouncedValue, setDebouncedValue] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedValue(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, value]);
  return debouncedValue;
}

export type AdminCatalogFilters = {
  page?: number;
  search?: string;
  category?: string;
  inStock?: boolean;
  activity?: "active" | "archived" | "all";
};

export function useAdminCatalog(filters: AdminCatalogFilters, enabled: boolean) {
  const access = useEffectiveAccess();
  const search = useDebouncedValue(filters.search ?? "", 350);
  const queryFilters = {
    page: filters.page ?? 1,
    search,
    category: filters.category ?? "",
    inStock: filters.inStock ?? false,
    activity: filters.activity ?? "active",
  } as const;
  return useQuery<AdminProductListResponse, Error>({
    queryKey: queryKeys.adminCatalog(queryFilters),
    enabled: enabled && access.can("catalog.read"),
    staleTime: 10_000,
    retry: 0,
    queryFn: ({ signal }) => listAdminProducts(queryFilters, signal),
  });
}

export function useAdminCategories(enabled: boolean) {
  const access = useEffectiveAccess();
  return useQuery<ProductCategory[], Error>({
    queryKey: queryKeys.adminCategories(),
    enabled: enabled && access.can("catalog.read"),
    staleTime: 60_000,
    retry: 0,
    queryFn: ({ signal }) => listCategories(signal),
  });
}

export function useAdminBusinessContent(enabled = true, refetchOnWindowFocus = true) {
  const access = useEffectiveAccess();
  return useQuery<{ values: BusinessContentValues; defaults: BusinessContentValues }, Error>({
    queryKey: queryKeys.adminBusinessContent(),
    enabled: enabled && (access.can("business.settings.manage") || access.can("banners.write")),
    refetchOnWindowFocus,
    staleTime: 10_000,
    retry: 0,
    queryFn: ({ signal }) => getBusinessContent(signal),
  });
}

export function useAdminProduct(productId: number | null, enabled = true) {
  const access = useEffectiveAccess();
  return useQuery<AdminProductDetail, Error>({
    queryKey: queryKeys.adminProduct(productId ?? 0),
    enabled: enabled && access.can("catalog.read") && productId !== null,
    staleTime: 30_000,
    retry: 0,
    queryFn: ({ signal }) => getProductDetail(productId as number, signal),
  });
}

export function useAdminImageEnhancements(productId: number | null, enabled = true) {
  const access = useEffectiveAccess();
  return useQuery<{ items: ProductImageAsset[] }, Error>({
    queryKey: queryKeys.adminImageEnhancements(productId ?? 0),
    enabled: enabled && access.can("catalog.read") && productId !== null,
    staleTime: 2_000,
    retry: 0,
    refetchInterval: (query) =>
      query.state.data?.items.some(
        (item) => item.status === "queued" || item.status === "processing",
      )
        ? 4_000
        : false,
    queryFn: ({ signal }) =>
      getImageEnhancements(productId as number, signal).then(
        (response) => response ?? { items: [] },
      ),
  });
}

export type AdminMediaFilters = {
  page?: number;
  limit?: number;
  search?: string;
  mimeType?: string;
  sort?: ListMediaParams["sort"];
};

export function useAdminMedia(filters: AdminMediaFilters, enabled: boolean) {
  const access = useEffectiveAccess();
  const search = useDebouncedValue(filters.search ?? "", 300);
  const queryFilters = {
    page: filters.page ?? 1,
    limit: filters.limit ?? 28,
    search,
    mimeType: filters.mimeType ?? "",
    sort: filters.sort ?? "newest",
  } as const;
  return useQuery<MediaListResponse, Error>({
    queryKey: queryKeys.adminMedia(queryFilters),
    enabled: enabled && access.can("media.read"),
    staleTime: 10_000,
    retry: 0,
    queryFn: ({ signal }) => listMediaAssets(queryFilters, signal),
  });
}

export function useAdminMediaAsset(assetId: number | null, enabled = true) {
  const access = useEffectiveAccess();
  return useQuery<MediaAssetItem, Error>({
    queryKey: queryKeys.adminMediaAsset(assetId ?? 0),
    enabled: enabled && access.can("media.read") && assetId !== null,
    staleTime: 2_000,
    retry: 0,
    refetchInterval: (query) =>
      ["queued", "processing"].includes(query.state.data?.enhancementStatus ?? "") ? 2_500 : false,
    queryFn: ({ signal }) => getMediaAsset(assetId as number, signal),
  });
}

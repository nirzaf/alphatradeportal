import { useCallback, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PortalData } from "../types";
import { getAdminRetention, getBuyerDashboard, getPortalData } from "../api/portal";
import type { TranslationKey } from "../i18n";
import { queryKeys } from "../query/keys";

const EMPTY_PORTAL_DATA: PortalData = {
  products: [],
  categories: [],
  retention: [],
  userRetention: [],
  orders: [],
  stats: null,
};

function normalizePortalData(data: Partial<PortalData> | undefined): PortalData {
  return {
    products: [],
    spendingSummary: data?.spendingSummary,
    categories: Array.isArray(data?.categories) ? data.categories : [],
    categoryHierarchy: Array.isArray(data?.categoryHierarchy) ? data.categoryHierarchy : [],
    categoryLocalized: data?.categoryLocalized ?? {},
    retention: Array.isArray(data?.retention) ? data.retention : [],
    userRetention: Array.isArray(data?.userRetention) ? data.userRetention : [],
    orders: Array.isArray(data?.orders) ? data.orders : [],
    stats: data?.stats ?? null,
    unreadNotifications: Number(data?.unreadNotifications ?? 0),
  };
}

export function usePortalData(authenticated: boolean, staff = false, catalogStaff = false) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.portalData(catalogStaff ? "catalog-staff" : staff ? "staff" : "buyer"),
    enabled: authenticated,
    staleTime: 5_000,
    retry: 0,
    queryFn: async ({ signal }) => {
      if (catalogStaff) return getPortalData(signal);
      if (!staff) return getBuyerDashboard(signal);
      const [portal, reporting] = await Promise.all([
        getPortalData(signal),
        getAdminRetention(signal),
      ]);
      return {
        ...portal,
        retention: reporting.retention,
        userRetention: reporting.users,
      };
    },
  });
  const { refetch: refetchQuery } = query;

  const refetch = useCallback(async () => {
    if (!authenticated) return;
    await refetchQuery().catch(() => undefined);
  }, [authenticated, refetchQuery]);

  useEffect(() => {
    if (!authenticated) {
      queryClient.removeQueries({
        queryKey: queryKeys.portalData(catalogStaff ? "catalog-staff" : staff ? "staff" : "buyer"),
      });
    }
  }, [authenticated, queryClient, staff, catalogStaff]);

  const portalData = authenticated ? normalizePortalData(query.data) : EMPTY_PORTAL_DATA;
  const error: TranslationKey | "" = query.error ? "unableLoad" : "";

  return {
    portalData,
    isFetching: query.isFetching,
    error,
    refetch,
  };
}

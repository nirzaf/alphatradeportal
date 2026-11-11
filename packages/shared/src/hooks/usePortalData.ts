import { useCallback, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PortalData } from "../types";
import { getBuyerDashboard, getPortalData } from "../api/portal";
import { RequestError } from "../api/request-error";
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
    availability: data?.availability,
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
  const scope = catalogStaff ? "catalog-staff" : staff ? "staff" : "buyer";
  const query = useQuery({
    queryKey: queryKeys.portalData(scope),
    enabled: authenticated,
    staleTime: 5_000,
    retry: 0,
    queryFn: async ({ signal }) => {
      if (staff || catalogStaff) return getPortalData(signal);
      return getBuyerDashboard(signal);
    },
  });
  const { refetch: refetchQuery } = query;

  const refetch = useCallback(async () => {
    if (!authenticated) return;
    await refetchQuery().catch(() => undefined);
  }, [authenticated, refetchQuery]);

  useEffect(() => {
    if (!authenticated) queryClient.removeQueries({ queryKey: queryKeys.portalData(scope) });
  }, [authenticated, queryClient, scope]);

  const failure = authenticated ? query.error : null;
  const accessDenied =
    failure instanceof RequestError && (failure.status === 401 || failure.status === 403);
  useEffect(() => {
    if (!accessDenied) return;
    // A later transient failure must not bring back the previously denied data.
    const cached = queryClient.getQueryCache().find({
      queryKey: queryKeys.portalData(scope),
      exact: true,
    });
    if (cached?.state.error === failure) cached.setState({ data: undefined, dataUpdatedAt: 0 });
  }, [accessDenied, failure, queryClient, scope]);

  const canShowData = authenticated && !accessDenied;
  const portalData = canShowData ? normalizePortalData(query.data) : EMPTY_PORTAL_DATA;
  const error: TranslationKey | "" = failure ? "unableLoad" : "";
  const lastSuccessfulFetchAt = canShowData && query.dataUpdatedAt > 0 ? query.dataUpdatedAt : null;

  return {
    portalData,
    isFetching: query.isFetching,
    isInitialLoading: query.isPending,
    hasSuccessfulFetch: lastSuccessfulFetchAt !== null,
    lastSuccessfulFetchAt,
    readFailure: failure
      ? {
          state: accessDenied
            ? ("denied" as const)
            : lastSuccessfulFetchAt === null
              ? ("initial" as const)
              : ("stale" as const),
          status: failure instanceof RequestError ? failure.status : null,
          requestId: failure instanceof RequestError ? failure.requestId : null,
        }
      : null,
    error,
    refetch,
  };
}

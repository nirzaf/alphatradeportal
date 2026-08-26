import { useCallback, useEffect, useRef, useState } from "react";
import type { PortalData } from "../types";
import { getAdminRetention, getBuyerDashboard, getPortalData } from "../api/portal";
import type { TranslationKey } from "../i18n";

export function usePortalData(authenticated: boolean, staff = false) {
  const [portalData, setPortalData] = useState<PortalData>({
    products: [], categories: [],
    retention: [], userRetention: [], orders: [], stats: null,
  });
  const [isFetching, setIsFetching] = useState(false);
  const [error, setError] = useState<TranslationKey | "">("");
  const requestId = useRef(0);

  const fetchPortalData = useCallback(() => {
    if (!authenticated) return Promise.resolve();
    const currentRequest = ++requestId.current;
    setIsFetching(true);
    setError("");
    const request = staff
      ? Promise.all([getPortalData(), getAdminRetention()]).then(([portal, reporting]) => ({
          ...portal,
          retention: reporting.retention,
          userRetention: reporting.users,
        }))
      : getBuyerDashboard();
    return request.then(data => {
        if (currentRequest !== requestId.current) return;
        setPortalData({
          products: [],
          categories: Array.isArray(data.categories) ? data.categories : [],
          retention: Array.isArray(data.retention) ? data.retention : [],
          userRetention: Array.isArray(data.userRetention) ? data.userRetention : [],
          orders: Array.isArray(data.orders) ? data.orders : [],
          stats: data.stats ?? null,
          unreadNotifications: Number(data.unreadNotifications ?? 0),
        });
      })
      .catch(() => { if (currentRequest === requestId.current) setError("unableLoad"); })
      .finally(() => { if (currentRequest === requestId.current) setIsFetching(false); });
  }, [authenticated, staff]);

  useEffect(() => {
    fetchPortalData();
    return () => { requestId.current += 1; };
  }, [fetchPortalData]);

  return { portalData, isFetching, error, refetch: fetchPortalData };
}

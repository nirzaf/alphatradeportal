import { useCallback, useEffect, useState } from "react";
import type { PortalData, Product } from "../types";
import { getPortalData } from "../api/portal";
import type { TranslationKey } from "../i18n";

export function usePortalData(authenticated: boolean) {
  const [products, setProducts] = useState<Product[]>([]);
  const [portalData, setPortalData] = useState<PortalData>({
    products: [], categories: [],
    retention: [], userRetention: [], orders: [], stats: null,
  });
  const [isFetching, setIsFetching] = useState(false);
  const [error, setError] = useState<TranslationKey | "">("");

  const fetchPortalData = useCallback(() => {
    if (!authenticated) return;
    setIsFetching(true);
    setError("");
    getPortalData()
      .then(data => {
        const liveProducts = Array.isArray(data.products) ? data.products.map(p => ({
          ...p,
          id: Number(p.id),
          price: Number(p.price),
          oldPrice: p.oldPrice == null ? undefined : Number(p.oldPrice),
          stock: Number(p.stock),
          min: Number(p.min),
          images: Array.isArray(p.images) ? p.images : (p.image ? [p.image] : []),
        })) : [];
        setProducts(liveProducts);
        setPortalData({
          products: liveProducts,
          categories: Array.isArray(data.categories) ? data.categories : [],
          retention: Array.isArray(data.retention) ? data.retention : [],
          userRetention: Array.isArray(data.userRetention) ? data.userRetention : [],
          orders: Array.isArray(data.orders) ? data.orders : [],
          stats: data.stats ?? null,
        });
      })
      .catch(() => setError("unableLoad"))
      .finally(() => setIsFetching(false));
  }, [authenticated]);

  useEffect(() => {
    fetchPortalData();
  }, [fetchPortalData]);

  return { products, portalData, isFetching, error, refetch: fetchPortalData };
}

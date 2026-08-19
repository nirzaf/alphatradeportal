import { useCallback, useEffect, useRef, useState } from "react";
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
  const requestId = useRef(0);

  const fetchPortalData = useCallback(() => {
    if (!authenticated) return Promise.resolve();
    const currentRequest = ++requestId.current;
    setIsFetching(true);
    setError("");
    return getPortalData()
      .then(data => {
        const liveProducts = Array.isArray(data.products) ? data.products.map(p => ({
          ...p,
          id: Number(p.id),
          price: Number(p.price),
          oldPrice: p.oldPrice == null ? undefined : Number(p.oldPrice),
          stock: p.stock == null ? null : Number(p.stock),
          inStock: p.inStock ?? (p.stock == null ? true : Number(p.stock) > 0),
          availability: p.availability,
          showStockToBuyers: p.showStockToBuyers ?? p.show_stock_to_buyers ?? false,
          min: Number(p.min),
          images: Array.isArray(p.images) ? p.images : (p.image ? [p.image] : []),
        })) : [];
        if (currentRequest !== requestId.current) return;
        setProducts(liveProducts);
        setPortalData({
          products: liveProducts,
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
  }, [authenticated]);

  useEffect(() => {
    fetchPortalData();
    return () => { requestId.current += 1; };
  }, [fetchPortalData]);

  return { products, portalData, isFetching, error, refetch: fetchPortalData };
}

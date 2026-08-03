import { useCallback, useEffect, useState } from "react";
import type { PortalData, Product } from "@/types";
import { getPortalData } from "@/api/portal";

const defaultProducts: Product[] = [
  { id: 1, name: "Ceylon Premium Tea Bags", category: "Beverages", pack: "100 bags x 12 boxes", price: 12850, oldPrice: 14200, stock: 124, image: "https://images.unsplash.com/photo-1594631252845-29fc4cc8cde9?auto=format&fit=crop&w=700&q=85", badge: "Best seller", min: 2 },
  { id: 2, name: "Pure Coconut Oil", category: "Cooking Essentials", pack: "1L x 12 bottles", price: 18600, stock: 68, image: "https://images.unsplash.com/photo-1621939514649-280e2ee25f60?auto=format&fit=crop&w=700&q=85", badge: "New", min: 1 },
  { id: 3, name: "Roasted Cashew Nuts", category: "Snacks", pack: "250g x 24 packs", price: 22400, oldPrice: 24800, stock: 42, image: "https://images.unsplash.com/photo-1563292769-4e05b684851a?auto=format&fit=crop&w=700&q=85", badge: "10% off", min: 1 },
  { id: 4, name: "Basmati Rice - Extra Long", category: "Rice & Grains", pack: "5kg x 4 bags", price: 15900, stock: 210, image: "https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=700&q=85", min: 3 },
  { id: 5, name: "Italian Style Pasta", category: "Pantry", pack: "500g x 20 packs", price: 11800, stock: 86, image: "https://images.unsplash.com/photo-1551462147-ff29053bfc14?auto=format&fit=crop&w=700&q=85", badge: "Popular", min: 2 },
  { id: 6, name: "Dairy Milk Powder", category: "Dairy", pack: "1kg x 12 packs", price: 27600, stock: 31, image: "https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=700&q=85", min: 1 },
  { id: 7, name: "Natural Bee Honey", category: "Cooking Essentials", pack: "500ml x 12 jars", price: 19800, stock: 55, image: "https://images.unsplash.com/photo-1587049352846-4a222e784d38?auto=format&fit=crop&w=700&q=85", badge: "New", min: 1 },
  { id: 8, name: "Assorted Cream Biscuits", category: "Snacks", pack: "400g x 24 packs", price: 13600, stock: 102, image: "https://images.unsplash.com/photo-1558961363-fa8fdf82db35?auto=format&fit=crop&w=700&q=85", min: 2 },
];

export function usePortalData(authenticated: boolean) {
  const [products, setProducts] = useState<Product[]>(defaultProducts);
  const [portalData, setPortalData] = useState<PortalData>({
    retention: [], userRetention: [], orders: [], stats: null,
  });
  const [isFetching, setIsFetching] = useState(false);

  const fetchPortalData = useCallback(() => {
    if (!authenticated) return;
    setIsFetching(true);
    getPortalData()
      .then(data => {
        if (Array.isArray(data.products) && data.products.length) {
          setProducts(data.products.map(p => ({
            ...p,
            id: Number(p.id),
            price: Number(p.price),
            oldPrice: p.oldPrice ? Number(p.oldPrice) : undefined,
            stock: Number(p.stock),
            min: Number(p.min),
          })));
        }
        setPortalData({
          retention: Array.isArray(data.retention) ? data.retention : [],
          userRetention: Array.isArray(data.userRetention) ? data.userRetention : [],
          orders: Array.isArray(data.orders) ? data.orders : [],
          stats: data.stats ?? null,
        });
      })
      .catch(() => undefined)
      .finally(() => setIsFetching(false));
  }, [authenticated]);

  useEffect(() => {
    fetchPortalData();
  }, [fetchPortalData]);

  return { products, portalData, isFetching, refetch: fetchPortalData };
}

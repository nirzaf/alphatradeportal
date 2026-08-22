import { request } from "./client";

export type CatalogAnalyticsEventType =
  | "catalog_view"
  | "catalog_search"
  | "category_selected"
  | "filter_changed"
  | "product_view"
  | "favourite_toggled"
  | "add_to_cart"
  | "remove_from_cart"
  | "cart_opened"
  | "checkout_started"
  | "promo_impression"
  | "promo_clicked";

export type CatalogAnalyticsEvent = {
  eventId: string;
  sessionId: string;
  eventType: CatalogAnalyticsEventType;
  productId?: number;
  category?: string;
  quantity?: number;
  searchTerm?: string;
  resultCount?: number;
  deviceClass?: "mobile" | "tablet" | "desktop" | "unknown";
  metadata?: Record<string, string | number | boolean | null>;
};

export function sendCatalogAnalytics(events: CatalogAnalyticsEvent[]) {
  return request<{ accepted: number; duplicates: number }>("/analytics/events", {
    method: "POST",
    body: JSON.stringify({ events }),
    suppressUnauthorizedRedirect: true,
  });
}

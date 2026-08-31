import { request } from "./client";
import type { components } from "./generated";

export type CatalogAnalyticsEvent = components["schemas"]["CatalogAnalyticsEventIn"];
export type CatalogAnalyticsEventType = CatalogAnalyticsEvent["eventType"];
type CatalogAnalyticsAccepted = components["schemas"]["CatalogAnalyticsAccepted"];
type CatalogAnalyticsBatch = components["schemas"]["CatalogAnalyticsBatch"];

export function sendCatalogAnalytics(events: CatalogAnalyticsEvent[]) {
  const body: CatalogAnalyticsBatch = { events };
  return request<CatalogAnalyticsAccepted>("/analytics/events", {
    method: "POST",
    body: JSON.stringify(body),
    suppressUnauthorizedRedirect: true,
  });
}

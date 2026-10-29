import { readSalesQuery } from "./sales/salesState";

export type AdminSection =
  | "overview"
  | "orders"
  | "buyers"
  | "catalog"
  | "media"
  | "manual"
  | "business-content"
  | "staff"
  | "sales";

const ADMIN_SECTIONS: readonly AdminSection[] = [
  "overview",
  "orders",
  "buyers",
  "catalog",
  "media",
  "manual",
  "business-content",
  "staff",
  "sales",
];

function parsePositiveInteger(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parsePage(value: string | null): number {
  return parsePositiveInteger(value) ?? 1;
}

export type AdminQueryUpdate = string | number | boolean | undefined;

export function readAdminQuery(params = new URLSearchParams(window.location.search)) {
  const requestedSection = params.get("section");
  const requestedActivity = params.get("catalogActivity");
  return {
    ...readSalesQuery(params),
    section: ADMIN_SECTIONS.includes(requestedSection as AdminSection)
      ? (requestedSection as AdminSection)
      : "overview",
    buyerSearch: params.get("buyerSearch") ?? "",
    buyerStatus: params.get("buyerStatus") ?? "",
    buyerPage: parsePage(params.get("buyerPage")),
    buyerId: parsePositiveInteger(params.get("buyerId")),
    orderSearch: params.get("orderSearch") ?? "",
    orderStatus: params.get("orderStatus") ?? "",
    orderPage: parsePage(params.get("orderPage")),
    orderNumber: params.get("orderNumber") ?? "",
    catalogSearch: params.get("catalogSearch") ?? "",
    catalogCategory: params.get("catalogCategory") ?? "",
    catalogStock: params.get("catalogStock") === "in",
    catalogActivity: (requestedActivity === "archived" || requestedActivity === "all"
      ? requestedActivity
      : "active") as "active" | "archived" | "all",
    catalogPage: parsePage(params.get("catalogPage")),
    productId: parsePositiveInteger(params.get("productId")),
    mediaAssetId: parsePositiveInteger(params.get("mediaAssetId")),
    claimId: parsePositiveInteger(params.get("claimId")),
    reviewImageId: parsePositiveInteger(params.get("reviewImageId")),
    reviewIntent:
      params.get("reviewIntent") === "approve" || params.get("reviewIntent") === "reject"
        ? (params.get("reviewIntent") as "approve" | "reject")
        : null,
  };
}

export function updateAdminQuery(
  search: string | URLSearchParams,
  updates: Record<string, AdminQueryUpdate>,
): string {
  const params = new URLSearchParams(search);
  Object.entries(updates).forEach(([key, value]) => {
    const empty =
      value === undefined ||
      value === "" ||
      value === false ||
      (key === "section" && value === "overview") ||
      (["orderPage", "buyerPage", "catalogPage", "salesPage", "targetPage"].includes(key) &&
        value === 1) ||
      (key === "catalogActivity" && value === "active");
    if (empty) params.delete(key);
    else params.set(key, String(value));
  });
  return params.toString();
}

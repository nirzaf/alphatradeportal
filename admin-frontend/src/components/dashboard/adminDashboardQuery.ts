export type AdminSection =
  "overview" | "orders" | "buyers" | "catalog" | "media" | "manual" | "business-content";

const ADMIN_SECTIONS: readonly AdminSection[] = [
  "overview",
  "orders",
  "buyers",
  "catalog",
  "media",
  "manual",
  "business-content",
];

export type AdminQueryUpdate = string | number | boolean | undefined;

export function readAdminQuery(params = new URLSearchParams(window.location.search)) {
  const requestedSection = params.get("section");
  return {
    section: ADMIN_SECTIONS.includes(requestedSection as AdminSection)
      ? (requestedSection as AdminSection)
      : "overview",
    buyerSearch: params.get("buyerSearch") ?? "",
    buyerStatus: params.get("buyerStatus") ?? "",
    buyerPage: Number(params.get("buyerPage") ?? "1") || 1,
    orderSearch: params.get("orderSearch") ?? "",
    orderStatus: params.get("orderStatus") ?? "",
    orderPage: Number(params.get("orderPage") ?? "1") || 1,
    catalogSearch: params.get("catalogSearch") ?? "",
    catalogCategory: params.get("catalogCategory") ?? "",
    catalogStock: params.get("catalogStock") === "in",
    catalogActivity: (params.get("catalogActivity") as "active" | "archived" | "all") || "active",
    catalogPage: Number(params.get("catalogPage") ?? "1") || 1,
    productId: Number(params.get("productId") ?? "") || null,
    mediaAssetId: Number(params.get("mediaAssetId") ?? "") || null,
    reviewImageId: Number(params.get("reviewImageId") ?? "") || null,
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
      (["orderPage", "buyerPage", "catalogPage"].includes(key) && value === 1) ||
      (key === "catalogActivity" && value === "active");
    if (empty) params.delete(key);
    else params.set(key, String(value));
  });
  return params.toString();
}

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
  | "sales"
  | "tasks"
  | "inventory";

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
  "tasks",
  "inventory",
];

function parsePositiveInteger(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parsePage(value: string | null): number {
  return parsePositiveInteger(value) ?? 1;
}

function locationIdentity(value: string | null): string | undefined {
  if (!value || !/^[1-9][0-9]{0,18}$/.test(value)) return undefined;
  return BigInt(value) <= 9223372036854775807n ? value : undefined;
}

export type AdminQueryUpdate = string | number | boolean | undefined;

export function readAdminQuery(params = new URLSearchParams(window.location.search)) {
  const requestedSection = params.get("section");
  const requestedActivity = params.get("catalogActivity");
  return {
    ...readSalesQuery(params),
    taskId: locationIdentity(params.get("taskId")),
    taskReturn: params.get("taskReturn") === "true",
    taskOverdue: params.get("taskOverdue") === "true",
    inventoryTab: (["balances", "movements", "adjustments", "counts"].includes(
      params.get("inventoryTab") ?? "",
    )
      ? params.get("inventoryTab")
      : "locations") as "locations" | "balances" | "movements" | "adjustments" | "counts",
    inventoryCount: locationIdentity(params.get("inventoryCount")),
    inventoryCountNew: params.get("inventoryCountNew") === "true",
    inventoryCountStatus: (["all", "submitted", "applied", "cancelled"].includes(
      params.get("inventoryCountStatus") ?? "",
    )
      ? params.get("inventoryCountStatus")
      : "open") as "all" | "open" | "submitted" | "applied" | "cancelled",
    inventoryAdjustment: locationIdentity(params.get("inventoryAdjustment")),
    inventoryProposal: params.get("inventoryProposal") === "true",
    inventoryAdjustmentStatus: (["all", "applied", "rejected", "cancelled"].includes(
      params.get("inventoryAdjustmentStatus") ?? "",
    )
      ? params.get("inventoryAdjustmentStatus")
      : "submitted") as "all" | "submitted" | "applied" | "rejected" | "cancelled",
    inventoryCommand: locationIdentity(params.get("inventoryCommand")),
    inventoryProduct: locationIdentity(params.get("inventoryProduct")),
    inventoryLocation: locationIdentity(params.get("inventoryLocation")),
    inventoryDescendants: params.get("inventoryDescendants") === "true",
    inventoryInitialized:
      params.get("inventoryInitialized") === "true"
        ? true
        : params.get("inventoryInitialized") === "false"
          ? false
          : undefined,
    inventoryFrom: params.get("inventoryFrom") ?? "",
    inventoryTo: params.get("inventoryTo") ?? "",
    inventoryKind: params.get("inventoryKind") ?? "",
    inventoryPage: (() => {
      const value = locationIdentity(params.get("inventoryPage"));
      return value && Number(value) <= 2147483647 ? Number(value) : 1;
    })(),
    locationParent: locationIdentity(params.get("locationParent")),
    locationSearch: ((params.get("locationSearch") ?? "").length <= 120
      ? (params.get("locationSearch") ?? "").trim()
      : ""
    )
      .split("\0")
      .join(""),
    locationPage: (() => {
      const value = locationIdentity(params.get("locationPage"));
      return value && Number(value) <= 2147483647 ? Number(value) : 1;
    })(),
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
    catalogView:
      params.get("catalogView") === "commercialPricing"
        ? ("commercialPricing" as const)
        : ("products" as const),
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
      (value === false && key !== "inventoryInitialized") ||
      (key === "section" && value === "overview") ||
      ([
        "orderPage",
        "buyerPage",
        "catalogPage",
        "salesPage",
        "targetPage",
        "locationPage",
        "inventoryPage",
      ].includes(key) &&
        value === 1) ||
      (key === "catalogActivity" && value === "active") ||
      (key === "catalogView" && value === "products") ||
      (key === "inventoryTab" && value === "locations");
    if (empty) params.delete(key);
    else params.set(key, String(value));
  });
  return params.toString();
}

import { readSalesQuery } from "./sales/salesState";

export type AdminSection =
  | "overview"
  | "orders"
  | "buyers"
  | "catalog"
  | "media"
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
  "business-content",
  "staff",
  "sales",
  "tasks",
  "inventory",
];

export const WHATSAPP_VIEWS = [
  "overview",
  "connection",
  "inbox",
  "templates",
  "campaigns",
  "analytics",
] as const;
export type WhatsAppView = (typeof WHATSAPP_VIEWS)[number];

export const MARKETING_TABS = [
  "quick-publish",
  "history",
  "connections",
  "overview",
  "calendar",
  "performance",
  "whatsapp",
  "website-content",
] as const;
export type MarketingTab = (typeof MARKETING_TABS)[number];

function resolveMarketingTab(tab: string | null, revisionId: string | null): MarketingTab {
  // Links from the retired editor's history must remain read-only.
  if (tab === "promotions" && revisionId) return "history";
  if (!tab || tab === "promotions" || tab === "templates") return "quick-publish";
  return MARKETING_TABS.find((item) => item === tab) ?? "overview";
}

const PUBLICATION_STATUSES = ["publishing", "published", "failed", "unknown"] as const;
const MARKETING_LANGUAGES = ["en", "ta", "si"] as const;
const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function canonicalUuid(value: string | null): string | null {
  return value && CANONICAL_UUID.test(value) ? value : null;
}

function canonicalPageId(value: string | null): string | null {
  return value && /^[1-9][0-9]{0,19}$/.test(value) ? value : null;
}

function parseMarketingTimestamp(value: string | null): string | undefined {
  if (
    !value ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  ) {
    return undefined;
  }
  const javascriptValue = value.replace(/\.(\d{3})\d+(?=Z|[+-]\d{2}:\d{2})/, ".$1");
  const parsed = new Date(javascriptValue);
  return Number.isFinite(parsed.valueOf()) ? parsed.toISOString() : undefined;
}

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
  const requestedMarketingTab = params.get("marketingTab");
  const revisionId = canonicalUuid(params.get("marketingRevisionId"));
  const marketingTab = resolveMarketingTab(requestedMarketingTab, revisionId);
  const requestedWhatsAppView = params.get("whatsappView") as WhatsAppView;
  const whatsappActive =
    requestedSection === "business-content" && requestedMarketingTab === "whatsapp";
  const whatsappView =
    whatsappActive && WHATSAPP_VIEWS.includes(requestedWhatsAppView)
      ? requestedWhatsAppView
      : "overview";
  const marketingFrom = parseMarketingTimestamp(params.get("marketingHistoryFrom"));
  const marketingTo = parseMarketingTimestamp(params.get("marketingHistoryTo"));
  const validMarketingRange = !marketingFrom || !marketingTo || marketingFrom < marketingTo;
  return {
    ...readSalesQuery(params),
    taskId: locationIdentity(params.get("taskId")),
    taskReturn: params.get("taskReturn") === "true",
    taskOverdue: params.get("taskOverdue") === "true",
    marketingTab,
    campaignDrafts: marketingTab === "calendar" && params.get("marketingView") === "campaigns",
    whatsappView,
    whatsappCampaignPage:
      whatsappActive && whatsappView === "campaigns"
        ? Math.min(parsePage(params.get("whatsappCampaignPage")), 201)
        : 1,
    whatsappCampaignId:
      whatsappActive && whatsappView === "campaigns"
        ? canonicalUuid(params.get("whatsappCampaignId"))
        : null,
    whatsappAssignment:
      whatsappActive &&
      whatsappView === "inbox" &&
      (params.get("whatsappAssignment") === "mine" ||
        params.get("whatsappAssignment") === "unassigned")
        ? (params.get("whatsappAssignment") as "mine" | "unassigned")
        : undefined,
    whatsappConversationId:
      whatsappActive && (whatsappView === "overview" || whatsappView === "inbox")
        ? canonicalUuid(params.get("whatsappConversationId"))
        : null,
    marketingProductId: parsePositiveInteger(params.get("marketingProductId")),
    marketingRevisionId: revisionId,
    marketingLanguage: MARKETING_LANGUAGES.includes(
      params.get("marketingLanguage") as (typeof MARKETING_LANGUAGES)[number],
    )
      ? (params.get("marketingLanguage") as (typeof MARKETING_LANGUAGES)[number])
      : "en",
    marketingHistoryStatus: PUBLICATION_STATUSES.includes(
      params.get("marketingHistoryStatus") as (typeof PUBLICATION_STATUSES)[number],
    )
      ? (params.get("marketingHistoryStatus") as (typeof PUBLICATION_STATUSES)[number])
      : undefined,
    marketingHistoryPageId: canonicalPageId(params.get("marketingHistoryPageId")),
    marketingHistoryProductId: parsePositiveInteger(params.get("marketingHistoryProductId")),
    marketingHistoryRevisionId: canonicalUuid(params.get("marketingHistoryRevisionId")),
    marketingHistoryLanguage: MARKETING_LANGUAGES.includes(
      params.get("marketingHistoryLanguage") as (typeof MARKETING_LANGUAGES)[number],
    )
      ? (params.get("marketingHistoryLanguage") as (typeof MARKETING_LANGUAGES)[number])
      : undefined,
    marketingHistoryFrom: validMarketingRange ? marketingFrom : undefined,
    marketingHistoryTo: validMarketingRange ? marketingTo : undefined,
    marketingHistorySearch: (() => {
      const search = (params.get("marketingHistorySearch") ?? "").trim();
      return search.length <= 80 ? search.split("\0").join("") : "";
    })(),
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
      (key === "inventoryTab" && value === "locations") ||
      (key === "whatsappCampaignPage" && value === 1) ||
      (key === "whatsappView" && value === "overview") ||
      (key === "marketingLanguage" && value === "en");
    if (empty) params.delete(key);
    else params.set(key, String(value));
  });
  if (Object.hasOwn(updates, "section") && updates.section !== "business-content") {
    for (const key of [
      "marketingTab",
      "marketingProductId",
      "marketingRevisionId",
      "marketingLanguage",
      "marketingHistoryStatus",
      "marketingHistoryPageId",
      "marketingHistoryProductId",
      "marketingHistoryRevisionId",
      "marketingHistoryLanguage",
      "marketingHistoryFrom",
      "marketingHistoryTo",
      "marketingHistorySearch",
    ]) {
      params.delete(key);
    }
  }
  if (params.get("marketingTab") !== "calendar" || params.get("marketingView") !== "campaigns")
    params.delete("marketingView");
  if (params.get("section") !== "business-content" || params.get("marketingTab") !== "whatsapp") {
    params.delete("whatsappView");
    params.delete("whatsappConversationId");
  }
  const view = params.get("whatsappView");
  if (view && !WHATSAPP_VIEWS.includes(view as WhatsAppView)) params.delete("whatsappView");
  if (params.has("whatsappView") && view !== "inbox" && view !== "overview") {
    params.delete("whatsappConversationId");
  }
  if (params.get("whatsappView") !== "inbox") params.delete("whatsappAssignment");
  if (params.get("whatsappView") !== "campaigns") {
    params.delete("whatsappCampaignPage");
    params.delete("whatsappCampaignId");
  }
  return params.toString();
}

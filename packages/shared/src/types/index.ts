import type { Language, TranslationKey } from "../i18n";

export const PRICE_UNITS = [
  "each",
  "10pc",
  "12pc",
  "24pc",
  "40pc",
  "60pc",
  "pcs",
  "card",
  "case",
  "box",
  "bottle",
  "pack",
  "bundle",
  "custom",
] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];
export type PriceUnitLabelKey =
  | "priceUnitEach"
  | "priceUnit10Pc"
  | "priceUnit12Pc"
  | "priceUnit24Pc"
  | "priceUnit40Pc"
  | "priceUnit60Pc"
  | "priceUnitPieces"
  | "priceUnitCard"
  | "priceUnitCase"
  | "priceUnitBox"
  | "priceUnitBottle"
  | "priceUnitPack"
  | "priceUnitBundle"
  | "priceUnitCustom";

export function isPriceUnit(value: unknown): value is PriceUnit {
  return PRICE_UNITS.some((unit) => unit === value);
}

/** Only a missing field from an older backend may fall back during rollout. */
export function readPriceUnit(value: unknown): PriceUnit {
  if (value === undefined) return "each";
  if (isPriceUnit(value)) return value;
  throw new TypeError("The server returned an unsupported product price unit");
}

export function readPiecesPerUnit(value: unknown, unit: PriceUnit): number {
  if (value === undefined) {
    if (unit === "each") return 1;
    const legacyCount: Partial<Record<PriceUnit, number>> = {
      "10pc": 10,
      "12pc": 12,
      "24pc": 24,
      "40pc": 40,
      "60pc": 60,
    };
    const inferred = legacyCount[unit];
    if (inferred !== undefined) return inferred;
    throw new TypeError("The server omitted the configured selling-unit piece count");
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new TypeError("The server returned an invalid selling-unit piece count");
  }
  return value;
}

export function priceUnitLabelKey(unit: PriceUnit): PriceUnitLabelKey {
  switch (unit) {
    case "each":
      return "priceUnitEach";
    case "10pc":
      return "priceUnit10Pc";
    case "12pc":
      return "priceUnit12Pc";
    case "24pc":
      return "priceUnit24Pc";
    case "40pc":
      return "priceUnit40Pc";
    case "60pc":
      return "priceUnit60Pc";
    case "pcs":
      return "priceUnitPieces";
    case "card":
      return "priceUnitCard";
    case "case":
      return "priceUnitCase";
    case "box":
      return "priceUnitBox";
    case "bottle":
      return "priceUnitBottle";
    case "pack":
      return "priceUnitPack";
    case "bundle":
      return "priceUnitBundle";
    case "custom":
      return "priceUnitCustom";
  }
}

export function sellingUnitLabel(
  unit: PriceUnit | null | undefined,
  piecesPerUnit: number | null | undefined,
  customUnitLabel: string | null | undefined,
  t: (key: TranslationKey, values?: Record<string, string | number>) => string,
  formatCount: (count: number) => string = String,
): string | null {
  if (!unit) return null;
  if (unit === "each") return t("priceUnitEach");
  if (["10pc", "12pc", "24pc", "40pc", "60pc"].includes(unit)) {
    return t(priceUnitLabelKey(unit));
  }
  const label = unit === "custom" ? customUnitLabel?.trim() : t(priceUnitLabelKey(unit));
  const count = piecesPerUnit;
  if (unit === "pcs") {
    return count == null
      ? t("priceUnitPieces")
      : t(count === 1 ? "sellingUnitPieceCount" : "sellingUnitPiecesCount", {
          count: formatCount(count),
        });
  }
  if (!label) return t("priceUnitCustom");
  if (count == null) return label;
  const contents = t(count === 1 ? "sellingUnitPieceCount" : "sellingUnitPiecesCount", {
    count: formatCount(count),
  });
  return t("sellingUnitWithContents", { unit: label, contents });
}

export type LocalizedProductFields = {
  name?: string;
  description?: string;
  pack?: string;
};

export type LocalizedProductValues = Partial<Record<Language, LocalizedProductFields>>;

export type LocalizedCategoryValues = Partial<Record<Language, string>>;

export function resolveLocalizedProductField(
  value: LocalizedProductValues | null | undefined,
  language: Language,
  field: keyof LocalizedProductFields,
  fallback: string,
): string {
  return value?.[language]?.[field] || value?.en?.[field] || fallback;
}

export function resolveLocalizedCategory(
  value: LocalizedCategoryValues | null | undefined,
  language: Language,
  fallback: string,
): string {
  return value?.[language] || value?.en || fallback;
}

export type Product = {
  id: number;
  sku: string;
  name: string;
  description?: string;
  localized?: LocalizedProductValues | null;
  category: string;
  categoryLocalized?: LocalizedCategoryValues | null;
  pack: string;
  price: number;
  pricedForQuantity?: number;
  quantityPricingAvailable?: boolean;
  priceUnit: PriceUnit;
  piecesPerUnit?: number;
  customUnitLabel?: string | null;
  oldPrice?: number;
  asOfUtc?: string | null;
  nextOfferBoundaryAt?: string | null;
  offerEndsAt?: string | null;
  stock?: number | null;
  inStock?: boolean;
  availability?: "in_stock" | "out_of_stock";
  show_stock_to_buyers?: boolean;
  showStockToBuyers?: boolean;
  inventoryEnabled?: boolean;
  reservedStock?: number;
  lowStockThreshold?: number | null;
  increment?: number;
  maxQuantity?: number;
  image?: string | null;
  images: string[];
  imageSources?: Array<{
    url: string;
    width: number;
    height?: number;
    type: "image/webp" | "image/avif";
  }>;
  badge?: string;
  merchandisingBadge?: "best_seller" | "new";
  discountPercent?: number | null;
  min: number;
  active?: boolean;
  imageAssets?: ProductImageAsset[];
};

export type CatalogFacetBucket = {
  min: number;
  max: number;
  count: number;
};

export type CatalogFacets = {
  totalCount: number;
  inStockCount: number;
  offerCount: number;
  categoryCounts: Record<string, number>;
  priceBuckets: CatalogFacetBucket[];
};

export type CatalogListResponse = {
  receivedAt?: number;
  asOfUtc?: string | null;
  nextOfferBoundaryAt?: string | null;
  products: Product[];
  items: Product[];
  nextCursor: string | null;
  limit: number;
  totalCount: number | null;
  hasMore: boolean;
  facets?: CatalogFacets | null;
};

export type ProductImageAsset = {
  imageId: number;
  position: number;
  originalUrl: string;
  optimizedUrl?: string | null;
  candidateUrl?: string | null;
  status:
    | "not_started"
    | "queued"
    | "processing"
    | "pending_approval"
    | "approved"
    | "rejected"
    | "failed"
    | "paused";
  model?: string | null;
  attempts: number;
  lastError?: string | null;
  processedAt?: string | null;
  reviewedAt?: string | null;
  reviewedBy?: number | null;
  jobStatus?: string | null;
  generation?: number;
  jobId?: number | null;
  leasedUntil?: string | null;
  nextAttemptAt?: string | null;
  stale?: boolean;
};

export type MediaAssetItem = {
  id: number;
  filename: string;
  objectKey: string;
  publicUrl: string;
  mimeType: string;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  title?: string | null;
  altText?: string | null;
  status: string;
  enhancedUrl?: string | null;
  candidateUrl?: string | null;
  approvedUrl?: string | null;
  generation?: number;
  jobId?: number | null;
  enhancementStatus: "not_started" | "queued" | "processing" | "ready" | "approved" | "failed";
  enhancementError?: string | null;
  createdAt: string;
  updatedAt: string;
  usageCount: number;
};

export type MediaListResponse = {
  items: MediaAssetItem[];
  page: number;
  limit: number;
  totalCount: number;
  nextPage: number | null;
};

export type User = {
  id: number;
  email: string | null;
  name: string;
  business_name: string;
  contact_name: string;
  phone: string | null;
  phone_verified: boolean;
  email_verified: boolean;
  province?: string | null;
  district?: string | null;
  city?: string | null;
  street_address?: string | null;
  business_type?: string | null;
  role: "buyer" | "admin" | "super_admin" | "catalog_staff";
  status: string;
  password_change_required?: boolean;
  status_reason?: string | null;
  status_changed_at?: string | null;
  language_preference: Language;
};

export type PortalStats = {
  activeBuyers: number;
  pendingBuyers: number;
  totalOrders: number;
  grossOrderValue: number;
  totalProducts: number;
  inStockProducts: number;
  submittedOrders: number | null;
  inventoryEnabled: boolean | null;
};

export type RetentionRow = {
  periodDays: number;
  rate: number;
  snapshotDate: string;
};

export type OrderRow = {
  id: string;
  date: string;
  amount: number;
  status: string;
  items: number;
  buyer?: string;
  invoice_available: boolean;
  invoice_generated_at: string | null;
};

export type UserRetentionRow = {
  id: number;
  business: string;
  contact: string;
  status: string;
  lastActive: string | null;
  orders: number;
  retention7: number;
  retention30: number;
  retention90: number;
  orders7?: number | null;
  orders30?: number | null;
  orders90?: number | null;
  lastOrderAt?: string | null;
  lastActiveAt?: string | null;
};

export type BuyerOrderingActivitySummary = {
  asOfUtc: string;
  buyersOrdered7: number;
  buyersOrdered30: number;
  buyersOrdered90: number;
};

export type AdminRetentionData = {
  retention: RetentionRow[];
  users: UserRetentionRow[];
  activitySummary: BuyerOrderingActivitySummary | null;
  page: number;
  limit: number;
  totalCount: number;
};

export type PortalData = {
  availability?: Record<string, string>;
  spendingSummary?: {
    periodStart: string;
    periodEnd: string;
    months: { month: string; total: number }[];
    total: number;
  };
  products: Product[];
  categories: string[];
  categoryHierarchy?: CategoryHierarchyNode[];
  categoryLocalized?: Record<string, LocalizedCategoryValues>;
  retention: RetentionRow[];
  userRetention: UserRetentionRow[];
  orders: OrderRow[];
  stats: PortalStats | null;
  unreadNotifications?: number;
};

export * from "./businessContent";

export type BuyerRow = {
  id: number;
  business: string;
  contact: string;
  district: string | null;
  type: string | null;
  status: string;
  spend: number;
  orders: number;
  lastActive: string | null;
};

export type LoginResponse = {
  access_token: string;
  token_type: string;
  user: User;
};

export type NotificationItem = {
  id: number;
  type: string;
  title: string;
  body: string | null;
  bodyTruncated?: boolean;
  title_key?: string | null;
  body_key?: string | null;
  variables?: Record<string, string | number | null> | null;
  entity_type: string | null;
  entity_id: string | null;
  read: boolean;
  readAt?: string | null;
  target?: Record<string, string | number | null> | null;
  created_at: string;
};

export type NotificationListResponse = {
  notifications: NotificationItem[];
  unreadCount: number;
  totalCount: number | null;
  nextPage: number | null;
  nextCursor?: string | null;
  asOfUtc?: string;
  partialData?: boolean;
};

export type AdminOrderRow = {
  id: number;
  order_number: string;
  buyer_id: number;
  business: string | null;
  status: string;
  total: string;
  items: number;
  created_at: string;
};

export type AdminOrderListResponse = {
  items: AdminOrderRow[];
  page: number;
  limit: number;
  totalCount: number;
  nextPage: number | null;
};

export type OrderDetailItem = {
  id: number;
  product_id: number;
  sku: string | null;
  name: string | null;
  pack: string | null;
  quantity: number;
  unit_price: number;
  price_unit: PriceUnit | null;
  pieces_per_unit?: number | null;
  custom_unit_label?: string | null;
  original_price: number | null;
  line_total: number | null;
  fulfilled: number;
  fulfillment_explicit: boolean;
};

export type OrderStatusHistoryEntry = {
  from_status: string | null;
  to_status: string;
  actor_role: string | null;
  reason: string | null;
  created_at: string;
};

export type OrderDetail = {
  order_number: string;
  status: string;
  total: number | string;
  currency: string;
  created_at: string;
  business: string | null;
  contact: string | null;
  phone: string | null;
  delivery_address: string | null;
  billing_address: string | null;
  po_reference: string | null;
  payment_terms: string | null;
  requested_delivery_date: string | null;
  carrier: string | null;
  tracking_reference: string | null;
  cancel_reason: string | null;
  rejection_reason: string | null;
  notes: string | null;
  invoice_url?: string | null;
  invoice_generated_at?: string | null;
  items: OrderDetailItem[];
  history: OrderStatusHistoryEntry[];
};

export type OrderItemAlteration = {
  item_id: number;
  quantity: number;
};

export type OrderAlterationRequest = {
  items: OrderItemAlteration[];
  reason_code: string;
  custom_reason?: string;
  reason?: string;
};

export type CategoryHierarchyNode = {
  id: number;
  name: string;
  localized?: LocalizedCategoryValues | null;
  parentId?: number | null;
  depth?: number;
  path?: string[];
  ancestorIds?: number[];
  effectiveActive?: boolean;
  active?: boolean;
};

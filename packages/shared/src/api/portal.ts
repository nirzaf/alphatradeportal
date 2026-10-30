import { request } from "./client";
import type { components } from "./generated";
import { readPiecesPerUnit, readPriceUnit } from "../types";
import type {
  AdminRetentionData,
  LocalizedCategoryValues,
  LocalizedProductValues,
  OrderRow,
  PortalData,
  PortalStats,
  Product,
  RetentionRow,
  UserRetentionRow,
} from "../types";

type PortalWire = components["schemas"]["PortalResponse"];
type BuyerDashboardWire = components["schemas"]["BuyerDashboardResponse"];
type ProductRowWire = components["schemas"]["ProductRow"];
type RetentionRowWire = components["schemas"]["RetentionRow"];
type OrderRowWire = components["schemas"]["OrderRow"];
type PortalStatsWire = components["schemas"]["PortalStats"];
type UserRetentionRowWire = components["schemas"]["UserRetentionRow"];
type AdminRetentionWire = components["schemas"]["AdminRetentionResponse"];
type BuyerDashboardView = Omit<PortalData, "products">;

function mapLocalizedProductValues(
  value: ProductRowWire["localized"],
): LocalizedProductValues | null {
  if (!value) return null;
  const localized: LocalizedProductValues = {};
  for (const language of ["en", "ta", "si"] as const) {
    const fields = value[language];
    if (!fields) continue;
    localized[language] = {
      ...(typeof fields.name === "string" ? { name: fields.name } : {}),
      ...(typeof fields.description === "string" ? { description: fields.description } : {}),
      ...(typeof fields.pack === "string" ? { pack: fields.pack } : {}),
    };
  }
  return localized;
}

function mapLocalizedCategoryValues(
  value: ProductRowWire["categoryLocalized"],
): LocalizedCategoryValues | null {
  if (!value) return null;
  return {
    ...(typeof value.en === "string" ? { en: value.en } : {}),
    ...(typeof value.ta === "string" ? { ta: value.ta } : {}),
    ...(typeof value.si === "string" ? { si: value.si } : {}),
  };
}

function mapProduct(product: ProductRowWire): Product {
  const stock = product.stock ?? null;
  const priceUnit = readPriceUnit(product.priceUnit);
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    description: product.description ?? "",
    localized: mapLocalizedProductValues(product.localized),
    category: product.category,
    categoryLocalized: mapLocalizedCategoryValues(product.categoryLocalized),
    pack: product.pack,
    priceUnit,
    piecesPerUnit: readPiecesPerUnit(product.piecesPerUnit, priceUnit),
    customUnitLabel: product.customUnitLabel ?? null,
    price: Number(product.price),
    pricedForQuantity: product.pricedForQuantity ?? product.min ?? 1,
    quantityPricingAvailable: product.quantityPricingAvailable ?? false,
    oldPrice: product.oldPrice == null ? undefined : Number(product.oldPrice),
    stock,
    inStock: product.inStock ?? (stock === null || stock > 0),
    availability: product.availability === "out_of_stock" ? "out_of_stock" : "in_stock",
    showStockToBuyers: product.showStockToBuyers ?? false,
    inventoryEnabled: product.inventoryEnabled ?? true,
    image: product.image ?? null,
    images: product.images ?? [],
    badge: product.badge ?? undefined,
    min: product.min,
  };
}

function mapRetention(row: RetentionRowWire): RetentionRow {
  return { ...row, rate: Number(row.rate) };
}

function mapOrder(order: OrderRowWire): OrderRow {
  return {
    ...order,
    amount: Number(order.amount),
    buyer: order.buyer ?? undefined,
    invoice_available: order.invoice_available ?? false,
    invoice_generated_at: order.invoice_generated_at ?? null,
  };
}

function mapUserRetention(row: UserRetentionRowWire): UserRetentionRow {
  return {
    ...row,
    lastActive: row.lastActive ?? null,
    orders7: row.orders7 ?? null,
    orders30: row.orders30 ?? null,
    orders90: row.orders90 ?? null,
    lastOrderAt: row.lastOrderAt ?? null,
    lastActiveAt: row.lastActiveAt ?? null,
  };
}

function mapStats(stats: PortalStatsWire | null | undefined): PortalStats | null {
  return stats
    ? {
        ...stats,
        grossOrderValue: Number(stats.grossOrderValue),
        submittedOrders: typeof stats.submittedOrders === "number" ? stats.submittedOrders : null,
        inventoryEnabled:
          typeof stats.inventoryEnabled === "boolean" ? stats.inventoryEnabled : null,
      }
    : null;
}

function mapCategoryLocalized(
  value: PortalWire["categoryLocalized"] | BuyerDashboardWire["categoryLocalized"],
): Record<string, LocalizedCategoryValues> | undefined {
  if (!value) return undefined;
  return Object.fromEntries(
    Object.entries(value).map(([category, localized]) => [
      category,
      {
        ...(typeof localized.en === "string" ? { en: localized.en } : {}),
        ...(typeof localized.ta === "string" ? { ta: localized.ta } : {}),
        ...(typeof localized.si === "string" ? { si: localized.si } : {}),
      },
    ]),
  );
}

function mapBuyerDashboard(response: BuyerDashboardWire): BuyerDashboardView {
  return {
    spendingSummary: response.spendingSummary
      ? {
          ...response.spendingSummary,
          total: Number(response.spendingSummary.total),
          months: response.spendingSummary.months.map((month) => ({
            ...month,
            total: Number(month.total),
          })),
        }
      : undefined,
    categories: response.categories ?? [],
    categoryHierarchy: response.categoryHierarchy ?? [],
    categoryLocalized: mapCategoryLocalized(response.categoryLocalized),
    retention: (response.retention ?? []).map(mapRetention),
    userRetention: (response.userRetention ?? []).map(mapUserRetention),
    orders: (response.orders ?? []).map(mapOrder),
    stats: mapStats(response.stats),
    unreadNotifications: response.unreadNotifications ?? 0,
  };
}

function mapPortal(response: PortalWire): PortalData {
  return {
    availability: response.availability ?? {},
    products: (response.products ?? []).map(mapProduct),
    categories: response.categories ?? [],
    categoryHierarchy: response.categoryHierarchy ?? [],
    categoryLocalized: mapCategoryLocalized(response.categoryLocalized),
    retention: (response.retention ?? []).map(mapRetention),
    userRetention: (response.userRetention ?? []).map(mapUserRetention),
    orders: (response.orders ?? []).map(mapOrder),
    stats: mapStats(response.stats),
    unreadNotifications: response.unreadNotifications ?? 0,
  };
}

export function getPortalData(signal?: AbortSignal) {
  const response = signal
    ? request<PortalWire>("/portal", { signal })
    : request<PortalWire>("/portal");
  return response.then(mapPortal);
}

export function getBuyerDashboard(signal?: AbortSignal) {
  const response = signal
    ? request<BuyerDashboardWire>("/buyer/dashboard", { signal })
    : request<BuyerDashboardWire>("/buyer/dashboard");
  return response.then(mapBuyerDashboard);
}

export function getAdminRetention(signal?: AbortSignal): Promise<AdminRetentionData> {
  const response = signal
    ? request<AdminRetentionWire>("/admin/reporting/retention?limit=20", { signal })
    : request<AdminRetentionWire>("/admin/reporting/retention?limit=20");
  return response.then((data) => ({
    ...data,
    retention: (data.retention ?? []).map(mapRetention),
    users: (data.users ?? []).map(mapUserRetention),
    activitySummary: data.activitySummary ?? null,
  }));
}

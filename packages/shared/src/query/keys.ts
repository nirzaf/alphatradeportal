export const queryKeys = {
  businessContent: () => ["business-content"] as const,
  portalData: (scope: "buyer" | "staff" | "catalog-staff") => ["portal-data", scope] as const,
  catalog: (filters: {
    category?: string;
    sort: string;
    inStockOnly: boolean;
    specialOffersOnly: boolean;
    search: string;
    favourites: boolean;
  }) => ["catalog", filters] as const,
  catalogProduct: (productId: number) => ["catalog", "product", productId] as const,
  notifications: (
    userId: number,
    limit: number,
    options: { unreadOnly?: boolean; cursor?: string | null } = {},
  ) => ["notifications", userId, { limit, ...options }] as const,
  notificationReceiptRetries: (userId: number) => ["notification-receipt-retries", userId] as const,
  buyerOrderDetail: (orderNumber: string) => ["buyer", "order", orderNumber] as const,
  buyerOrders: (filters?: { page: number; search: string }) =>
    filters ? (["buyer", "orders", filters] as const) : (["buyer", "orders"] as const),
  buyerReorder: (orderNumber: string) => ["buyer", "reorder", orderNumber] as const,
  buyerClaims: () => ["buyer", "claims"] as const,
  adminBuyers: (filters: {
    page: number;
    search: string;
    status: string;
    buyerId?: number | null;
  }) => ["admin", "buyers", filters] as const,
  adminOrders: (filters: {
    page: number;
    search: string;
    status: string;
    limit: number;
    orderNumber?: string;
  }) => ["admin", "orders", filters] as const,
  adminCatalog: (filters: {
    page: number;
    search: string;
    category: string;
    inStock: boolean;
    activity: "active" | "archived" | "all";
  }) => ["admin", "catalog", filters] as const,
  adminCategories: () => ["admin", "categories"] as const,
  adminBusinessContent: () => ["admin", "business-content"] as const,
  adminBuyerOrderingActivity: () => ["admin", "buyer-ordering-activity"] as const,
  adminProduct: (productId: number) => ["admin", "product", productId] as const,
  adminImageEnhancements: (productId: number) =>
    ["admin", "image-enhancements", productId] as const,
  adminMedia: (params: {
    page: number;
    limit: number;
    search: string;
    mimeType: string;
    sort: "newest" | "oldest" | "name" | "size";
  }) => ["admin", "media-list", params] as const,
  adminMediaAsset: (assetId: number) => ["admin", "media", "asset", assetId] as const,
  superAdminUsers: (filters: { page: number; search: string; role: string; status: string }) =>
    ["super-admin", "users", filters] as const,
  superAdminOrders: (filters: { page: number; search: string; decision: string }) =>
    ["super-admin", "orders", filters] as const,
  superAdminAudit: (filters: {
    page: number;
    source: string;
    event_type: string;
    actor: string;
    target: string;
    date_from: string;
    date_to: string;
  }) => ["super-admin", "audit", filters] as const,
  superAdminSettings: () => ["super-admin", "settings"] as const,
  superAdminHealth: () => ["super-admin", "health"] as const,
  superAdminCockpit: (filters: { date_from?: string; date_to?: string; month?: string }) =>
    ["super-admin", "cockpit", filters] as const,
  superAdminImageUsage: (filters: { date_from: string; date_to: string }) =>
    ["super-admin", "image-usage", filters] as const,
  superAdminImageAudit: (filters: {
    page: number;
    limit: number;
    search: string;
    model: string;
    status: string;
  }) => ["super-admin", "image-audit", filters] as const,
  superAdminCommunicationUsage: (filters: {
    date_from?: string;
    date_to?: string;
    month?: string;
  }) => ["super-admin", "communication-usage", filters] as const,
  superAdminMailTransactions: (filters: {
    page: number;
    limit: number;
    event_type: string;
    search: string;
    date_from: string;
    date_to: string;
  }) => ["super-admin", "mail-transactions", filters] as const,
  superAdminDatabaseEntities: () => ["super-admin", "database", "entities"] as const,
  superAdminDatabaseRecords: (entity: string, filters: Record<string, string | number>) =>
    ["super-admin", "database", entity, filters] as const,
  superAdminLogSources: () => ["super-admin", "logs", "sources"] as const,
  superAdminLogs: (filters: Record<string, string | number | undefined>) =>
    ["super-admin", "logs", filters] as const,
  superAdminLogTrace: (correlationId: string) =>
    ["super-admin", "logs", "trace", correlationId] as const,
  superAdminRecoverySummary: () => ["super-admin", "recovery", "summary"] as const,
  superAdminRecoveryPoints: () => ["super-admin", "recovery", "points"] as const,
  superAdminRecoveryJobs: () => ["super-admin", "recovery", "jobs"] as const,
  superAdminFeedback: (filters: Record<string, string | number | undefined>) =>
    ["super-admin", "feedback", filters] as const,
  superAdminFeedbackDetail: (feedbackId: number) =>
    ["super-admin", "feedback", "detail", feedbackId] as const,
};

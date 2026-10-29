/** Explicit baseline persona fixture for existing component tests; denial/race tests use the real hook. */
export const baselineAdminPermissions = [
  "inventory.read",
  "catalog.read",
  "catalog.write",
  "catalog.prices.write",
  "inventory.adjust",
  "categories.write",
  "media.read",
  "media.write",
  "banners.write",
  "buyers.read",
  "buyers.manage",
  "orders.read",
  "orders.manage",
  "reports.read",
  "business.settings.manage",
  "staff.read",
  "staff.manage",
  "feedback.submit",
];
export const baselineCatalogPermissions = baselineAdminPermissions.filter(
  (key) => !/^(buyers|orders|reports|business|staff)\./.test(key),
);
export function accessFixture(keys = baselineAdminPermissions) {
  return {
    principalKey: "test-session",
    state: "ready" as const,
    can: (key: string) => keys.includes(key),
    canAll: (...values: string[]) => values.every((key) => keys.includes(key)),
    data: { effective_permissions: keys },
    refetch: async () => undefined,
  };
}

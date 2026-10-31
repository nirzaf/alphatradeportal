import type { Query, QueryClient, InfiniteData } from "@tanstack/react-query";
import type { CatalogListResponse } from "./catalog";

export const STOCK_SAFETY_REFRESH_MS = 60_000;
export const STOCK_RESUME_REFRESH_MIN_INTERVAL_MS = 5_000;

export type StockReadSurface = "buyer" | "admin" | "super_admin";

function isCatalogListQuery(query: Query): boolean {
  return (
    query.queryKey[0] === "catalog" &&
    query.queryKey[1] !== null &&
    typeof query.queryKey[1] === "object"
  );
}

function truncateCatalogCursorChains(queryClient: QueryClient): void {
  queryClient.setQueriesData<InfiniteData<CatalogListResponse, string | null>>(
    { predicate: isCatalogListQuery },
    (data) => (data ? { pages: data.pages.slice(0, 1), pageParams: [null] } : data),
  );
}

function isAdminInventoryRead(query: Query): boolean {
  const key = query.queryKey;
  return (
    key[0] === "admin" &&
    key[1] === "inventory" &&
    (key[3] === "balances" || key[3] === "movements")
  );
}

/** Invalidate active stock readers only; never touch command/draft cache keys. */
export async function invalidateStockReads(
  queryClient: QueryClient,
  surface: StockReadSurface,
  role: string,
): Promise<void> {
  if (surface === "buyer") {
    truncateCatalogCursorChains(queryClient);
    await queryClient.invalidateQueries({ queryKey: ["catalog"], type: "active" });
    return;
  }
  if (surface !== "admin") return;

  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["admin", "catalog"], type: "active" }),
    queryClient.invalidateQueries({ queryKey: ["admin", "product"], type: "active" }),
    ...(role === "catalog_staff"
      ? []
      : [queryClient.invalidateQueries({ predicate: isAdminInventoryRead, type: "active" })]),
  ]);
}

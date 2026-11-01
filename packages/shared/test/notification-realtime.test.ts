import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { invalidateChangedDomains } from "../src/api/notification-realtime";
import { invalidateStockReads } from "../src/api/stock-invalidation";
import type { NotificationItem, NotificationListResponse } from "../src/types";

function item(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: 1,
    type: "order_status",
    title: "Order updated",
    body: null,
    title_key: null,
    body_key: null,
    variables: null,
    entity_type: "order",
    entity_id: "A-1",
    read: false,
    readAt: null,
    target: null,
    created_at: "2026-10-21T00:00:00Z",
    ...overrides,
  };
}

function feed(notifications: NotificationItem[]): NotificationListResponse {
  return {
    notifications,
    unreadCount: 1,
    totalCount: notifications.length,
    nextPage: null,
    nextCursor: null,
  };
}

describe("notification domain reconciliation", () => {
  it("refreshes only the matching Buyer data when a new order notice appears", async () => {
    const client = new QueryClient();
    client.setQueryData(["buyer", "orders"], []);
    client.setQueryData(["buyer", "order", "A-1"], { status: "submitted" });
    client.setQueryData(["admin", "orders"], []);

    invalidateChangedDomains(client, feed([]), feed([item()]), "buyer", "buyer", false);

    expect(client.getQueryState(["buyer", "orders"])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["buyer", "order", "A-1"])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["buyer", "order", "AT-2"])?.isInvalidated).toBeUndefined();
    expect(client.getQueryState(["admin", "orders"])?.isInvalidated).toBe(false);
  });

  it("does not refresh domain data for a receipt-only change", () => {
    const client = new QueryClient();
    client.setQueryData(["buyer", "orders"], []);
    const unread = item();
    invalidateChangedDomains(
      client,
      feed([unread]),
      feed([{ ...unread, read: true, readAt: "2026-10-21T00:01:00Z" }]),
      "buyer",
      "buyer",
      false,
    );
    expect(client.getQueryState(["buyer", "orders"])?.isInvalidated).toBe(false);
  });

  it("does not invalidate Admin buyer or order data for Catalog Staff", () => {
    const client = new QueryClient();
    client.setQueryData(["admin", "buyers"], []);
    client.setQueryData(["admin", "orders"], []);
    invalidateChangedDomains(
      client,
      feed([]),
      feed([item({ entity_type: "buyer", entity_id: "42", type: "buyer_application" })]),
      "admin",
      "catalog_staff",
      false,
    );
    expect(client.getQueryState(["admin", "buyers"])?.isInvalidated).toBe(false);
    expect(client.getQueryState(["admin", "orders"])?.isInvalidated).toBe(false);
  });
});

describe("stock query reconciliation", () => {
  it("resets Buyer cursor chains and refetches active catalog queries", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const filters = {
      category: "Glasswares",
      sort: "featured_rank",
      inStockOnly: true,
      specialOffersOnly: false,
      search: "cup",
      favourites: false,
    };
    const catalogKey = ["catalog", filters] as const;
    const fetchCatalog = vi
      .fn()
      .mockResolvedValue({ pages: [{ products: [3] }], pageParams: [null] });
    const fetchProduct = vi.fn().mockResolvedValue({ id: 3, stock: 2 });
    client.setQueryData(catalogKey, {
      pages: [{ products: [1] }, { products: [2] }],
      pageParams: [null, "cursor-2"],
    });
    client.setQueryData(["catalog", "product", 3], { id: 3, stock: 1 });
    client.setQueryData(["admin", "orders"], []);
    const observer = new QueryObserver(client, {
      queryKey: catalogKey,
      queryFn: fetchCatalog,
      staleTime: Infinity,
    });
    const unsubscribe = observer.subscribe(() => undefined);
    const stopProduct = new QueryObserver(client, {
      queryKey: ["catalog", "product", 3],
      queryFn: fetchProduct,
      staleTime: Infinity,
    }).subscribe(() => undefined);
    fetchCatalog.mockClear();
    fetchProduct.mockClear();

    await invalidateStockReads(client, "buyer", "buyer");

    expect(client.getQueryData(catalogKey)).toEqual({
      pages: [{ products: [3] }],
      pageParams: [null],
    });
    expect(fetchCatalog).toHaveBeenCalledOnce();
    expect(fetchProduct).toHaveBeenCalledOnce();
    expect(client.getQueryState(["admin", "orders"])?.isInvalidated).toBe(false);
    stopProduct();
    unsubscribe();
  });

  it("refreshes Admin balance/history readers without invalidating mutation drafts", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const balancesKey = ["admin", "inventory", "admin:7", "balances", { page: 1 }] as const;
    const movementsKey = ["admin", "inventory", "admin:7", "movements", { page: 1 }] as const;
    const balanceFetch = vi.fn().mockResolvedValue([]);
    const movementFetch = vi.fn().mockResolvedValue([]);
    const pendingFetch = vi.fn().mockResolvedValue({ operation: "draft" });
    const pendingCountFetch = vi.fn().mockResolvedValue({ observation: "draft" });
    client.setQueryData(balancesKey, []);
    client.setQueryData(movementsKey, []);
    client.setQueryData(["admin", "inventory", "admin:7", "pending-command"], {
      operation: "draft",
    });
    client.setQueryData(["admin", "inventory", "admin:7", "pending-count"], {
      observation: "draft",
    });
    const stopBalances = new QueryObserver(client, {
      queryKey: balancesKey,
      queryFn: balanceFetch,
      staleTime: Infinity,
    }).subscribe(() => undefined);
    const stopMovements = new QueryObserver(client, {
      queryKey: movementsKey,
      queryFn: movementFetch,
      staleTime: Infinity,
    }).subscribe(() => undefined);
    const stopPending = new QueryObserver(client, {
      queryKey: ["admin", "inventory", "admin:7", "pending-command"],
      queryFn: pendingFetch,
      staleTime: Infinity,
    }).subscribe(() => undefined);
    const stopPendingCount = new QueryObserver(client, {
      queryKey: ["admin", "inventory", "admin:7", "pending-count"],
      queryFn: pendingCountFetch,
      staleTime: Infinity,
    }).subscribe(() => undefined);
    balanceFetch.mockClear();
    movementFetch.mockClear();
    pendingFetch.mockClear();
    pendingCountFetch.mockClear();

    await invalidateStockReads(client, "admin", "admin");

    expect(balanceFetch).toHaveBeenCalledOnce();
    expect(movementFetch).toHaveBeenCalledOnce();
    expect(pendingFetch).not.toHaveBeenCalled();
    expect(pendingCountFetch).not.toHaveBeenCalled();
    expect(
      client.getQueryState(["admin", "inventory", "admin:7", "pending-command"])?.isInvalidated,
    ).toBe(false);
    expect(
      client.getQueryState(["admin", "inventory", "admin:7", "pending-count"])?.isInvalidated,
    ).toBe(false);
    stopBalances();
    stopMovements();
    stopPending();
    stopPendingCount();
  });

  it("does not invalidate inventory readers for Catalog Staff", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = ["admin", "inventory", "catalog-staff:9", "balances", {}] as const;
    const fetchBalances = vi.fn().mockResolvedValue([]);
    client.setQueryData(key, []);
    const stop = new QueryObserver(client, {
      queryKey: key,
      queryFn: fetchBalances,
      staleTime: Infinity,
    }).subscribe(() => undefined);
    fetchBalances.mockClear();

    await invalidateStockReads(client, "admin", "catalog_staff");

    expect(fetchBalances).not.toHaveBeenCalled();
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    stop();
  });

  it("does not invalidate Admin inventory queries from the Super Admin surface", async () => {
    const client = new QueryClient();
    const inventoryKey = ["admin", "inventory", "admin:7", "balances", {}] as const;
    client.setQueryData(inventoryKey, []);

    await invalidateStockReads(client, "super_admin", "super_admin");

    expect(client.getQueryState(inventoryKey)?.isInvalidated).toBe(false);
  });
});

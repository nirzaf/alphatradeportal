import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { invalidateChangedDomains } from "../src/api/notification-realtime";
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

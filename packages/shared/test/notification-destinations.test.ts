import { describe, expect, it } from "vitest";
import {
  notificationDestinationHref,
  resolveNotificationAction,
} from "../src/api/notification-destinations";
import type { NotificationItem } from "../src/types";

function item(entity_type: string, entity_id: string): NotificationItem {
  return {
    id: 1,
    type: "update",
    title: "Update",
    body: null,
    entity_type,
    entity_id,
    read: false,
    created_at: "2026-10-21T00:00:00Z",
  };
}

describe("notification destinations", () => {
  it("[NAV-NOTIFY-001] resolves every supported legacy entity to an exact typed target", () => {
    const cases = [
      ["order", "AT-1", "buyer", "order"],
      ["buyer", "2", "admin", "buyer"],
      ["feedback", "3", "super_admin", "feedback"],
      ["product", "4", "admin", "product"],
      ["claim", "5", "buyer", "claim"],
      ["product_image", "6", "admin", "productImage"],
      ["media_asset", "7", "admin", "mediaAsset"],
      ["task", "8", "admin", "task"],
    ] as const;
    for (const [entityType, entityId, surface, expectedKind] of cases) {
      const result = resolveNotificationAction(item(entityType, entityId), {
        surface,
        role: surface === "buyer" ? "buyer" : surface === "super_admin" ? "super_admin" : "admin",
        userId: 1,
      });
      expect(result.kind === "action" ? result.destination.kind : result.kind).toBe(expectedKind);
    }
  });

  it("[NAV-NOTIFY-002] rejects malformed IDs without constructing a fallback target", () => {
    for (const notification of [
      item("order", "../other"),
      item("buyer", "0"),
      item("product", "1.5"),
    ]) {
      expect(() =>
        resolveNotificationAction(notification, { surface: "admin", role: "admin", userId: 1 }),
      ).not.toThrow();
      expect(
        resolveNotificationAction(notification, { surface: "admin", role: "admin", userId: 1 }),
      ).toEqual({ kind: "unavailable" });
    }
  });

  it("keeps legacy exact order identifiers and encodes them in a native destination", () => {
    const notification = item("order", "AT-0000000007");
    const action = resolveNotificationAction(notification, {
      surface: "buyer",
      role: "buyer",
      userId: 3,
    });
    expect(action).toEqual({
      kind: "action",
      destination: { kind: "order", orderNumber: "AT-0000000007" },
    });
    expect(
      notificationDestinationHref(
        action.kind === "action" ? action.destination : { kind: "orders" },
        "buyer",
      ),
    ).toBe("/?view=buyer&buyerSection=orders&buyerOrder=AT-0000000007");
  });

  it.each(["order", "buyer", "claim"])(
    "does not expose %s management actions to Catalog Staff",
    (entityType) => {
      const action = resolveNotificationAction(
        item(entityType, entityType === "order" ? "AT-1" : "7"),
        {
          surface: "admin",
          role: "catalog_staff",
          userId: 7,
        },
      );
      expect(action).toEqual({ kind: "unavailable" });
    },
  );

  it("keeps a Buyer account notification within the current Buyer portal", () => {
    const action = resolveNotificationAction(item("buyer", "7"), {
      surface: "buyer",
      role: "buyer",
      userId: 7,
    });
    expect(action.kind).toBe("action");
    if (action.kind === "action")
      expect(notificationDestinationHref(action.destination, "buyer")).toBe("/");
  });

  it("does not fall back from an unknown or contradictory typed target", () => {
    const unknownVersion = item("order", "AT-1");
    unknownVersion.target = { version: 2, kind: "order", orderNumber: "AT-1" };
    expect(
      resolveNotificationAction(unknownVersion, { surface: "admin", role: "admin", userId: 1 }),
    ).toEqual({ kind: "unavailable" });

    const mismatch = item("order", "AT-1");
    mismatch.target = { version: 1, kind: "order", orderNumber: "AT-2" };
    expect(
      resolveNotificationAction(mismatch, { surface: "admin", role: "admin", userId: 1 }),
    ).toEqual({ kind: "unavailable" });
  });

  it("keeps PostgreSQL task ids lossless and rejects malformed task targets", () => {
    const task = item("task", "9223372036854775807");
    task.target = { version: 1, kind: "task", id: "9223372036854775807" };
    const action = resolveNotificationAction(task, {
      surface: "admin",
      role: "catalog_staff",
      userId: 7,
    });
    expect(action).toEqual({
      kind: "action",
      destination: { kind: "task", taskId: "9223372036854775807" },
    });
    expect(
      notificationDestinationHref(
        action.kind === "action" ? action.destination : { kind: "orders" },
        "admin",
      ),
    ).toBe("/?section=tasks&taskId=9223372036854775807");

    for (const id of ["0", "01", "9223372036854775808", "1e2", "-1"]) {
      expect(
        resolveNotificationAction(item("task", id), {
          surface: "admin",
          role: "catalog_staff",
          userId: 7,
        }),
      ).toEqual({ kind: "unavailable" });
    }
    expect(
      resolveNotificationAction(item("task", "8"), {
        surface: "buyer",
        role: "buyer",
        userId: 7,
      }),
    ).toEqual({ kind: "unavailable" });
  });

  it("routes staff low-stock alerts only to the Admin inventory view", () => {
    const lowStock = item("inventory_product", "9223372036854775807");
    const action = resolveNotificationAction(lowStock, {
      surface: "admin",
      role: "catalog_staff",
      userId: 7,
    });
    expect(action).toEqual({
      kind: "action",
      destination: { kind: "inventoryProduct", productId: "9223372036854775807" },
    });
    expect(
      notificationDestinationHref(
        action.kind === "action" ? action.destination : { kind: "orders" },
        "admin",
      ),
    ).toBe("/?section=inventory&inventoryTab=balances&inventoryProduct=9223372036854775807");

    for (const context of [
      { surface: "buyer" as const, role: "buyer" },
      { surface: "super_admin" as const, role: "super_admin" },
    ]) {
      expect(resolveNotificationAction(lowStock, { ...context, userId: 7 })).toEqual({
        kind: "unavailable",
      });
    }
    expect(
      resolveNotificationAction(lowStock, {
        surface: "admin",
        role: "admin",
        userId: 7,
      }),
    ).toEqual({
      kind: "action",
      destination: { kind: "inventoryProduct", productId: "9223372036854775807" },
    });
    for (const id of ["0", "01", "9223372036854775808", "1e2"]) {
      expect(
        resolveNotificationAction(item("inventory_product", id), {
          surface: "admin",
          role: "catalog_staff",
          userId: 7,
        }),
      ).toEqual({ kind: "unavailable" });
    }
  });
});

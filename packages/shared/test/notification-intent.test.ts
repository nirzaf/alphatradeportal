import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearPendingNotificationIntent,
  persistActiveNotificationIntent,
  readPendingNotificationIntent,
  setActiveNotificationIntent,
} from "../src/auth/notification-intent";

describe("notification authentication continuation", () => {
  beforeEach(() => {
    vi.useRealTimers();
    sessionStorage.clear();
    clearPendingNotificationIntent();
  });

  it("persists only a bounded semantic target for an explicit same-user continuation", () => {
    setActiveNotificationIntent({ kind: "order", orderNumber: "AT-0007" }, "buyer", {
      id: 8,
      role: "buyer",
    });
    persistActiveNotificationIntent("/orders/AT-0007");
    const stored = sessionStorage.getItem("alpha.notification.pending-intent.v1");
    expect(stored).toContain('"kind":"order"');
    expect(stored).not.toContain("body");
    expect(readPendingNotificationIntent("buyer", { id: 8, role: "buyer" })).toEqual({
      kind: "continue",
      destination: { kind: "order", orderNumber: "AT-0007" },
    });
  });

  it("requires dismissal after the effective identity or role changes", () => {
    setActiveNotificationIntent({ kind: "claim", claimId: 4 }, "buyer", { id: 8, role: "buyer" });
    persistActiveNotificationIntent("/claims/4");
    expect(readPendingNotificationIntent("buyer", { id: 9, role: "buyer" })).toEqual({
      kind: "different_identity",
    });
    expect(readPendingNotificationIntent("buyer", { id: 8, role: "admin" })).toEqual({
      kind: "different_identity",
    });
  });

  it("drops malformed and expired records", () => {
    sessionStorage.setItem("alpha.notification.pending-intent.v1", JSON.stringify({ version: 99 }));
    expect(readPendingNotificationIntent("buyer", { id: 8, role: "buyer" })).toBeNull();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-21T00:00:00Z"));
    setActiveNotificationIntent({ kind: "orders" }, "buyer", { id: 8, role: "buyer" });
    persistActiveNotificationIntent("/orders");
    vi.advanceTimersByTime(10 * 60 * 1000 + 1);
    expect(readPendingNotificationIntent("buyer", { id: 8, role: "buyer" })).toBeNull();
  });
});

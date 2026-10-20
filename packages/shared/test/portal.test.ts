import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../src/api/client", () => ({ request }));

import { getAdminRetention, getBuyerDashboard, getPortalData } from "../src/api/portal";

describe("portal API", () => {
  beforeEach(() => request.mockReset());

  it("uses the lean buyer dashboard endpoint for SPA bootstrap", async () => {
    request.mockResolvedValue({ categories: [], orders: [], stats: null });

    await expect(getBuyerDashboard()).resolves.toMatchObject({ categories: [] });
    expect((await getBuyerDashboard()).spendingSummary).toBeUndefined();
    expect(request).toHaveBeenCalledWith("/buyer/dashboard");
  });

  it("retains the compatibility portal endpoint", async () => {
    request.mockResolvedValue({ products: [] });

    await getPortalData();
    expect(request).toHaveBeenCalledWith("/portal");
  });

  it("forwards abort signals without changing the no-argument API shape", async () => {
    const signal = new AbortController().signal;
    request.mockResolvedValue({ categories: [], orders: [], stats: null });

    await getBuyerDashboard(signal);
    expect(request).toHaveBeenCalledWith("/buyer/dashboard", { signal });
  });

  it("maps decimal dashboard and reporting fields into numeric view models", async () => {
    request.mockResolvedValueOnce({
      spendingSummary: {
        periodStart: "2026-04-01",
        periodEnd: "2026-10-01",
        months: [{ month: "2026-04-01", total: "9000.75" }],
        total: "9000.75",
      },
      categories: [],
      retention: [{ periodDays: 30, rate: "42.50", snapshotDate: "2026-08-31" }],
      userRetention: [],
      orders: [
        {
          id: "AT-7",
          date: "2026-08-31",
          amount: "1250.50",
          status: "approved",
          items: 2,
        },
      ],
      stats: {
        activeBuyers: 3,
        pendingBuyers: 1,
        totalOrders: 4,
        grossOrderValue: "9000.75",
        totalProducts: 12,
        inStockProducts: 10,
      },
    });

    await expect(getBuyerDashboard()).resolves.toMatchObject({
      spendingSummary: {
        periodStart: "2026-04-01",
        periodEnd: "2026-10-01",
        months: [{ month: "2026-04-01", total: 9000.75 }],
        total: 9000.75,
      },
      retention: [{ rate: 42.5 }],
      orders: [{ amount: 1250.5, invoice_available: false, invoice_generated_at: null }],
      stats: {
        grossOrderValue: 9000.75,
        submittedOrders: null,
        inventoryEnabled: null,
      },
      unreadNotifications: 0,
    });
  });

  it("maps observed buyer order activity and preserves unknown legacy additions", async () => {
    request.mockResolvedValueOnce({
      retention: [],
      users: [
        {
          id: 7,
          business: "Sample Shop",
          contact: "Buyer",
          status: "active",
          lastActive: null,
          lastActiveAt: null,
          lastOrderAt: "2026-10-19T12:00:00Z",
          orders: 1,
          retention7: 0,
          retention30: 0,
          retention90: 0,
        },
      ],
      activitySummary: {
        asOfUtc: "2026-10-20T12:00:00Z",
        buyersOrdered7: 1,
        buyersOrdered30: 1,
        buyersOrdered90: 1,
      },
      page: 1,
      limit: 20,
      totalCount: 1,
    });

    await expect(getAdminRetention()).resolves.toMatchObject({
      users: [{ orders7: null, orders30: null, orders90: null, lastActiveAt: null }],
      activitySummary: { buyersOrdered7: 1 },
    });
    expect(request).toHaveBeenCalledWith("/admin/reporting/retention?limit=20");
  });
});

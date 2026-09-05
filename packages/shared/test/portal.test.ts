import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../src/api/client", () => ({ request }));

import { getBuyerDashboard, getPortalData } from "../src/api/portal";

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
      stats: { grossOrderValue: 9000.75 },
      unreadNotifications: 0,
    });
  });
});

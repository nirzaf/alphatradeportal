import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const adminApi = vi.hoisted(() => ({
  getBuyers: vi.fn(),
  listAdminOrders: vi.fn(),
  getAdminRetention: vi.fn(),
}));

vi.mock("@/api/buyers", () => ({ getBuyers: adminApi.getBuyers }));
vi.mock("@/api/adminOrders", () => ({ listAdminOrders: adminApi.listAdminOrders }));
vi.mock("@alphatrade/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alphatrade/shared/api")>()),
  getAdminRetention: adminApi.getAdminRetention,
}));

import {
  useAdminBuyers,
  useAdminBuyerOrderingActivity,
  useAdminOrders,
} from "@/hooks/useAdminData";
import { createQueryWrapper } from "../../../packages/shared/test/queryTestUtils";

const buyerResponse = {
  buyers: [
    {
      id: 7,
      business: "Sample Shop",
      contact: "Buyer",
      district: "Colombo",
      type: "Retailer",
      status: "active",
      spend: 1250.5,
      orders: 4,
      lastActive: "",
    },
  ],
  page: 2,
  limit: 10,
  totalCount: 11,
  nextPage: 3,
};

const orderResponse = {
  items: [
    {
      id: 12,
      order_number: "AT-12",
      buyer_id: 7,
      business: "Sample Shop",
      status: "approved",
      total: "950.00",
      items: 2,
      created_at: "2026-08-29T08:00:00Z",
    },
  ],
  page: 2,
  limit: 10,
  totalCount: 11,
  nextPage: 3,
};

describe("useAdminData", () => {
  beforeEach(() => {
    adminApi.getBuyers.mockReset();
    adminApi.listAdminOrders.mockReset();
    adminApi.getAdminRetention.mockReset();
  });

  it("loads mapped buyer metrics with a typed, cancellable query key", async () => {
    adminApi.getBuyers.mockResolvedValue(buyerResponse);
    const filters = { page: 2, search: "shop", status: "active" };
    const { result } = renderHook(() => useAdminBuyers(filters, true), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => expect(result.current.data?.buyers).toHaveLength(1));
    expect(result.current.data?.buyers[0]).toEqual(
      expect.objectContaining({ spend: 1250.5, orders: 4, lastActive: "" }),
    );
    expect(adminApi.getBuyers).toHaveBeenCalledWith(filters, expect.any(AbortSignal));

    const disabled = renderHook(() => useAdminBuyers(filters, false), {
      wrapper: createQueryWrapper(),
    });
    expect(disabled.result.current.fetchStatus).toBe("idle");
  });

  it("keeps order filters in the query key and refetches on demand", async () => {
    adminApi.listAdminOrders.mockResolvedValue(orderResponse);
    const filters = { page: 2, limit: 10, search: "AT-12", status: "approved" };
    const { result } = renderHook(() => useAdminOrders(filters, true), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => expect(result.current.data?.items).toHaveLength(1));
    expect(adminApi.listAdminOrders).toHaveBeenCalledWith(filters, expect.any(AbortSignal));
    await act(async () => {
      await result.current.refetch();
    });
    expect(adminApi.listAdminOrders).toHaveBeenCalledTimes(2);
  });

  it("fetches buyer ordering activity only when its Overview owner enables the query", async () => {
    adminApi.getAdminRetention.mockResolvedValue({
      retention: [],
      users: [],
      activitySummary: {
        asOfUtc: "2026-10-20T12:00:00Z",
        buyersOrdered7: 1,
        buyersOrdered30: 2,
        buyersOrdered90: 3,
      },
      page: 1,
      limit: 20,
      totalCount: 0,
    });
    const wrapper = createQueryWrapper();
    const disabled = renderHook(() => useAdminBuyerOrderingActivity(false), { wrapper });
    expect(disabled.result.current.fetchStatus).toBe("idle");
    expect(adminApi.getAdminRetention).not.toHaveBeenCalled();
    disabled.unmount();

    const enabled = renderHook(() => useAdminBuyerOrderingActivity(true), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() =>
      expect(enabled.result.current.data?.activitySummary?.buyersOrdered7).toBe(1),
    );
    expect(adminApi.getAdminRetention).toHaveBeenCalledOnce();
    expect(adminApi.getAdminRetention).toHaveBeenCalledWith(expect.any(AbortSignal));
  });
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture } = await import("../../../packages/shared/test/accessFixture");
  return { useEffectiveAccess: () => accessFixture() };
});

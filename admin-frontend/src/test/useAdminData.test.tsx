import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const adminApi = vi.hoisted(() => ({
  getBuyers: vi.fn(),
  listAdminOrders: vi.fn(),
}));

vi.mock("@/api/buyers", () => ({ getBuyers: adminApi.getBuyers }));
vi.mock("@/api/adminOrders", () => ({ listAdminOrders: adminApi.listAdminOrders }));

import { useAdminBuyers, useAdminOrders } from "@/hooks/useAdminData";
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
      spend: "1250.50",
      orders: "4",
      lastActive: null,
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
  });

  it("normalizes buyer metrics and uses a typed, cancellable query key", async () => {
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
});

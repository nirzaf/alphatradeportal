import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getBuyerDashboard } = vi.hoisted(() => ({ getBuyerDashboard: vi.fn() }));

vi.mock("../src/api/portal", () => ({ getBuyerDashboard }));

import { usePortalData } from "../src/hooks/usePortalData";

describe("usePortalData", () => {
  beforeEach(() => getBuyerDashboard.mockReset());

  it("hydrates only dashboard data and keeps the catalog product list empty", async () => {
    getBuyerDashboard.mockResolvedValue({
      categories: [{ id: 1, name: "Glasswares" }],
      retention: [{ month: "Aug" }],
      userRetention: [],
      orders: [{ id: "AT-1" }],
      stats: { orders: 1 },
      unreadNotifications: 3,
    });

    const { result } = renderHook(() => usePortalData(true));
    await waitFor(() => expect(result.current.isFetching).toBe(false));

    expect(getBuyerDashboard).toHaveBeenCalledOnce();
    expect(result.current.portalData).toMatchObject({
      products: [],
      unreadNotifications: 3,
      categories: [{ id: 1, name: "Glasswares" }],
    });
  });

  it("does not fetch anonymously and exposes a bounded retry error", async () => {
    const anonymous = renderHook(() => usePortalData(false));
    expect(getBuyerDashboard).not.toHaveBeenCalled();
    anonymous.unmount();

    getBuyerDashboard.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => usePortalData(true));
    await waitFor(() => expect(result.current.error).toBe("unableLoad"));

    getBuyerDashboard.mockResolvedValue({ categories: [], orders: [] });
    await act(async () => { await result.current.refetch(); });
    expect(result.current.error).toBe("");
  });
});

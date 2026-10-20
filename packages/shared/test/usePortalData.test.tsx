import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getAdminRetention, getBuyerDashboard, getPortalData } = vi.hoisted(() => ({
  getAdminRetention: vi.fn(),
  getBuyerDashboard: vi.fn(),
  getPortalData: vi.fn(),
}));

vi.mock("../src/api/portal", () => ({ getAdminRetention, getBuyerDashboard, getPortalData }));

import { usePortalData } from "../src/hooks/usePortalData";
import { createQueryWrapper } from "./queryTestUtils";

describe("usePortalData", () => {
  beforeEach(() => {
    getAdminRetention.mockReset();
    getBuyerDashboard.mockReset();
    getPortalData.mockReset();
  });

  it("hydrates only dashboard data and keeps the catalog product list empty", async () => {
    getBuyerDashboard.mockResolvedValue({
      categories: [{ id: 1, name: "Glasswares" }],
      retention: [{ month: "Aug" }],
      userRetention: [],
      orders: [{ id: "AT-1" }],
      stats: { orders: 1 },
      unreadNotifications: 3,
    });

    const { result } = renderHook(() => usePortalData(true), { wrapper: createQueryWrapper() });
    await waitFor(() => expect(result.current.isFetching).toBe(false));

    expect(getBuyerDashboard).toHaveBeenCalledOnce();
    expect(result.current.portalData).toMatchObject({
      products: [],
      unreadNotifications: 3,
      categories: [{ id: 1, name: "Glasswares" }],
    });
  });

  it("retains hierarchy and localized category metadata through normalization", async () => {
    const hierarchy = [
      {
        id: 1,
        name: "Electronics",
        parentId: null,
        depth: 1,
        ancestorIds: [],
        path: ["Electronics"],
        effectiveActive: true,
      },
    ];
    const localized = { Electronics: { ta: "மின்னணு" } };
    getBuyerDashboard.mockResolvedValue({
      categories: ["Electronics"],
      categoryHierarchy: hierarchy,
      categoryLocalized: localized,
    });
    const { result } = renderHook(() => usePortalData(true), { wrapper: createQueryWrapper() });
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    expect(result.current.portalData.categoryHierarchy).toEqual(hierarchy);
    expect(result.current.portalData.categoryLocalized).toEqual(localized);
  });

  it("does not fetch anonymously and exposes a bounded retry error", async () => {
    const wrapper = createQueryWrapper();
    const anonymous = renderHook(() => usePortalData(false), { wrapper });
    expect(getBuyerDashboard).not.toHaveBeenCalled();
    anonymous.unmount();

    getBuyerDashboard.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => usePortalData(true), { wrapper });
    await waitFor(() => expect(result.current.error).toBe("unableLoad"));

    getBuyerDashboard.mockResolvedValue({ categories: [], orders: [] });
    await act(async () => {
      await result.current.refetch();
    });
    expect(getBuyerDashboard).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.error).toBe(""));
  });

  it("retains the successful timestamp and portal data after a failed refresh", async () => {
    getPortalData.mockResolvedValueOnce({ categories: ["Glasswares"] });
    const { result } = renderHook(() => usePortalData(true, true), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => {
      expect(result.current.hasSuccessfulFetch).toBe(true);
      expect(result.current.isFetching).toBe(false);
    });
    const successfulAt = result.current.lastSuccessfulFetchAt;

    getPortalData.mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      await result.current.refetch();
    });

    expect(getPortalData).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.error).toBe("unableLoad"));
    expect(result.current.lastSuccessfulFetchAt).toBe(successfulAt);
    expect(result.current.portalData.categories).toEqual(["Glasswares"]);
  });

  it("loads Catalog Staff without issuing a forbidden retention request", async () => {
    getPortalData.mockResolvedValue({ categories: [], orders: [], stats: null });
    const { result } = renderHook(() => usePortalData(true, true, true), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    expect(getPortalData).toHaveBeenCalledOnce();
    expect(getAdminRetention).not.toHaveBeenCalled();
    expect(getBuyerDashboard).not.toHaveBeenCalled();
    expect(result.current.error).toBe("");
  });

  it("loads Admin portal data independently from the Overview-only activity report", async () => {
    getPortalData.mockResolvedValue({ categories: ["Glasswares"], stats: { orders: 4 } });
    getAdminRetention.mockImplementation(() => new Promise(() => undefined));

    const { result } = renderHook(() => usePortalData(true, true), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.isFetching).toBe(false));

    expect(getPortalData).toHaveBeenCalledOnce();
    expect(getAdminRetention).not.toHaveBeenCalled();
    expect(result.current.portalData).toMatchObject({
      categories: ["Glasswares"],
    });
    expect(result.current.lastSuccessfulFetchAt).toEqual(expect.any(Number));
    expect(result.current.hasSuccessfulFetch).toBe(true);
  });
});

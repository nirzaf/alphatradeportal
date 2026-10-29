import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryWrapper } from "../../../packages/shared/test/queryTestUtils";
import {
  useAdminBuyerOrderingActivity,
  useAdminBuyers,
  useAdminCatalog,
  useAdminOrders,
} from "@/hooks/useAdminData";
const state = vi.hoisted(() => ({
  permissions: [] as string[],
  retention: vi.fn(),
  buyers: vi.fn(),
  orders: vi.fn(),
  catalog: vi.fn(),
}));
vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", () => ({
  useEffectiveAccess: () => ({
    can: (key: string) => state.permissions.includes(key),
    canAll: (...keys: string[]) => keys.every((key) => state.permissions.includes(key)),
  }),
}));
vi.mock("@/api/buyers", () => ({ getBuyers: state.buyers }));
vi.mock("@/api/adminOrders", () => ({ listAdminOrders: state.orders }));
vi.mock("@/api/catalog", () => ({ listAdminProducts: state.catalog }));
vi.mock("@alphatrade/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alphatrade/shared/api")>()),
  getAdminRetention: state.retention,
}));
describe("Admin capability query gates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.permissions = [];
    state.retention.mockResolvedValue({ users: [] });
    state.buyers.mockResolvedValue({ buyers: [] });
    state.orders.mockResolvedValue({ items: [] });
    state.catalog.mockResolvedValue({ items: [] });
  });
  it("does not issue unauthorized eager queries for reports-only users", async () => {
    state.permissions = ["reports.read"];
    const { result } = renderHook(
      () => ({
        retention: useAdminBuyerOrderingActivity(true),
        buyers: useAdminBuyers({}, true),
        orders: useAdminOrders({}, true),
        catalog: useAdminCatalog({}, true),
      }),
      { wrapper: createQueryWrapper() },
    );
    await waitFor(() => expect(result.current.retention.fetchStatus).toBe("idle"));
    expect(state.retention).not.toHaveBeenCalled();
    expect(state.buyers).not.toHaveBeenCalled();
    expect(state.orders).not.toHaveBeenCalled();
    expect(state.catalog).not.toHaveBeenCalled();
  });
  it("requires both reporting and buyer-read for raw retention rows", async () => {
    state.permissions = ["reports.read", "buyers.read"];
    renderHook(() => useAdminBuyerOrderingActivity(true), { wrapper: createQueryWrapper() });
    await waitFor(() => expect(state.retention).toHaveBeenCalledOnce());
  });
  it("allows catalog-only reads and stops refetches after permission removal", async () => {
    state.permissions = ["catalog.read", "inventory.read"];
    const { result, rerender } = renderHook(
      () => ({ catalog: useAdminCatalog({}, true), orders: useAdminOrders({}, true) }),
      { wrapper: createQueryWrapper() },
    );
    await waitFor(() => expect(result.current.catalog.isSuccess).toBe(true));
    expect(state.catalog).toHaveBeenCalledOnce();
    expect(state.orders).not.toHaveBeenCalled();
    state.permissions = [];
    rerender();
    expect(result.current.catalog.fetchStatus).toBe("idle");
    expect(state.catalog).toHaveBeenCalledOnce();
  });
});

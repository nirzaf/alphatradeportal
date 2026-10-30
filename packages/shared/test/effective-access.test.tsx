import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusManager } from "@tanstack/react-query";
import { createQueryWrapper, createTestQueryClient } from "./queryTestUtils";
import { useEffectiveAccess } from "../src/hooks/useEffectiveAccess";
import type { EffectiveAccess } from "../src/api/access";
const state = vi.hoisted(() => ({
  userId: 7,
  session: "first",
  ready: true,
  read: vi.fn(),
  role: "admin",
  elevated: false,
  elevatedUntil: 0,
  support: false,
}));
vi.mock("../src/contexts/AuthContext", () => ({
  useOptionalAuth: () => ({
    user: { id: state.userId, role: state.role },
    authReadState: state.ready ? "ready" : "unavailable",
  }),
}));
vi.mock("../src/auth/token-manager", () => ({
  getAccessTokenClaims: () => ({
    sub: `user-${state.userId}`,
    session_id: state.session,
    super_admin_elevated: state.elevated,
    super_admin_elevated_until: state.elevatedUntil,
  }),
}));
vi.mock("../src/auth/support-session", () => ({ isSupportSession: () => state.support }));
vi.mock("../src/api/access", () => ({ getEffectiveAccess: state.read }));
const access = (permissions: string[]): EffectiveAccess => ({
  portal_role: "admin",
  access_role: { id: 1, key: "test", name: "Test", version: 1 },
  overrides: [],
  effective_permissions: permissions,
  access_version: 1,
  policy_state: "valid",
  restrictions: [],
  as_of: "2026-10-29T12:00:00Z",
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
describe("server effective-access boundary", () => {
  beforeEach(() => {
    state.userId = 7;
    state.session = "first";
    state.ready = true;
    state.role = "admin";
    state.elevated = false;
    state.elevatedUntil = 0;
    state.support = false;
    state.read.mockReset();
  });
  afterEach(() => {
    cleanup();
    focusManager.setFocused(undefined);
  });
  it("fails closed during loading and after a failed revalidation, including cached grants", async () => {
    const first = deferred<EffectiveAccess>();
    state.read.mockReturnValueOnce(first.promise);
    const client = createTestQueryClient();
    const { result } = renderHook(() => useEffectiveAccess(), {
      wrapper: createQueryWrapper(client),
    });
    expect(result.current.state).toBe("loading");
    expect(result.current.can("catalog.write")).toBe(false);
    await act(async () => first.resolve(access(["catalog.write"])));
    await waitFor(() => expect(result.current.can("catalog.write")).toBe(true));
    state.read.mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["effective-access"] });
    });
    await waitFor(() => expect(result.current.state).toBe("unavailable"));
    expect(result.current.can("catalog.write")).toBe(false);
    expect(result.current.can("unknown.permission")).toBe(false);
  });
  it("aborts old access reads on principal changes and ignores a late response", async () => {
    const first = deferred<EffectiveAccess>();
    let oldSignal: AbortSignal | undefined;
    state.read
      .mockImplementationOnce((signal: AbortSignal) => {
        oldSignal = signal;
        return first.promise;
      })
      .mockResolvedValueOnce(access(["reports.read"]));
    const { result, rerender } = renderHook(() => useEffectiveAccess(), {
      wrapper: createQueryWrapper(),
    });
    state.userId = 8;
    state.session = "second";
    rerender();
    expect(oldSignal?.aborted).toBe(true);
    expect(result.current.can("catalog.write")).toBe(false);
    await waitFor(() => expect(result.current.can("reports.read")).toBe(true));
    await act(async () => first.resolve(access(["catalog.write"])));
    expect(result.current.can("catalog.write")).toBe(false);
  });
  it("invalidates once for multiple consumers on access denial and refreshes on focus", async () => {
    state.read.mockResolvedValue(access(["reports.read"]));
    const client = createTestQueryClient();
    const { result } = renderHook(
      () => ({ one: useEffectiveAccess(), two: useEffectiveAccess() }),
      { wrapper: createQueryWrapper(client) },
    );
    await waitFor(() => expect(result.current.one.can("reports.read")).toBe(true));
    state.read.mockResolvedValue(access([]));
    await act(async () => {
      window.dispatchEvent(new Event("atc:access-denied"));
    });
    await waitFor(() => expect(result.current.two.can("reports.read")).toBe(false));
    expect(state.read).toHaveBeenCalledTimes(2);
    state.read.mockResolvedValue(access(["catalog.read"]));
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(result.current.one.can("catalog.read")).toBe(true));
  });
  it("never authorizes a denied profile even if cached access remains", async () => {
    state.read.mockResolvedValue(access(["staff.manage"]));
    const { result, rerender } = renderHook(() => useEffectiveAccess(), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.can("staff.manage")).toBe(true));
    state.ready = false;
    rerender();
    expect(result.current.can("staff.manage")).toBe(false);
  });
  it("exposes scoped business capabilities only for a current elevated non-support Super Admin", async () => {
    state.role = "super_admin";
    state.elevated = true;
    state.elevatedUntil = Date.now() / 1000 + 600;
    state.read.mockResolvedValue({
      ...access([]),
      portal_role: "super_admin",
      policy_state: "not_applicable",
    });
    const { result, rerender } = renderHook(() => useEffectiveAccess(), {
      wrapper: createQueryWrapper(),
    });
    const keys = [
      "inventory.locations.manage",
      "inventory.count",
      "inventory.approve",
      "customer.categories.manage",
      "reports.export",
      "sales.targets.manage",
      "sales.attribution.manage",
      "sales.adjustments.manage",
      "tasks.read",
      "tasks.update",
      "tasks.manage",
    ];
    await waitFor(() => expect(result.current.canAll(...keys)).toBe(true));
    state.ready = false;
    rerender();
    expect(result.current.canAll(...keys)).toBe(false);
    state.ready = true;
    state.elevatedUntil = Date.now() / 1000 - 1;
    rerender();
    expect(result.current.canAll(...keys)).toBe(false);
    state.elevatedUntil = Date.now() / 1000 + 600;
    state.support = true;
    rerender();
    expect(result.current.canAll(...keys)).toBe(false);
    expect(result.current.can("unknown.permission")).toBe(false);
  });
  it("does not infer new sales grants from the ordinary Admin persona", async () => {
    state.read.mockResolvedValue(access(["reports.read"]));
    const { result } = renderHook(() => useEffectiveAccess(), { wrapper: createQueryWrapper() });
    await waitFor(() => expect(result.current.can("reports.read")).toBe(true));
    expect(result.current.can("reports.export")).toBe(false);
    expect(result.current.can("sales.targets.manage")).toBe(false);
    expect(result.current.can("inventory.locations.manage")).toBe(false);
    expect(result.current.can("inventory.count")).toBe(false);
    expect(result.current.can("inventory.approve")).toBe(false);
    expect(result.current.can("tasks.read")).toBe(false);
    expect(result.current.can("tasks.manage")).toBe(false);
  });
});

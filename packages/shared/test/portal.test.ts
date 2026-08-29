import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../src/api/client", () => ({ request }));

import { getBuyerDashboard, getPortalData } from "../src/api/portal";

describe("portal API", () => {
  beforeEach(() => request.mockReset());

  it("uses the lean buyer dashboard endpoint for SPA bootstrap", async () => {
    request.mockResolvedValue({ categories: [], orders: [], stats: null });

    await expect(getBuyerDashboard()).resolves.toMatchObject({ categories: [] });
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
});

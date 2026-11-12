import { beforeEach, describe, expect, it, vi } from "vitest";
import { request } from "@alphatrade/shared/api";
import { getBuyers, updateBuyerStatus } from "@/api/buyers";

vi.mock("@alphatrade/shared/api", () => ({ request: vi.fn() }));

describe("admin buyers API client", () => {
  beforeEach(() => vi.clearAllMocks());

  it("maps the generated buyer transport into the Admin view model", async () => {
    const signal = new AbortController().signal;
    vi.mocked(request).mockResolvedValue({
      buyers: [
        {
          id: 7,
          business: "Sample Shop",
          contact: "Buyer",
          status: "active",
          spend: "1250.50",
          orders: 4,
          lastActive: "",
        },
      ],
      page: 2,
      limit: 10,
      totalCount: 11,
    });

    await expect(
      getBuyers({ page: 2, search: "sample shop", status: "active" }, signal),
    ).resolves.toEqual({
      buyers: [
        {
          id: 7,
          business: "Sample Shop",
          contact: "Buyer",
          district: null,
          type: null,
          status: "active",
          spend: 1250.5,
          orders: 4,
          lastActive: "",
        },
      ],
      page: 2,
      limit: 10,
      totalCount: 11,
      nextPage: null,
    });
    expect(request).toHaveBeenCalledWith(
      "/admin/buyers?page=2&limit=10&search=sample+shop&status=active",
      { signal },
    );
  });

  it("uses the generated status request contract", async () => {
    vi.mocked(request).mockResolvedValue({ ok: true });

    await updateBuyerStatus(7, "suspended", "Payment review", "active");

    expect(request).toHaveBeenCalledWith("/admin/buyers/7/status", {
      method: "PATCH",
      body: JSON.stringify({
        id: 7,
        status: "suspended",
        reason: "Payment review",
        expected_status: "active",
      }),
    });
  });
});

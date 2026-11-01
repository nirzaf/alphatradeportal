import { beforeEach, describe, expect, it, vi } from "vitest";
import { request } from "@alphatrade/shared/api";
import { getBusinessContent, saveBusinessContent } from "@/api/businessContent";

vi.mock("@alphatrade/shared/api", () => ({ request: vi.fn() }));

describe("admin business content API client", () => {
  beforeEach(() => vi.clearAllMocks());

  it("loads the allowlisted content editor values", async () => {
    vi.mocked(request).mockResolvedValue({
      values: { delivery_free_threshold: 50000 },
      defaults: {},
    });
    await getBusinessContent();
    expect(request).toHaveBeenCalledWith("/admin/business-content");
  });

  it("keeps legacy banner fields out of ordinary settings saves", async () => {
    const values = {
      delivery_free_threshold: 75000,
      promo_banner_url: "https://cdn.alphatrade.lk/promo.png",
    } as never;
    vi.mocked(request).mockResolvedValue({ values });
    await saveBusinessContent(values, "Updated the wholesale delivery threshold");
    expect(request).toHaveBeenCalledWith("/admin/business-content", {
      method: "PATCH",
      body: JSON.stringify({
        values: { delivery_free_threshold: 75000 },
        reason: "Updated the wholesale delivery threshold",
      }),
    });
  });
});

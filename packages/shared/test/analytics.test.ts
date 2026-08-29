import { beforeEach, describe, expect, it, vi } from "vitest";

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));

vi.mock("../src/api/client", () => ({
  request: requestMock,
}));

import { sendCatalogAnalytics } from "../src/api";

describe("catalog analytics API", () => {
  beforeEach(() => {
    requestMock.mockReset().mockResolvedValue({ accepted: 1, duplicates: 0 });
  });

  it("sends the bounded authenticated event batch to the analytics endpoint", async () => {
    const events = [
      {
        eventId: "00000000-0000-4000-8000-000000000001",
        sessionId: "00000000-0000-4000-8000-000000000002",
        eventType: "catalog_view" as const,
        deviceClass: "desktop" as const,
        metadata: { activeFilterCount: 0 },
      },
    ];

    await sendCatalogAnalytics(events);

    expect(requestMock).toHaveBeenCalledWith("/analytics/events", {
      method: "POST",
      body: JSON.stringify({ events }),
      suppressUnauthorizedRedirect: true,
    });
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../src/api/client", () => ({ request }));

import { submitAdminFeedback, submitBuyerFeedback } from "../src/api/feedback";

describe("feedback API", () => {
  beforeEach(() => request.mockReset().mockResolvedValue({ id: 7, sourcePortal: "buyer", category: "general", subject: "Test feedback", status: "new", createdAt: "2026-08-23T00:00:00Z" }));

  it("submits buyer feedback through the authenticated shared request client", async () => {
    const body = { category: "bug" as const, subject: "Catalog issue", message: "The search result is stale." };
    await submitBuyerFeedback(body);
    expect(request).toHaveBeenCalledWith("/feedback", { method: "POST", body: JSON.stringify(body) });
  });

  it("submits admin feedback through the admin route", async () => {
    const body = { category: "support" as const, subject: "Need help", message: "Please review this account." };
    await submitAdminFeedback(body);
    expect(request).toHaveBeenCalledWith("/admin/feedback", { method: "POST", body: JSON.stringify(body) });
  });
});

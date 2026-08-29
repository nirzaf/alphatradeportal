import { beforeEach, describe, expect, it, vi } from "vitest";

const { requestFormData } = vi.hoisted(() => ({ requestFormData: vi.fn() }));

vi.mock("../src/api/client", () => ({ requestFormData }));

import { submitAdminFeedback, submitBuyerFeedback } from "../src/api/feedback";

describe("feedback API", () => {
  beforeEach(() =>
    requestFormData.mockReset().mockResolvedValue({
      id: 7,
      sourcePortal: "buyer",
      category: "general",
      subject: "Test feedback",
      status: "new",
      createdAt: "2026-08-23T00:00:00Z",
    }),
  );

  it("submits buyer feedback through the authenticated shared request client", async () => {
    const body = {
      category: "bug" as const,
      subject: "Catalog issue",
      message: "The search result is stale.",
    };
    await submitBuyerFeedback(body, {
      screenshot: new Blob(["image"]),
      diagnostics: new Blob(["{}"], { type: "application/json" }),
      screenshotCaptureFailureCode: undefined,
      clientReleaseSha: "release-1",
    });
    const [path, form] = requestFormData.mock.calls[0];
    expect(path).toBe("/feedback");
    expect(form).toBeInstanceOf(FormData);
    expect(Object.fromEntries(form.entries())).toMatchObject({
      category: "bug",
      subject: "Catalog issue",
      message: "The search result is stale.",
      clientReleaseSha: "release-1",
    });
    expect(form.get("sourcePortal")).toBeNull();
    expect(form.get("submitterUserId")).toBeNull();
  });

  it("submits admin feedback through the admin route", async () => {
    const body = {
      category: "support" as const,
      subject: "Need help",
      message: "Please review this account.",
    };
    await submitAdminFeedback(body, {
      screenshot: null,
      diagnostics: new Blob(["{}"], { type: "application/json" }),
      screenshotCaptureFailureCode: "SCREENSHOT_CAPTURE_FAILED",
    });
    const [path, form] = requestFormData.mock.calls[0];
    expect(path).toBe("/admin/feedback");
    expect(form.get("screenshot")).toBeNull();
    expect(form.get("diagnostics")).toBeInstanceOf(Blob);
    expect(form.get("screenshotCaptureFailureCode")).toBe("SCREENSHOT_CAPTURE_FAILED");
  });
});

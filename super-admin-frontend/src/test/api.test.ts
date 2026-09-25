import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { request, requestFile, getAccessToken } = vi.hoisted(() => ({
  request: vi.fn().mockResolvedValue({ ok: true }),
  requestFile: vi.fn().mockResolvedValue({ blob: new Blob(["{}"]), filename: null }),
  getAccessToken: vi.fn().mockResolvedValue("jwt"),
}));
vi.mock("@alphatrade/shared/api", () => ({
  API_BASE_URL: "/api",
  request,
  requestFile,
}));
vi.mock("@alphatrade/shared/auth", () => ({ getAccessToken }));

import * as api from "@/api/superAdmin";

const confirmation = { reason: "Approved security operation", confirmation: "CONFIRM" };

describe("Super Admin API client", () => {
  beforeEach(() => {
    request.mockReset();
    requestFile.mockReset();
    requestFile.mockResolvedValue({ blob: new Blob(["{}"]), filename: null });
    request.mockImplementation(async (path: string) => {
      if (path.startsWith("/super-admin/database/entities/products/records"))
        return {
          entity: "products",
          items: [],
          page: 1,
          limit: 25,
          totalCount: 0,
          nextPage: null,
        };
      if (path.startsWith("/super-admin/logs?")) return { service: "app", limit: 200, results: [] };
      if (path.startsWith("/super-admin/communications/transactions"))
        return {
          items: [],
          page: 1,
          limit: 25,
          totalCount: 0,
          nextPage: null,
          eventCounts: {},
        };
      return { ok: true };
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("builds filtered reads and all privileged mutation payloads", async () => {
    await api.users({ page: 2, search: "buyer", role: "buyer", status: "active" });
    await api.audit({ source: "auth", event_type: "login", actor: "1", target: "user" });
    await api.orders({ search: "AT-1", decision: "approved" });
    await api.health();
    await api.settings();
    await api.databaseEntities();
    await api.databaseRecords("products", { search: "tea", sort: "sku" });
    await api.logSources();
    await api.logs({ service: "app", cursor: "123" });
    await api.logTrace("trace-123");
    await api.communicationUsage({ date_from: "2026-08-01", date_to: "2026-08-31" });
    await api.communicationUsage({ month: "2026-08" });
    await api.mailTransactions({ page: 2, event_type: "email.bounced", search: "buyer" });
    await api.cockpitSummary({ month: "2026-08" });
    await api.statusChange(1, "disabled", confirmation);
    await api.roleChange(1, "admin", confirmation);
    await api.bulkStatusChange([1, 2], "suspended", confirmation);
    await api.mfaReset(1, confirmation);
    await api.passwordReset(1, confirmation);
    await api.sessionsRevoke(1, confirmation);
    await api.overrideOrder(4, "approved", confirmation);
    await api.saveSettings({ enable_inventory: true }, confirmation);
    await api.outboxRetry(confirmation);
    await api.reprocessImageEnhancements([4, 5], confirmation);
    await api.deleteFeedback(7, confirmation);
    expect(request).toHaveBeenCalledTimes(25);
    expect(request).toHaveBeenCalledWith(expect.stringContaining("role=buyer"), undefined);
    expect(request).toHaveBeenCalledWith("/system/logs/trace-123", undefined);
    expect(request).toHaveBeenCalledWith(
      "/super-admin/users/bulk-status",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("normalizes optional generated read-model fields at the UI boundary", async () => {
    request.mockResolvedValueOnce({
      items: [
        {
          sourceType: "product",
          imageId: 4,
          label: "Tea",
          originalUrl: "/original.jpg",
          modelVerificationStatus: "pending",
          status: "queued",
          attempts: 0,
        },
      ],
      page: 1,
      limit: 25,
      totalCount: 1,
    });
    await expect(api.imageEnhancementAudit()).resolves.toMatchObject({
      nextPage: null,
      items: [
        {
          jobId: null,
          candidateUrl: null,
          modelVerificationMethods: [],
          lastError: null,
        },
      ],
    });

    request.mockResolvedValueOnce({
      items: [
        {
          id: 8,
          providerEmailId: "mail-8",
          eventType: "email.sent",
          status: "sent",
          recipientCount: 1,
          occurredAt: "2026-08-31T00:00:00Z",
          attempt: 1,
        },
      ],
      page: 1,
      limit: 25,
      totalCount: 1,
      nextPage: null,
      eventCounts: { "email.sent": 1 },
    });
    await expect(api.mailTransactions()).resolves.toMatchObject({
      items: [{ sender: null, recipient: null, details: null }],
    });

    request.mockResolvedValueOnce({
      entity: "products",
      items: [{ id: "4", values: { sku: "TEA-4" } }],
      page: 1,
      limit: 25,
      totalCount: 1,
      nextPage: null,
    });
    await expect(api.databaseRecords("products")).resolves.toMatchObject({
      items: [{ redactedFields: [], truncatedFields: [] }],
    });

    request.mockResolvedValueOnce({
      service: "app",
      limit: 200,
      results: [{ ts: "1", message: "ready" }],
    });
    await expect(api.logs()).resolves.toMatchObject({ results: [{ labels: {} }] });

    request.mockResolvedValueOnce({
      status: "healthy",
      checkedAt: "2026-08-31T00:00:00Z",
      recoveryQuarantine: false,
      checks: [
        { name: "database", status: "healthy", warningAfterSeconds: 60, criticalAfterSeconds: 120 },
      ],
      rpo: {},
      rto: {},
    });
    await expect(api.recoverySummary()).resolves.toMatchObject({
      checks: [{ completedAt: null, ageSeconds: null }],
    });
  });

  it("downloads safe audit exports and reports failures", async () => {
    const click = vi.fn();
    const anchor = { click, href: "", download: "" } as unknown as HTMLAnchorElement;
    const createElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) =>
      tag === "a" ? anchor : createElement(tag),
    );
    vi.stubGlobal("URL", { createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: vi.fn() });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => Promise.resolve(new Response("csv", { status: 200 }))),
    );
    await api.exportAudit({ source: "business" });
    expect(anchor.download).toBe("super-admin-audit.csv");
    await api.exportAudit({ source: "business" }, "json");
    expect(anchor.download).toBe("super-admin-audit.json");
    await api.exportLogs({ service: "app", cursor: "123", limit: 10 });
    expect(click).toHaveBeenCalled();
    expect(requestFile).toHaveBeenCalledWith("/super-admin/logs/export?service=app", undefined);
    expect(anchor.download).toBe("super-admin-logs.json");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("failed", { status: 500 })));
    await expect(api.exportAudit({})).rejects.toThrow("AUDIT_EXPORT_FAILED");
  });
});

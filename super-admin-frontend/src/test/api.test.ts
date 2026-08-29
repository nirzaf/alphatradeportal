import { afterEach, describe, expect, it, vi } from "vitest";

const { request, getAccessToken } = vi.hoisted(() => ({
  request: vi.fn().mockResolvedValue({ ok: true }),
  getAccessToken: vi.fn().mockResolvedValue("jwt"),
}));
vi.mock("@alphatrade/shared/api", () => ({
  API_BASE_URL: "/api",
  request,
}));
vi.mock("@alphatrade/shared/auth", () => ({ getAccessToken }));

import * as api from "@/api/superAdmin";

const confirmation = { reason: "Approved security operation", confirmation: "CONFIRM" };

describe("Super Admin API client", () => {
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
    expect(request).toHaveBeenCalledTimes(24);
    expect(request).toHaveBeenCalledWith(expect.stringContaining("role=buyer"), undefined);
    expect(request).toHaveBeenCalledWith("/system/logs/trace-123", undefined);
    expect(request).toHaveBeenCalledWith(
      "/super-admin/users/bulk-status",
      expect.objectContaining({ method: "POST" }),
    );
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
    await api.exportLogs({ service: "app", cursor: "123", limit: 10 }, "csv");
    expect(click).toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("format=csv"), expect.anything());
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("format=json"), expect.anything());
    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining("cursor="), expect.anything());
    expect(anchor.download).toBe("super-admin-logs.csv");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("failed", { status: 500 })));
    await expect(api.exportAudit({})).rejects.toThrow("AUDIT_EXPORT_FAILED");
  });
});

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import App from "@/App";
import * as api from "@/api/superAdmin";

const { logout, login, requestPasswordReset, resetPassword } = vi.hoisted(() => ({
  logout: vi.fn(),
  login: vi.fn(),
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
}));

vi.mock("@alphatrade/shared/auth", () => ({
  PASSWORD_MAX_LENGTH: 20,
  PASSWORD_MIN_LENGTH: 8,
  useAuth: () => ({
    loading: false,
    user: { id: 6, email: "superadmin@e2e.test", name: "Super Admin", role: "super_admin", status: "active" },
    logout,
    login,
  }),
  authClient: { requestPasswordReset, resetPassword },
  getAccessTokenClaims: () => ({ super_admin_elevated: true, super_admin_elevated_until: Math.floor(Date.now() / 1000) + 900 }),
}));

vi.mock("@/api/superAdmin", () => ({
  users: vi.fn().mockResolvedValue({ items: [{ id: 1, auth_user_id: "u1", name: "Buyer", email: "buyer@example.test", role: "buyer", status: "active", mfa_enabled: false }], totalCount: 1 }),
  audit: vi.fn().mockResolvedValue({ items: [], totalCount: 0 }),
  orders: vi.fn().mockResolvedValue({ items: [], totalCount: 0 }),
  settings: vi.fn().mockResolvedValue({ values: { buyer_maintenance_mode: false, enable_inventory: true, outbox_flush_enabled: false, image_enhancement_api_key_configured: true, image_enhancement_allowed_models: ["model"] } }),
  health: vi.fn().mockResolvedValue({ status: "healthy", checks: { database: "ok", auth_service: "ok", gemini: "not_configured" }, settings: {}, outboxPending: 0, imageEnhancement: { queued: 0, processing: 0, failed: 0, lastError: null } }),
  imageEnhancementUsage: vi.fn().mockResolvedValue({ dateFrom: "2026-08-01", dateTo: "2026-08-17", requested: 4, providerAttempts: 5, completed: 3, failed: 1, queued: 0, processing: 0, statusBreakdown: { completed: 3, failed: 1 }, daily: [{ date: "2026-08-17", requested: 4, providerAttempts: 5, completed: 3, failed: 1 }] }),
  databaseEntities: vi.fn().mockResolvedValue({ entities: [{ key: "system_settings", fields: ["key", "value_json"], searchFields: ["key"], filterFields: [], sortFields: ["key"], defaultSort: "key", actions: ["manage_settings"] }] }),
  databaseRecords: vi.fn().mockResolvedValue({ entity: "system_settings", items: [{ id: "image_enhancement_api_key", values: { key: "image_enhancement_api_key", value_json: "[redacted]" }, redactedFields: ["value_json"], truncatedFields: [] }], page: 1, limit: 25, totalCount: 1, nextPage: null }),
  logSources: vi.fn().mockResolvedValue({ sources: ["app", "auth-service"] }),
  logs: vi.fn().mockResolvedValue({ service: "all", limit: 200, results: [{ ts: "1720000000000000000", service: "app", level: "info", message: "request complete", labels: { correlation_id: "trace-123" } }], cursor: "1720000000000000000" }),
  logTrace: vi.fn().mockResolvedValue({ correlation_id: "trace-123", count: 1, duration_ms: 5, events: [{ ts: "1720000000000000000", service: "app", level: "info", message: "request complete" }] }),
  statusChange: vi.fn(), roleChange: vi.fn(), bulkStatusChange: vi.fn(), mfaReset: vi.fn(), passwordReset: vi.fn(), sessionsRevoke: vi.fn(), overrideOrder: vi.fn(), saveSettings: vi.fn(), reprocessImageEnhancements: vi.fn(), outboxRetry: vi.fn(), exportAudit: vi.fn(), exportLogs: vi.fn(),
}));

describe("super-admin portal", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("loads each operational workspace", async () => {
    render(<LanguageProvider fixedLanguage="en"><App /></LanguageProvider>);
    expect(screen.queryByRole("combobox", { name: "Language" })).toBeNull();
    await screen.findByRole("heading", { name: "Overview" });

    for (const section of ["All users", "Orders", "Database operations", "Live logs", "Audit logs", "System settings", "System health", "AI image enhancement"]) {
      fireEvent.click(screen.getByRole("button", { name: section }));
      await waitFor(() => expect(screen.getByRole("heading", { name: section })).toBeTruthy());
    }
    expect(api.users).toHaveBeenCalled();
    expect(api.audit).toHaveBeenCalled();
    expect(api.settings).toHaveBeenCalled();
    expect(api.health).toHaveBeenCalled();
    expect(api.databaseEntities).toHaveBeenCalled();
    expect(api.logs).toHaveBeenCalled();
  });

  it("shows redacted database records and routes management through an existing workflow", async () => {
    render(<LanguageProvider><App /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Database operations" }));
    expect(await screen.findByText("image_enhancement_api_key")).toBeTruthy();
    expect(screen.getAllByText("Redacted").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Manage records/ }));
    await screen.findByRole("heading", { name: "System settings" });
  });

  it("filters AI enhancement usage by date range and renders the report", async () => {
    render(<LanguageProvider><App /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "AI image enhancement" }));
    expect(await screen.findByRole("heading", { name: "Enhancement usage" })).toBeTruthy();
    expect((await screen.findAllByText("Provider attempts")).length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-08-01" } });
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-08-17" } });
    fireEvent.click(screen.getByRole("button", { name: "Run report" }));
    await waitFor(() => expect(api.imageEnhancementUsage).toHaveBeenLastCalledWith({ date_from: "2026-08-01", date_to: "2026-08-17" }));
  });

  it("monitors, pauses, exports, and traces live logs", async () => {
    render(<LanguageProvider><App /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Live logs" }));
    expect(await screen.findByText("request complete")).toBeTruthy();
    const liveButton = screen.getByRole("button", { name: "Pause live logs" });
    expect(liveButton.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(liveButton);
    expect(screen.getByRole("button", { name: "Resume live logs" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "CSV" }));
    expect(api.exportLogs).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "trace-123" }));
    await waitFor(() => expect(api.logTrace).toHaveBeenCalledWith("trace-123"));
  });

  it("submits only editable settings with reason and typed confirmation", async () => {
    render(<LanguageProvider><App /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "System settings" }));
    await screen.findByRole("heading", { name: "System settings" });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    fireEvent.change(screen.getByLabelText("Reason for this privileged action"), { target: { value: "Approved runtime configuration update" } });
    fireEvent.change(screen.getByLabelText(/Type APPLY SETTINGS/), { target: { value: "APPLY SETTINGS" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalled());
    const [values, confirmation] = vi.mocked(api.saveSettings).mock.calls[0];
    expect(values).not.toHaveProperty("image_enhancement_api_key_configured");
    expect(values).not.toHaveProperty("image_enhancement_allowed_models");
    expect(confirmation).toEqual({ reason: "Approved runtime configuration update", confirmation: "APPLY SETTINGS" });
  });

  it("supports Super Admin email password recovery", async () => {
    window.history.replaceState(null, "", "/reset-password?token=test-token");
    resetPassword.mockResolvedValue({ data: { status: true }, error: null });
    render(<LanguageProvider><App /></LanguageProvider>);
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "NewStrongPassword12!" } });
    fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: "NewStrongPassword12!" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    await waitFor(() => expect(resetPassword).toHaveBeenCalledWith({ newPassword: "NewStrongPassword12!", token: "test-token" }));
    window.history.replaceState(null, "", "/");
  });
});

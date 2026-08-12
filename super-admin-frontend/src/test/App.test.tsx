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
  statusChange: vi.fn(), roleChange: vi.fn(), bulkStatusChange: vi.fn(), mfaReset: vi.fn(), passwordReset: vi.fn(), sessionsRevoke: vi.fn(), overrideOrder: vi.fn(), saveSettings: vi.fn(), reprocessImageEnhancements: vi.fn(), outboxRetry: vi.fn(), exportAudit: vi.fn(),
}));

describe("super-admin portal", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("loads each operational workspace", async () => {
    render(<LanguageProvider><App /></LanguageProvider>);
    await screen.findByRole("heading", { name: "Overview" });

    for (const section of ["All users", "Orders", "Audit logs", "System settings", "System health", "AI image enhancement"]) {
      fireEvent.click(screen.getByRole("button", { name: section }));
      await waitFor(() => expect(screen.getByRole("heading", { name: section })).toBeTruthy());
    }
    expect(api.users).toHaveBeenCalled();
    expect(api.audit).toHaveBeenCalled();
    expect(api.settings).toHaveBeenCalled();
    expect(api.health).toHaveBeenCalled();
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

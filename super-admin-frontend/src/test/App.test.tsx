import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import App from "@/App";
import * as api from "@/api/superAdmin";

const logout = vi.fn();

vi.mock("@alphatrade/shared/auth", () => ({
  useAuth: () => ({
    loading: false,
    user: { id: 6, email: "superadmin@e2e.test", name: "Super Admin", role: "super_admin", status: "active" },
    logout,
  }),
  getAccessTokenClaims: () => ({ super_admin_elevated: true }),
}));

vi.mock("@/api/superAdmin", () => ({
  users: vi.fn().mockResolvedValue({ items: [{ id: 1, auth_user_id: "u1", name: "Buyer", email: "buyer@example.test", role: "buyer", status: "active", mfa_enabled: false }], totalCount: 1 }),
  audit: vi.fn().mockResolvedValue({ items: [], totalCount: 0 }),
  settings: vi.fn().mockResolvedValue({ values: { buyer_maintenance_mode: false } }),
  health: vi.fn().mockResolvedValue({ status: "healthy", checks: { database: "ok", auth_service: "ok", gemini: "not_configured" }, settings: {}, outboxPending: 0, imageEnhancement: { queued: 0, processing: 0, failed: 0, lastError: null } }),
  statusChange: vi.fn(), mfaReset: vi.fn(), passwordReset: vi.fn(), sessionsRevoke: vi.fn(), saveSettings: vi.fn(), reprocessImageEnhancements: vi.fn(),
}));

describe("super-admin portal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("loads each operational workspace", async () => {
    render(<LanguageProvider><App /></LanguageProvider>);
    await screen.findByRole("heading", { name: "Overview" });

    for (const section of ["All users", "Audit logs", "System settings", "System health", "AI image enhancement"]) {
      fireEvent.click(screen.getByRole("button", { name: section }));
      await waitFor(() => expect(screen.getByRole("heading", { name: section })).toBeTruthy());
    }
    expect(api.users).toHaveBeenCalled();
    expect(api.audit).toHaveBeenCalled();
    expect(api.settings).toHaveBeenCalled();
    expect(api.health).toHaveBeenCalled();
  });
});

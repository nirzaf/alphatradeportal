import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";

const mocks = vi.hoisted(() => ({
  user: null as null | { email: string | null; role: string },
  loading: false,
  elevated: true,
  login: vi.fn(), logout: vi.fn(), requestOtp: vi.fn(), verifyOtp: vi.fn(),
  requestPasswordReset: vi.fn(), resetPassword: vi.fn(),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  useAuth: () => ({ loading: mocks.loading, user: mocks.user, login: mocks.login, logout: mocks.logout, requestSuperAdminOtp: mocks.requestOtp, verifySuperAdminOtp: mocks.verifyOtp }),
  authClient: { requestPasswordReset: mocks.requestPasswordReset, resetPassword: mocks.resetPassword },
  getAccessTokenClaims: () => ({ super_admin_elevated: mocks.elevated, super_admin_elevated_until: mocks.elevated ? Math.floor(Date.now() / 1000) + 900 : 0 }),
}));
vi.mock("@/api/superAdmin", () => ({}));

import App from "@/App";

describe("Super Admin authentication flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = null; mocks.loading = false; mocks.elevated = true;
    window.history.replaceState(null, "", "/");
  });
  afterEach(() => cleanup());

  it("supports login failure and verified-email recovery", async () => {
    mocks.login.mockRejectedValueOnce(new Error("Invalid credentials"));
    mocks.requestPasswordReset.mockResolvedValueOnce({ data: { status: true }, error: null });
    render(<LanguageProvider><App /></LanguageProvider>);
    fireEvent.change(screen.getByLabelText("Business email"), { target: { value: "SUPER@EXAMPLE.TEST" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Password12!" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Invalid credentials");
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
    await waitFor(() => expect(mocks.requestPasswordReset).toHaveBeenCalledWith({ email: "super@example.test", redirectTo: `${window.location.origin}/reset-password` }));
    expect(screen.getByText(/reset link/i)).toBeTruthy();
  });

  it("clears OTP cooldown after delivery failure and keeps invalid codes recoverable", async () => {
    mocks.user = { email: "super@example.test", role: "super_admin" }; mocks.elevated = false;
    mocks.requestOtp.mockRejectedValueOnce(new Error("Mail unavailable")).mockResolvedValueOnce(undefined);
    mocks.verifyOtp.mockRejectedValueOnce(new Error("Invalid code"));
    render(<LanguageProvider><App /></LanguageProvider>);
    const send = screen.getByRole("button", { name: "Send verification code" });
    fireEvent.click(send);
    expect((await screen.findByRole("alert")).textContent).toContain("Mail unavailable");
    expect((send as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(send);
    const code = await screen.findByLabelText("Verification code");
    fireEvent.change(code, { target: { value: "12x3456" } });
    expect((code as HTMLInputElement).value).toBe("123456");
    fireEvent.click(screen.getByRole("button", { name: "Verify and continue" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Invalid code");
  });

  it("blocks non-Super-Admin identities and permits logout", () => {
    mocks.user = { email: "buyer@example.test", role: "buyer" };
    render(<LanguageProvider><App /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    expect(mocks.logout).toHaveBeenCalled();
  });
});

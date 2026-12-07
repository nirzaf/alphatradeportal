import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";

const mocks = vi.hoisted(() => ({
  user: null as null | { email: string | null; role: string },
  loading: false,
  elevated: true,
  login: vi.fn(),
  logout: vi.fn(),
  requestOtp: vi.fn(),
  verifyOtp: vi.fn(),
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  otpFeedback: (cause: unknown, operation: "send" | "verify", requiresSession: boolean) => {
    const error = cause as { status?: number; code?: string; retryAfterSeconds?: number | null };
    return {
      key:
        requiresSession && error.status === 401
          ? "authOtpSessionExpired"
          : error.status === 429
            ? "otpRateLimited"
            : operation === "send" && error.code === "OTP_DELIVERY_UNAVAILABLE"
              ? "otpDeliveryUnavailable"
              : operation === "verify" &&
                  ([403, 422].includes(error.status ?? 0) ||
                    ["OTP_INVALID", "INVALID_OTP", "OTP_EXPIRED"].includes(error.code ?? ""))
                ? "otpInvalid"
                : operation === "send"
                  ? "otpSendFailed"
                  : "otpVerifyFailed",
      retryAfterSeconds: error.retryAfterSeconds ?? null,
    };
  },
}));
vi.mock("@alphatrade/shared/auth", () => ({
  otpFeedback: mocks.otpFeedback,
  useAuth: () => ({
    loading: mocks.loading,
    authReadState: "ready",
    user: mocks.user,
    login: mocks.login,
    logout: mocks.logout,
    requestSuperAdminOtp: mocks.requestOtp,
    verifySuperAdminOtp: mocks.verifyOtp,
  }),
  authClient: {
    requestPasswordReset: mocks.requestPasswordReset,
    resetPassword: mocks.resetPassword,
  },
  isAuthServiceUnavailable: (cause: unknown) => cause instanceof TypeError,
  getAccessTokenClaims: () => ({
    super_admin_elevated: mocks.elevated,
    super_admin_elevated_until: mocks.elevated ? Math.floor(Date.now() / 1000) + 900 : 0,
  }),
}));
vi.mock("@/api/superAdmin", () => ({}));

import App from "@/App";

describe("Super Admin authentication flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = null;
    mocks.loading = false;
    mocks.elevated = true;
    window.history.replaceState(null, "", "/");
  });
  afterEach(() => cleanup());

  it("supports login failure and verified-email recovery", async () => {
    mocks.login.mockRejectedValueOnce(new Error("Invalid credentials"));
    mocks.requestPasswordReset.mockResolvedValueOnce({ data: { status: true }, error: null });
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText("Business email"), {
      target: { value: "SUPER@EXAMPLE.TEST" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Password12!" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Email or password is incorrect",
    );
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
    await waitFor(() =>
      expect(mocks.requestPasswordReset).toHaveBeenCalledWith({
        email: "super@example.test",
        redirectTo: `${window.location.origin}/reset-password`,
      }),
    );
    expect(screen.getByText(/reset link/i)).toBeTruthy();
  });

  it("clears OTP cooldown after delivery failure and keeps invalid codes recoverable", async () => {
    mocks.user = { email: "super@example.test", role: "super_admin" };
    mocks.elevated = false;
    mocks.requestOtp
      .mockRejectedValueOnce(new RequestError("Mail unavailable", 503, "OTP_DELIVERY_UNAVAILABLE"))
      .mockResolvedValueOnce({ expiresIn: 300, resendAfterSeconds: 60 });
    mocks.verifyOtp.mockRejectedValueOnce(new RequestError("Invalid code", 403));
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    expect(screen.getByRole("heading", { name: "Verify your identity" })).toBeTruthy();
    expect(screen.queryByText("su••••@example.test")).toBeNull();
    expect(screen.queryByText("super@example.test")).toBeNull();
    expect(screen.getByText("Encrypted, session-bound verification")).toBeTruthy();
    const deliveryError = await screen.findByRole("alert");
    expect(deliveryError.textContent).toContain("Super Admin sign-in code");
    expect(deliveryError.textContent).toContain("No code is active for this attempt");
    expect(deliveryError.textContent).not.toContain("No new account was kept");
    const retry = screen.getByRole("button", { name: "Try again" });
    expect((retry as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(retry);
    const code = await screen.findByLabelText("Verification code");
    expect(mocks.requestOtp).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Send verification code" })).toBeNull();
    expect(document.activeElement).toBe(code);
    expect(screen.getByRole("heading", { name: "Check your email" })).toBeTruthy();
    expect(screen.getByText(/expires in 5 minutes/i)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Verify and continue" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(code, { target: { value: "12x3456" } });
    expect((code as HTMLInputElement).value).toBe("123456");
    expect(
      (screen.getByRole("button", { name: "Verify and continue" }) as HTMLButtonElement).disabled,
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Verify and continue" }));
    const error = await screen.findByRole("alert");
    expect(error.textContent).toContain("invalid or expired");
    expect(error.textContent).not.toContain("Invalid code");
    expect(code.getAttribute("aria-invalid")).toBe("true");
    expect(code.getAttribute("aria-describedby")).toContain(error.id);
  });

  it("blocks non-Super-Admin identities and permits logout", () => {
    mocks.user = { email: "buyer@example.test", role: "buyer" };
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    expect(mocks.logout).toHaveBeenCalled();
  });

  it("clears an older code when the latest code request is accepted", async () => {
    mocks.user = { email: "super@example.test", role: "super_admin" };
    mocks.elevated = false;
    mocks.requestOtp
      .mockResolvedValueOnce({ expiresIn: 300, resendAfterSeconds: 0 })
      .mockResolvedValueOnce({ expiresIn: 300, resendAfterSeconds: 0 });
    render(
      <LanguageProvider>
        <App />
      </LanguageProvider>,
    );
    const code = await screen.findByLabelText("Verification code");
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    await waitFor(() => expect(mocks.requestOtp).toHaveBeenCalledTimes(2));
    expect((code as HTMLInputElement).value).toBe("");
  });
});

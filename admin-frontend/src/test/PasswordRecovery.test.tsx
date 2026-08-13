import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginScreen from "@/components/auth/LoginScreen";
import ResetPasswordScreen from "@/components/auth/ResetPasswordScreen";

const authMocks = vi.hoisted(() => ({
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
}));

vi.mock("@alphatrade/shared/auth", () => ({
  authClient: {
    requestPasswordReset: authMocks.requestPasswordReset,
    resetPassword: authMocks.resetPassword,
  },
  useAuth: () => ({
    loading: false,
    login: vi.fn(),
    twoFactorRequired: false,
    verifyTwoFactor: vi.fn(),
  }),
}));

vi.mock("@alphatrade/shared", async () => {
  const React = await import("react");
  return {
    AsyncButton: ({ children, pending: _pending, pendingLabel: _pendingLabel, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { pending?: boolean; pendingLabel?: string }) => React.createElement("button", props, children),
    BrandLogo: () => React.createElement("span", null, "logo"),
    LanguageSwitcher: () => React.createElement("span", null, "language"),
    PasswordField: ({ label, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: React.ReactNode }) => React.createElement("label", null, label, React.createElement("input", props)),
    useLanguage: () => ({ t: (key: string) => key }),
  };
});

describe("admin password recovery", () => {
  beforeEach(() => {
    authMocks.requestPasswordReset.mockReset();
    authMocks.resetPassword.mockReset();
    window.history.replaceState({}, "", "/");
  });

  afterEach(cleanup);

  it("requests a verified-email reset link from the admin login", async () => {
    authMocks.requestPasswordReset.mockResolvedValue({ data: { status: true }, error: null });
    render(<LoginScreen />);

    fireEvent.change(screen.getByLabelText("businessEmail"), {
      target: { value: "Admin@AlphaTradeCentre.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "forgotPassword" }));

    await waitFor(() => expect(authMocks.requestPasswordReset).toHaveBeenCalledWith({
      email: "admin@alphatradecentre.com",
      redirectTo: `${window.location.origin}/reset-password`,
    }));
    expect(screen.getByText("passwordResetSentNotice")).toBeTruthy();
  });

  it("consumes the email token and sets a new password", async () => {
    window.history.replaceState({}, "", "/reset-password?token=reset-token");
    authMocks.resetPassword.mockResolvedValue({ data: { status: true }, error: null });
    render(<ResetPasswordScreen />);

    fireEvent.change(screen.getByLabelText("newPassword"), {
      target: { value: "ReplacementPassword12!" },
    });
    fireEvent.change(screen.getByLabelText("confirmPassword"), {
      target: { value: "ReplacementPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "updatePassword" }));

    await waitFor(() => expect(authMocks.resetPassword).toHaveBeenCalledWith({
      newPassword: "ReplacementPassword12!",
      token: "reset-token",
    }));
    expect(screen.getByText("passwordChangedSuccess")).toBeTruthy();
  });
});

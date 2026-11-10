import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginScreen from "@/components/auth/LoginScreen";
import ResetPasswordScreen from "@/components/auth/ResetPasswordScreen";

const authMocks = vi.hoisted(() => ({
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  login: vi.fn(),
  verifyTwoFactor: vi.fn(),
  twoFactorRequired: false,
  loading: false,
  isAuthServiceUnavailable: (cause: unknown) => cause instanceof TypeError,
}));

vi.mock("@alphatrade/shared/auth", () => ({
  PASSWORD_MAX_LENGTH: 20,
  PASSWORD_MIN_LENGTH: 8,
  isAuthServiceUnavailable: authMocks.isAuthServiceUnavailable,
  authClient: {
    requestPasswordReset: authMocks.requestPasswordReset,
    resetPassword: authMocks.resetPassword,
  },
  useAuth: () => ({
    loading: authMocks.loading,
    login: authMocks.login,
    twoFactorRequired: authMocks.twoFactorRequired,
    verifyTwoFactor: authMocks.verifyTwoFactor,
  }),
}));

vi.mock("@alphatrade/shared", async () => {
  const React = await import("react");
  return {
    AsyncButton: ({
      children,
      pending: _pending,
      pendingLabel: _pendingLabel,
      ...props
    }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
      pending?: boolean;
      pendingLabel?: string;
    }) => React.createElement("button", props, children),
    BrandLogo: () => React.createElement("span", null, "logo"),
    LanguageSwitcher: () => React.createElement("span", null, "language"),
    localizeErrorCode: (_language: string, code: string) =>
      code === "INVALID_CREDENTIALS" ? "localizedInvalidCredentials" : null,
    PasswordField: ({
      label,
      ...props
    }: React.InputHTMLAttributes<HTMLInputElement> & { label: React.ReactNode }) =>
      React.createElement("label", null, label, React.createElement("input", props)),
    useLanguage: () => ({ t: (key: string) => key }),
    useUpdateBlocker: () => undefined,
  };
});

describe("admin password recovery", () => {
  beforeEach(() => {
    authMocks.requestPasswordReset.mockReset();
    authMocks.resetPassword.mockReset();
    authMocks.login.mockReset();
    authMocks.verifyTwoFactor.mockReset();
    authMocks.twoFactorRequired = false;
    authMocks.loading = false;
    window.history.replaceState({}, "", "/");
  });

  it("renders labeled sign-in controls and reports authentication failures", async () => {
    authMocks.login.mockRejectedValue(new Error("Unable to sign in"));
    render(<LoginScreen />);

    expect(screen.getByRole("heading", { name: "welcomeBack" })).toBeTruthy();
    expect(screen.getByLabelText("businessEmail")).toBeTruthy();
    expect(screen.getByLabelText("password")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("businessEmail"), {
      target: { value: "admin@example.com" },
    });
    fireEvent.change(screen.getByLabelText("password"), { target: { value: "wrong-password" } });
    fireEvent.click(screen.getByRole("button", { name: "signInToPortal" }));

    await waitFor(() =>
      expect(authMocks.login).toHaveBeenCalledWith("admin@example.com", "wrong-password"),
    );
    expect((await screen.findByRole("alert")).textContent).toBe("invalidCredentials");
  });

  it("asks for the reset email and uses generic outage-safe messages", async () => {
    render(<LoginScreen />);
    fireEvent.click(screen.getByRole("button", { name: "forgotPassword" }));
    expect((await screen.findByRole("alert")).textContent).toBe("businessEmailRequired");
    expect(document.activeElement).toBe(screen.getByLabelText("businessEmail"));
    expect(authMocks.requestPasswordReset).not.toHaveBeenCalled();

    authMocks.login.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.change(screen.getByLabelText("businessEmail"), {
      target: { value: "admin@example.test" },
    });
    fireEvent.change(screen.getByLabelText("password"), { target: { value: "bad" } });
    fireEvent.click(screen.getByRole("button", { name: "signInToPortal" }));
    expect((await screen.findByRole("alert")).textContent).toBe("authServiceUnavailable");

    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "signInToPortal" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    authMocks.requestPasswordReset.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(screen.getByRole("button", { name: "forgotPassword" }));
    expect((await screen.findByRole("alert")).textContent).toBe("authServiceUnavailable");
  });

  it("reports reset-link responses safely and distinguishes a reset service outage", async () => {
    window.history.replaceState({}, "", "/reset-password?token=reset-token");
    authMocks.resetPassword.mockResolvedValueOnce({
      error: { message: "Private provider reset details" },
    });
    render(<ResetPasswordScreen />);
    fireEvent.change(screen.getByLabelText("newPassword"), {
      target: { value: "NewPassword12!" },
    });
    fireEvent.change(screen.getByLabelText("confirmPassword"), {
      target: { value: "NewPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "updatePassword" }));
    expect((await screen.findByRole("alert")).textContent).toBe("resetLinkInvalid");
    expect(screen.queryByText("Private provider reset details")).toBeNull();

    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "updatePassword" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    authMocks.resetPassword.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(screen.getByRole("button", { name: "updatePassword" }));
    expect((await screen.findByRole("alert")).textContent).toBe("authServiceUnavailable");
  });

  it("validates the authenticator challenge with a six-digit code", async () => {
    authMocks.twoFactorRequired = true;
    authMocks.verifyTwoFactor.mockResolvedValue(undefined);
    render(<LoginScreen />);

    const codeInput = screen.getByLabelText("authenticatorCode");
    expect(codeInput.getAttribute("inputmode")).toBe("numeric");
    fireEvent.change(codeInput, { target: { value: "12a3456" } });
    fireEvent.click(screen.getByRole("button", { name: "verifyAndContinue" }));

    await waitFor(() => expect(authMocks.verifyTwoFactor).toHaveBeenCalledWith("123456"));
  });

  afterEach(cleanup);

  it("requests a verified-email reset link from the admin login", async () => {
    authMocks.requestPasswordReset.mockResolvedValue({ data: { status: true }, error: null });
    render(<LoginScreen />);

    fireEvent.change(screen.getByLabelText("businessEmail"), {
      target: { value: "Admin@AlphaTradeCentre.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "forgotPassword" }));

    await waitFor(() =>
      expect(authMocks.requestPasswordReset).toHaveBeenCalledWith({
        email: "admin@alphatradecentre.com",
        redirectTo: `${window.location.origin}/reset-password`,
      }),
    );
    expect(await screen.findByText("passwordResetSentNotice")).toBeTruthy();
  });

  it("does not expose account lookup details when a reset request fails", async () => {
    authMocks.requestPasswordReset.mockResolvedValue({
      data: null,
      error: { message: "No account exists for this email" },
    });
    render(<LoginScreen />);
    fireEvent.change(screen.getByLabelText("businessEmail"), {
      target: { value: "unknown@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "forgotPassword" }));
    expect((await screen.findByRole("alert")).textContent).toBe("passwordResetRequestFailed");
    expect(screen.queryByText("No account exists for this email")).toBeNull();
  });

  it("consumes the email token and sets a new password", async () => {
    window.history.replaceState({}, "", "/reset-password?token=reset-token");
    authMocks.resetPassword.mockResolvedValue({ data: { status: true }, error: null });
    render(<ResetPasswordScreen />);

    fireEvent.change(screen.getByLabelText("newPassword"), {
      target: { value: "NewPassword12!" },
    });
    fireEvent.change(screen.getByLabelText("confirmPassword"), {
      target: { value: "NewPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "updatePassword" }));

    await waitFor(() =>
      expect(authMocks.resetPassword).toHaveBeenCalledWith({
        newPassword: "NewPassword12!",
        token: "reset-token",
      }),
    );
    expect(await screen.findByText("passwordChangedSuccess")).toBeTruthy();
  });

  it("keeps the reset request safe when the link token is missing or passwords differ", async () => {
    render(<ResetPasswordScreen />);
    fireEvent.change(screen.getByLabelText("newPassword"), {
      target: { value: "ReplacementPassword12!" },
    });
    fireEvent.change(screen.getByLabelText("confirmPassword"), {
      target: { value: "DifferentPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "updatePassword" }));
    expect(screen.getByRole("alert").textContent).toContain("resetLinkMissingToken");
    expect(authMocks.resetPassword).not.toHaveBeenCalled();

    window.history.replaceState({}, "", "/reset-password?token=reset-token");
    cleanup();
    render(<ResetPasswordScreen />);
    fireEvent.change(screen.getByLabelText("newPassword"), {
      target: { value: "ReplacementPassword12!" },
    });
    fireEvent.change(screen.getByLabelText("confirmPassword"), {
      target: { value: "DifferentPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "updatePassword" }));
    expect(screen.getByRole("alert").textContent).toContain("passwordsDoNotMatch");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText("confirmPassword")),
    );
  });
});

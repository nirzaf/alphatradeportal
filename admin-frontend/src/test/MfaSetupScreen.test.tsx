import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MfaSetupScreen from "@/components/auth/MfaSetupScreen";

const authMocks = vi.hoisted(() => ({
  enable: vi.fn(),
  verifyTotp: vi.fn(),
  refreshUser: vi.fn(),
  logout: vi.fn(),
  clearAccessToken: vi.fn(),
}));

vi.mock("react-qr-code", () => ({ default: () => <div aria-label="mfaQrLabel" /> }));
vi.mock("@alphatrade/shared/auth", () => ({
  authClient: { twoFactor: { enable: authMocks.enable, verifyTotp: authMocks.verifyTotp } },
  clearAccessToken: authMocks.clearAccessToken,
  useAuth: () => ({ refreshUser: authMocks.refreshUser, logout: authMocks.logout }),
}));
vi.mock("@alphatrade/shared", async () => {
  return {
    AsyncButton: ({
      children,
      pending: _pending,
      pendingLabel: _pendingLabel,
      ...props
    }: ButtonHTMLAttributes<HTMLButtonElement> & {
      pending?: boolean;
      pendingLabel?: string;
    }) => <button {...props}>{children}</button>,
    BrandLogo: () => <span>logo</span>,
    LanguageSwitcher: () => <span>language</span>,
    PasswordField: ({
      label,
      ...props
    }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) => (
      <label>
        {label}
        <input {...props} />
      </label>
    ),
    useLanguage: () => ({ t: (key: string) => key }),
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("admin MFA setup", () => {
  it("shows the extracted manual setup key and verifies the authenticator code", async () => {
    authMocks.enable.mockResolvedValue({
      data: { totpURI: "otpauth://totp/Alpha?secret=SAFEKEY", backupCodes: ["backup-one"] },
    });
    authMocks.verifyTotp.mockResolvedValue({ data: {}, error: null });
    render(<MfaSetupScreen />);

    fireEvent.change(screen.getByLabelText("currentPassword"), {
      target: { value: "CurrentPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "generateSetupCode" }));
    await screen.findByLabelText("mfaQrLabel");
    fireEvent.click(screen.getByRole("button", { name: "manualSetupKey" }));
    expect(screen.getByText(/SAFEKEY/)).toBeTruthy();
    expect(screen.getByText(/backup-one/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("authenticatorCode"), { target: { value: "12a3456" } });
    fireEvent.click(screen.getByRole("button", { name: "verifyAndContinue" }));
    await waitFor(() => expect(authMocks.verifyTotp).toHaveBeenCalledWith({ code: "123456" }));
    expect(authMocks.clearAccessToken).toHaveBeenCalledOnce();
    expect(authMocks.refreshUser).toHaveBeenCalledOnce();
  });

  it("renders a localized error when MFA setup is rejected", async () => {
    authMocks.enable.mockResolvedValue({ error: { message: "The password was rejected" } });
    render(<MfaSetupScreen />);
    fireEvent.change(screen.getByLabelText("currentPassword"), {
      target: { value: "CurrentPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "generateSetupCode" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The password was rejected");
  });
});

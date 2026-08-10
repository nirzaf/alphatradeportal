import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginScreen from "../components/auth/LoginScreen";

const authMocks = vi.hoisted(() => {
  class PhoneVerificationRequiredError extends Error {
    readonly phoneNumber: string;

    constructor(phoneNumber: string) {
      super("PHONE_NUMBER_NOT_VERIFIED");
      this.phoneNumber = phoneNumber;
    }
  }

  return {
    PhoneVerificationRequiredError,
    login: vi.fn(),
    refreshUser: vi.fn(),
    registerBuyer: vi.fn(),
  };
});

vi.mock("@alphatrade/shared", async () => {
  const React = await import("react");
  return {
    BrandLogo: () => React.createElement("span", null, "logo"),
    LanguageSwitcher: () => React.createElement("span", null, "language"),
    PasswordField: (props: React.InputHTMLAttributes<HTMLInputElement>) => React.createElement("input", props),
    useLanguage: () => ({
      t: (key: string, values?: Record<string, string | number>) => values
        ? key.replace(/\{(\w+)\}/g, (_match, name) => String(values[name] ?? ""))
        : key,
    }),
  };
});

vi.mock("@alphatrade/shared/auth", () => ({
  authClient: { requestPasswordReset: vi.fn() },
  isEmailIdentifier: (value: string) => value.includes("@"),
  normalizeSriLankanMobile: () => "+94771234567",
  PhoneVerificationRequiredError: authMocks.PhoneVerificationRequiredError,
  registerBuyer: authMocks.registerBuyer,
  requestPhonePasswordReset: vi.fn(),
  resetPasswordByPhone: vi.fn(),
  sendPhoneOtp: vi.fn(),
  useAuth: () => ({ login: authMocks.login, loading: false, refreshUser: authMocks.refreshUser }),
  verifyPhoneOtp: vi.fn(),
}));

function submitRegistration() {
  fireEvent.click(screen.getByRole("button", { name: "createBuyerAccount" }));
  fireEvent.change(screen.getByLabelText("contactName"), { target: { value: "Buyer One" } });
  fireEvent.change(screen.getByLabelText("mobileNumber"), { target: { value: "0771234567" } });
  fireEvent.change(screen.getByLabelText("optionalEmail"), { target: { value: "buyer@example.com" } });
  fireEvent.change(screen.getByLabelText("password"), { target: { value: "StrongPassword12!" } });
  fireEvent.click(screen.getByRole("button", { name: "sendVerificationCode" }));
}

describe("buyer duplicate registration", () => {
  beforeEach(() => {
    authMocks.login.mockReset();
    authMocks.refreshUser.mockReset();
    authMocks.registerBuyer.mockReset();
    const existingError = Object.assign(new Error("ACCOUNT_ALREADY_EXISTS"), {
      status: 409,
      code: "ACCOUNT_ALREADY_EXISTS",
    });
    authMocks.registerBuyer.mockRejectedValue(existingError);
  });

  afterEach(cleanup);

  it("authenticates an existing applicant with the supplied mobile and password", async () => {
    authMocks.login.mockResolvedValue(undefined);
    render(<LoginScreen />);

    submitRegistration();

    await waitFor(() => expect(authMocks.login).toHaveBeenCalledWith("0771234567", "StrongPassword12!"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("continues an unverified existing account into OTP verification", async () => {
    authMocks.login.mockRejectedValue(new authMocks.PhoneVerificationRequiredError("+94771234567"));
    render(<LoginScreen />);

    submitRegistration();

    expect(await screen.findByLabelText("verificationCode")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("otpSent");
  });

  it("shows a recovery-oriented message when existing credentials are invalid", async () => {
    authMocks.login.mockRejectedValue(new Error("Invalid password"));
    render(<LoginScreen />);

    submitRegistration();

    expect((await screen.findByRole("alert")).textContent).toBe("accountAlreadyExistsSignIn");
  });
});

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

  class SessionEstablishmentError extends Error {
    constructor() {
      super("SESSION_ESTABLISHMENT_FAILED");
    }
  }

  return {
    PhoneVerificationRequiredError,
    SessionEstablishmentError,
    login: vi.fn(),
    requestPasswordReset: vi.fn(),
    refreshUser: vi.fn(),
    registerBuyer: vi.fn(),
    sendPhoneOtp: vi.fn(),
    verifyPhoneOtp: vi.fn(),
    requestPhonePasswordReset: vi.fn(),
    resetPasswordByPhone: vi.fn(),
    isAuthServiceUnavailable: (cause: unknown) => cause instanceof TypeError,
    otpFeedback: (cause: unknown, operation: "send" | "verify") => ({
      key:
        operation === "verify" &&
        cause instanceof Error &&
        ["OTP_EXPIRED", "INVALID_OTP"].includes(cause.message)
          ? "otpInvalid"
          : operation === "send"
            ? "otpSendFailed"
            : "otpVerifyFailed",
      retryAfterSeconds: null,
    }),
  };
});

vi.mock("@alphatrade/shared", async () => {
  const React = await import("react");
  return {
    BrandLogo: () => React.createElement("span", null, "logo"),
    LanguageSwitcher: () => React.createElement("span", null, "language"),
    PasswordField: ({
      label,
      ...props
    }: React.InputHTMLAttributes<HTMLInputElement> & { label: React.ReactNode }) =>
      React.createElement("label", null, label, React.createElement("input", props)),
    useLanguage: () => ({
      t: (key: string, values?: Record<string, string | number>) => {
        const template = key === "otpSentTo" ? "otpSentTo:{destination}" : key;
        return values
          ? template.replace(/\{(\w+)\}/g, (_match, name) => String(values[name] ?? ""))
          : template;
      },
    }),
    useUpdateBlocker: () => undefined,
    localizeErrorCode: () => null,
  };
});

vi.mock("@alphatrade/shared/auth", () => ({
  authClient: { requestPasswordReset: authMocks.requestPasswordReset },
  PASSWORD_MAX_LENGTH: 20,
  PASSWORD_MIN_LENGTH: 8,
  isEmailIdentifier: (value: string) => value.includes("@"),
  normalizeSriLankanMobile: (value: string) =>
    value.startsWith("0") ? `+94${value.slice(1)}` : value,
  PhoneVerificationRequiredError: authMocks.PhoneVerificationRequiredError,
  SessionEstablishmentError: authMocks.SessionEstablishmentError,
  registerBuyer: authMocks.registerBuyer,
  requestPhonePasswordReset: authMocks.requestPhonePasswordReset,
  resetPasswordByPhone: authMocks.resetPasswordByPhone,
  sendPhoneOtp: authMocks.sendPhoneOtp,
  otpFeedback: authMocks.otpFeedback,
  isAuthServiceUnavailable: authMocks.isAuthServiceUnavailable,
  useAuth: () => ({ login: authMocks.login, loading: false, refreshUser: authMocks.refreshUser }),
  verifyPhoneOtp: authMocks.verifyPhoneOtp,
}));

function submitRegistration(name = "Test Buyer", business = "Test Shop") {
  fireEvent.click(screen.getByRole("button", { name: "createBuyerAccount" }));
  expect(screen.getByLabelText("signupYourName").hasAttribute("required")).toBe(true);
  expect(screen.getByLabelText("signupBusinessName").hasAttribute("required")).toBe(true);
  fireEvent.change(screen.getByLabelText("signupYourName"), { target: { value: name } });
  fireEvent.change(screen.getByLabelText("signupBusinessName"), { target: { value: business } });
  expect(document.querySelectorAll("form input")).toHaveLength(4);
  fireEvent.change(screen.getByLabelText("mobileNumber"), { target: { value: "0771234567" } });
  fireEvent.change(screen.getByLabelText("password"), { target: { value: "StrongPassword12!" } });
  fireEvent.click(screen.getByRole("button", { name: "continue" }));
}

describe("buyer phone verification", () => {
  beforeEach(() => {
    authMocks.login.mockReset();
    authMocks.requestPasswordReset.mockReset();
    authMocks.refreshUser.mockReset();
    authMocks.registerBuyer.mockReset();
    authMocks.sendPhoneOtp.mockReset();
    authMocks.verifyPhoneOtp.mockReset();
    authMocks.requestPhonePasswordReset.mockReset();
    authMocks.resetPasswordByPhone.mockReset();
  });

  afterEach(cleanup);

  it("uses combined credential feedback and separates a sign-in outage", async () => {
    render(<LoginScreen />);
    fireEvent.change(screen.getByLabelText("emailOrMobile"), {
      target: { value: "buyer@example.test" },
    });
    fireEvent.change(screen.getByLabelText("password"), { target: { value: "wrong-password" } });
    authMocks.login.mockRejectedValueOnce(new Error("INVALID_CREDENTIALS"));
    fireEvent.click(screen.getByRole("button", { name: "signInToPortal" }));
    expect((await screen.findByRole("alert")).textContent).toBe("invalidCredentials");
    expect(screen.queryByText("INVALID_CREDENTIALS")).toBeNull();

    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "signInToPortal" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    authMocks.login.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(screen.getByRole("button", { name: "signInToPortal" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("authServiceUnavailable"),
    );
  });

  it("shows actionable empty-identifier and invalid-phone feedback", async () => {
    render(<LoginScreen />);
    fireEvent.submit(document.querySelector("form")!);
    expect((await screen.findByRole("alert")).textContent).toBe("emailOrMobileRequired");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText("emailOrMobile")),
    );

    fireEvent.change(screen.getByLabelText("emailOrMobile"), { target: { value: "123" } });
    fireEvent.change(screen.getByLabelText("password"), { target: { value: "some-password" } });
    authMocks.login.mockRejectedValueOnce(new Error("INVALID_PHONE_NUMBER"));
    fireEvent.click(screen.getByRole("button", { name: "signInToPortal" }));
    expect((await screen.findByRole("alert")).textContent).toBe("invalidMobileNumber");
  });

  it("keeps Buyer email-reset responses generic for existing and unknown accounts", async () => {
    render(<LoginScreen />);
    fireEvent.click(screen.getByRole("button", { name: "forgotPassword" }));
    fireEvent.change(screen.getByLabelText("emailOrMobile"), {
      target: { value: "unknown@example.test" },
    });
    authMocks.requestPasswordReset.mockResolvedValueOnce({
      error: { message: "No account exists for this email" },
    });
    fireEvent.click(screen.getByRole("button", { name: "continue" }));
    expect((await screen.findByRole("alert")).textContent).toBe("passwordResetRequestFailed");
    expect(screen.queryByText("No account exists for this email")).toBeNull();

    authMocks.requestPasswordReset.mockResolvedValueOnce({ error: null });
    fireEvent.click(screen.getByRole("button", { name: "continue" }));
    expect((await screen.findByRole("status")).textContent).toBe("passwordResetSentNotice");
  });

  it("opens the OTP screen with a masked destination after registration", async () => {
    authMocks.registerBuyer.mockResolvedValue({
      otpRequired: true,
      maskedPhoneNumber: "+9477****67",
      expiresIn: 300,
    });
    render(<LoginScreen />);

    submitRegistration();

    expect(await screen.findByLabelText("verificationCode")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("otpSentTo:+9477****67");
    expect(screen.getByRole("button", { name: "newMobileNumber" })).toBeTruthy();
  });

  it.each([
    ["", "Shop"],
    ["   ", "Shop"],
    ["Jane", ""],
    ["Jane", "   "],
  ])("blocks signup with missing names (%s, %s)", (name, business) => {
    render(<LoginScreen />);
    submitRegistration(name, business);
    expect(authMocks.registerBuyer).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      name.trim() ? "businessNameRequired" : "contactNameRequired",
    );
  });

  it("passes trimmed names to onboarding only after successful verification", async () => {
    const verified = vi.fn();
    authMocks.registerBuyer.mockResolvedValue({ maskedPhoneNumber: "+9477****67" });
    render(<LoginScreen initialMode="register" onVerifiedSignup={verified} />);
    for (const [label, value] of [
      ["signupYourName", " Jane "],
      ["signupBusinessName", " Tea Shop "],
      ["mobileNumber", "0771234567"],
      ["password", "StrongPassword12!"],
    ] as const) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "continue" }));
    const otp = await screen.findByLabelText("verificationCode");
    expect(verified).not.toHaveBeenCalled();
    fireEvent.change(otp, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "verifyAndContinue" }));
    await waitFor(() =>
      expect(verified).toHaveBeenCalledExactlyOnceWith({
        phone: "+94771234567",
        contact_name: "Jane",
        business_name: "Tea Shop",
      }),
    );
  });

  it("keeps the OTP screen available after an invalid code", async () => {
    authMocks.registerBuyer.mockResolvedValue({
      otpRequired: true,
      maskedPhoneNumber: "+9477****67",
      expiresIn: 300,
    });
    authMocks.verifyPhoneOtp.mockRejectedValue(new Error("OTP_EXPIRED"));
    render(<LoginScreen />);
    submitRegistration();
    const otpInput = await screen.findByLabelText("verificationCode");
    fireEvent.change(otpInput, { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "verifyAndContinue" }));

    expect((await screen.findByRole("alert")).textContent).toBe("otpInvalid");
    expect(screen.getByLabelText("verificationCode")).toBeTruthy();
  });

  it("reports mandatory SMS delivery failure without opening OTP entry", async () => {
    authMocks.registerBuyer.mockRejectedValue(
      Object.assign(new Error("OTP_DELIVERY_UNAVAILABLE"), {
        status: 503,
        code: "OTP_DELIVERY_UNAVAILABLE",
      }),
    );
    render(<LoginScreen />);

    submitRegistration();

    expect((await screen.findByRole("alert")).textContent).toBe("otpDeliveryUnavailable");
    expect(screen.queryByLabelText("verificationCode")).toBeNull();
  });

  it("lets password recovery use another number and clears the previous code and passwords", async () => {
    render(<LoginScreen />);
    fireEvent.click(screen.getByRole("button", { name: "forgotPassword" }));
    fireEvent.change(screen.getByLabelText("emailOrMobile"), { target: { value: "0771234567" } });
    fireEvent.click(screen.getByRole("button", { name: "continue" }));
    fireEvent.change(await screen.findByLabelText("verificationCode"), {
      target: { value: "123456" },
    });
    fireEvent.change(screen.getByLabelText("newPassword"), { target: { value: "NewPassword12!" } });
    fireEvent.change(screen.getByLabelText("confirmPassword"), {
      target: { value: "NewPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "useAnotherMobileNumber" }));
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.change(screen.getByLabelText("emailOrMobile"), { target: { value: "0719876543" } });
    fireEvent.click(screen.getByRole("button", { name: "continue" }));
    const nextOtp = (await screen.findByLabelText("verificationCode")) as HTMLInputElement;
    expect(nextOtp.value).toBe("");
    expect((screen.getByLabelText("newPassword") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("confirmPassword") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("status").textContent).toBe("otpSentTo:+9471****43");
    expect(authMocks.requestPhonePasswordReset.mock.calls).toEqual([
      ["+94771234567"],
      ["+94719876543"],
    ]);
    expect(authMocks.resetPasswordByPhone).not.toHaveBeenCalled();
  });
});

describe("buyer duplicate registration", () => {
  beforeEach(() => {
    authMocks.login.mockReset();
    authMocks.refreshUser.mockReset();
    authMocks.registerBuyer.mockReset();
    authMocks.sendPhoneOtp.mockReset();
    authMocks.verifyPhoneOtp.mockReset();
    const existingError = Object.assign(new Error("ACCOUNT_ALREADY_EXISTS"), {
      status: 409,
      code: "ACCOUNT_ALREADY_EXISTS",
    });
    authMocks.registerBuyer.mockRejectedValue(existingError);
  });

  afterEach(cleanup);

  it("switches to explicit sign-in without authenticating the existing account", async () => {
    render(<LoginScreen />);

    submitRegistration();

    expect((await screen.findByRole("alert")).textContent).toBe("accountAlreadyExistsSignIn");
    expect(authMocks.login).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "signInToPortal" })).toBeTruthy();
    expect((screen.getByLabelText("emailOrMobile") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("password") as HTMLInputElement).value).toBe("");
  });

  it("only starts OTP verification after explicit sign-in for an unverified account", async () => {
    authMocks.login.mockRejectedValue(new authMocks.PhoneVerificationRequiredError("+94771234567"));
    render(<LoginScreen />);

    submitRegistration();

    expect((await screen.findByRole("alert")).textContent).toBe("accountAlreadyExistsSignIn");
    expect(authMocks.login).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("emailOrMobile"), { target: { value: "0771234567" } });
    fireEvent.change(screen.getByLabelText("password"), { target: { value: "StrongPassword12!" } });
    fireEvent.click(screen.getByRole("button", { name: "signInToPortal" }));

    expect(await screen.findByLabelText("verificationCode")).toBeTruthy();
    expect(authMocks.login).toHaveBeenCalledWith("0771234567", "StrongPassword12!");
    expect(authMocks.sendPhoneOtp).toHaveBeenCalledWith("+94771234567");
    expect(screen.getByRole("status").textContent).toBe("otpSentTo:+9477****67");
  });

  it("shows a recovery-oriented message when existing credentials are invalid", async () => {
    authMocks.login.mockRejectedValue(new Error("Invalid password"));
    render(<LoginScreen />);

    submitRegistration();

    expect((await screen.findByRole("alert")).textContent).toBe("accountAlreadyExistsSignIn");
    fireEvent.change(screen.getByLabelText("emailOrMobile"), { target: { value: "0771234567" } });
    fireEvent.change(screen.getByLabelText("password"), { target: { value: "WrongPassword12!" } });
    fireEvent.click(screen.getByRole("button", { name: "signInToPortal" }));

    expect((await screen.findByRole("alert")).textContent).toBe("accountAlreadyExistsSignIn");
    expect(authMocks.login).toHaveBeenCalledWith("0771234567", "WrongPassword12!");
  });

  it("shows the session-establishment error after a successful login loses its session", async () => {
    authMocks.login.mockRejectedValue(new authMocks.SessionEstablishmentError());
    render(<LoginScreen />);

    fireEvent.change(screen.getByLabelText("emailOrMobile"), { target: { value: "0771234567" } });
    fireEvent.change(screen.getByLabelText("password"), { target: { value: "StrongPassword12!" } });
    fireEvent.click(screen.getByRole("button", { name: "signInToPortal" }));

    expect((await screen.findByRole("alert")).textContent).toBe("sessionEstablishmentFailed");
  });
});

describe("referral paths", () => {
  it("only forwards a canonical product to recovery and login", async () => {
    const { buyerProductIntent, productReturnPath } = await import("../productIntent");
    for (const query of [
      "product=1&product=2",
      "product=-1",
      "product=0",
      "product=4.2",
      "product=+1",
      "product=01",
      "product=0x10",
      "product=1e3",
      "product=9007199254740993",
      "product=//example.test",
    ]) {
      expect(buyerProductIntent(new URLSearchParams(query))).toBeNull();
    }
    window.history.replaceState(
      {},
      "",
      "/?product=533&next=https://example.invalid&source=facebook&token=fixture",
    );
    expect(productReturnPath(true)).toBe("/reset-password?product=533&source=facebook");
    expect(productReturnPath()).toBe("/?auth=login&product=533&source=facebook");
    window.history.replaceState({}, "", "/");
  });
});

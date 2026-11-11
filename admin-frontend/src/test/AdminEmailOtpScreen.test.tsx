import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";

const mocks = vi.hoisted(() => ({
  requestAdminOtp: vi.fn(),
  verifyAdminOtp: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
  otpFeedback: (cause: unknown, operation: "send" | "verify", requiresSession: boolean) => {
    const error = cause as { status?: number; retryAfterSeconds?: number | null };
    return {
      key:
        requiresSession && error.status === 401
          ? "authOtpSessionExpired"
          : error.status === 429
            ? "otpRateLimited"
            : operation === "verify" && [403, 422].includes(error.status ?? 0)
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
  useAuth: () => mocks,
}));

import AdminEmailOtpScreen from "@/components/auth/AdminEmailOtpScreen";

describe("AdminEmailOtpScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requestAdminOtp.mockResolvedValue({ expiresIn: 300, resendAfterSeconds: 60 });
    const localStorage = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
      key: vi.fn(() => null),
      length: 0,
    };
    Object.defineProperty(window, "localStorage", { value: localStorage, configurable: true });
  });

  afterEach(() => cleanup());

  it("automatically sends the OTP and opens the code input screen", async () => {
    render(
      <LanguageProvider>
        <AdminEmailOtpScreen email="admin@example.test" />
      </LanguageProvider>,
    );

    await waitFor(() => expect(mocks.requestAdminOtp).toHaveBeenCalledOnce());
    expect(screen.getByRole("heading", { name: "Check your email" })).toBeTruthy();
    expect(screen.getByLabelText("Verification code")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send verification code" })).toBeNull();
  });

  it("clears the previous code when a resend is accepted", async () => {
    mocks.requestAdminOtp.mockResolvedValue({ expiresIn: 300, resendAfterSeconds: 0 });
    render(
      <LanguageProvider>
        <AdminEmailOtpScreen email="admin@example.test" />
      </LanguageProvider>,
    );
    const code = await screen.findByLabelText("Verification code");
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    await waitFor(() => expect(mocks.requestAdminOtp).toHaveBeenCalledTimes(2));
    expect((code as HTMLInputElement).value).toBe("");
  });

  it("shows localized throttle feedback without exposing server text", async () => {
    mocks.requestAdminOtp.mockRejectedValueOnce(
      new RequestError("internal throttle detail", 429, null, null, null, 9),
    );
    render(
      <LanguageProvider>
        <AdminEmailOtpScreen email="admin@example.test" />
      </LanguageProvider>,
    );
    expect((await screen.findByRole("alert")).textContent ?? "").toContain(
      "Too many code requests",
    );
    expect(screen.queryByText("internal throttle detail")).toBeNull();
    expect(await screen.findByRole("button", { name: "Resend in 9s" })).toBeTruthy();
  });

  it("maps expired verification sessions to the existing logout flow", async () => {
    mocks.verifyAdminOtp.mockRejectedValueOnce(new RequestError("Unauthorized", 401));
    render(
      <LanguageProvider>
        <AdminEmailOtpScreen email="admin@example.test" />
      </LanguageProvider>,
    );
    const code = await screen.findByLabelText("Verification code");
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.submit(code.closest("form")!);
    expect((await screen.findByRole("alert")).textContent ?? "").toContain(
      "verification session expired",
    );
    await waitFor(() => expect(mocks.logout).toHaveBeenCalledOnce());
  });
});

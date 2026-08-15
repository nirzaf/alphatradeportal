import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";

const mocks = vi.hoisted(() => ({
  requestAdminOtp: vi.fn(),
  verifyAdminOtp: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@alphatrade/shared/auth", () => ({
  useAuth: () => mocks,
}));

import AdminEmailOtpScreen from "@/components/auth/AdminEmailOtpScreen";

describe("AdminEmailOtpScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requestAdminOtp.mockResolvedValue(undefined);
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
});

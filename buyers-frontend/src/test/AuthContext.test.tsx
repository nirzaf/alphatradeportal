import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, PhoneVerificationRequiredError, useAuth } from "../../../packages/shared/src/contexts/AuthContext";

const authMocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  signInEmail: vi.fn(),
  signInPhone: vi.fn(),
}));

vi.mock("../../../packages/shared/src/auth/auth-client", () => ({
  authClient: {
    getSession: authMocks.getSession,
    signIn: {
      email: authMocks.signInEmail,
      phoneNumber: authMocks.signInPhone,
    },
  },
  requestAdminOtp: vi.fn(),
  requestSuperAdminOtp: vi.fn(),
  verifyAdminOtp: vi.fn(),
  verifySuperAdminOtp: vi.fn(),
}));

vi.mock("../../../packages/shared/src/api/auth", () => ({ getMe: vi.fn() }));

vi.mock("../../../packages/shared/src/auth/token-manager", () => ({
  clearAccessToken: vi.fn(),
  getAccessToken: vi.fn(),
  getAccessTokenClaims: vi.fn(() => ({})),
}));

function LoginHarness() {
  const { loading, login } = useAuth();
  return (
    <>
      <output aria-label="loading-state">{String(loading)}</output>
      <button
        type="button"
        onClick={() => void login("0772049123", "StrongPassword12!").catch(error => {
          const message = error instanceof PhoneVerificationRequiredError ? error.message : "unexpected";
          document.body.dataset.loginError = message;
        })}
      >
        Sign in
      </button>
    </>
  );
}

describe("AuthProvider mobile login", () => {
  beforeEach(() => {
    authMocks.getSession.mockReset();
    authMocks.signInEmail.mockReset();
    authMocks.signInPhone.mockReset();
    authMocks.getSession.mockResolvedValue({ data: null });
    delete document.body.dataset.loginError;
  });

  afterEach(cleanup);

  it("keeps the login screen mounted while an unverified-phone response is pending", async () => {
    let resolveSignIn: (result: unknown) => void = () => undefined;
    authMocks.signInPhone.mockReturnValue(new Promise(resolve => {
      resolveSignIn = resolve;
    }));
    render(<AuthProvider><LoginHarness /></AuthProvider>);

    await waitFor(() => expect(screen.getByLabelText("loading-state").textContent).toBe("false"));
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(screen.getByLabelText("loading-state").textContent).toBe("false");
    await act(async () => resolveSignIn({
      error: { code: "PHONE_NUMBER_NOT_VERIFIED", message: "Phone number is not verified" },
    }));
    await waitFor(() => expect(document.body.dataset.loginError).toBe("PHONE_NUMBER_NOT_VERIFIED"));
  });
});

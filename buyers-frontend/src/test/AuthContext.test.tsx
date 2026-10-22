import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthProvider,
  PhoneVerificationRequiredError,
  SessionEstablishmentError,
  useAuth,
} from "../../../packages/shared/src/contexts/AuthContext";
import QueryProvider from "../../../packages/shared/src/query/QueryProvider";

const authMocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  signInEmail: vi.fn(),
  signInPhone: vi.fn(),
  signOut: vi.fn(),
}));

const tokenMocks = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
  getAccessTokenClaims: vi.fn(() => ({})),
  establishAccessTokenPrincipal: vi.fn(() => true),
  isAccessTokenPrincipalTransitionPending: vi.fn(() => false),
}));

vi.mock("../../../packages/shared/src/auth/auth-client", () => ({
  authClient: {
    getSession: authMocks.getSession,
    signIn: {
      email: authMocks.signInEmail,
      phoneNumber: authMocks.signInPhone,
    },
    signOut: authMocks.signOut,
  },
  getLastAuthResponseMetadata: vi.fn(() => null),
  requestAdminOtp: vi.fn(),
  requestSuperAdminOtp: vi.fn(),
  verifyAdminOtp: vi.fn(),
  verifySuperAdminOtp: vi.fn(),
}));

const apiMocks = vi.hoisted(() => ({ getMe: vi.fn() }));

vi.mock("../../../packages/shared/src/api/auth", () => ({ getMe: apiMocks.getMe }));

vi.mock("../../../packages/shared/src/auth/token-manager", () => ({
  clearAccessToken: vi.fn(),
  clearEstablishedAccessTokenPrincipal: vi.fn(),
  establishAccessTokenPrincipal: tokenMocks.establishAccessTokenPrincipal,
  getAccessToken: tokenMocks.getAccessToken,
  getAccessTokenClaims: tokenMocks.getAccessTokenClaims,
  isAccessTokenPrincipalTransitionPending: tokenMocks.isAccessTokenPrincipalTransitionPending,
  resetAccessTokenPrincipalState: vi.fn(),
  setAccessToken: vi.fn(),
  subscribeToAccessTokenPrincipalChange: vi.fn(() => () => undefined),
}));

function LoginHarness() {
  const { loading, login } = useAuth();
  return (
    <>
      <output aria-label="loading-state">{String(loading)}</output>
      <button
        type="button"
        onClick={() =>
          void login("0772049123", "StrongPassword12!").catch((error) => {
            const message =
              error instanceof PhoneVerificationRequiredError ||
              error instanceof SessionEstablishmentError
                ? error.message
                : "unexpected";
            document.body.dataset.loginError = message;
          })
        }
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
    authMocks.signOut.mockReset().mockResolvedValue({ data: null, error: null });
    apiMocks.getMe.mockReset();
    tokenMocks.getAccessToken.mockReset();
    tokenMocks.getAccessTokenClaims.mockReset();
    tokenMocks.getAccessTokenClaims.mockReturnValue({});
    tokenMocks.establishAccessTokenPrincipal.mockReset().mockReturnValue(true);
    tokenMocks.isAccessTokenPrincipalTransitionPending.mockReset().mockReturnValue(false);
    authMocks.getSession.mockResolvedValue({ data: null });
    delete document.body.dataset.loginError;
  });

  afterEach(cleanup);

  it("keeps the login screen mounted while an unverified-phone response is pending", async () => {
    let resolveSignIn: (result: unknown) => void = () => undefined;
    authMocks.signInPhone.mockReturnValue(
      new Promise((resolve) => {
        resolveSignIn = resolve;
      }),
    );
    render(
      <QueryProvider>
        <AuthProvider>
          <LoginHarness />
        </AuthProvider>
      </QueryProvider>,
    );

    await waitFor(() => expect(screen.getByLabelText("loading-state").textContent).toBe("false"));
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(screen.getByLabelText("loading-state").textContent).toBe("false");
    await act(async () =>
      resolveSignIn({
        error: { code: "PHONE_NUMBER_NOT_VERIFIED", message: "Phone number is not verified" },
      }),
    );
    await waitFor(() => expect(document.body.dataset.loginError).toBe("PHONE_NUMBER_NOT_VERIFIED"));
  });

  it("reports an explicit error when sign-in succeeds but the session is immediately missing", async () => {
    authMocks.signInPhone.mockResolvedValue({
      data: { token: "header.payload.signature" },
      error: null,
    });
    authMocks.getSession
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: null });

    render(
      <QueryProvider>
        <AuthProvider>
          <LoginHarness />
        </AuthProvider>
      </QueryProvider>,
    );
    await waitFor(() => expect(screen.getByLabelText("loading-state").textContent).toBe("false"));
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() =>
      expect(document.body.dataset.loginError).toBe("SESSION_ESTABLISHMENT_FAILED"),
    );
    expect(authMocks.getSession).toHaveBeenCalledTimes(2);
  });

  it("reports the same explicit error when the JWT exchange is missing", async () => {
    authMocks.signInPhone.mockResolvedValue({
      data: { token: "header.payload.signature" },
      error: null,
    });
    authMocks.getSession.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({
      data: { user: { id: "user-1", email: "buyer@example.com", name: "Buyer" } },
    });
    tokenMocks.getAccessToken.mockResolvedValue(null);

    render(
      <QueryProvider>
        <AuthProvider>
          <LoginHarness />
        </AuthProvider>
      </QueryProvider>,
    );
    await waitFor(() => expect(screen.getByLabelText("loading-state").textContent).toBe("false"));
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() =>
      expect(document.body.dataset.loginError).toBe("SESSION_ESTABLISHMENT_FAILED"),
    );
  });

  it("authenticates after a successful sign-in session round trip", async () => {
    authMocks.signInPhone.mockResolvedValue({
      data: { token: "header.payload.signature" },
      error: null,
    });
    authMocks.getSession.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({
      data: { user: { id: "user-1", email: "buyer@example.com", name: "Buyer" } },
    });
    tokenMocks.getAccessToken.mockResolvedValue("header.payload.signature");
    apiMocks.getMe.mockResolvedValue({
      id: 1,
      email: "buyer@example.com",
      name: "Buyer",
      business_name: "Buyer Co",
      contact_name: "Buyer",
      phone: "+94772049123",
      phone_verified: true,
      email_verified: true,
      district: null,
      business_type: null,
      role: "buyer",
      status: "active",
      language_preference: "en",
    });

    render(
      <QueryProvider>
        <AuthProvider>
          <LoginHarness />
        </AuthProvider>
      </QueryProvider>,
    );
    await waitFor(() => expect(screen.getByLabelText("loading-state").textContent).toBe("false"));
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(apiMocks.getMe).toHaveBeenCalled());
    expect(document.body.dataset.loginError).toBeUndefined();
  });
});

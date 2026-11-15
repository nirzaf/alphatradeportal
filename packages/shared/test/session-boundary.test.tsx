import { clearLogoutIntent, hasLogoutIntent } from "../src/auth/logout-intent";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authMocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  signOut: vi.fn(),
  signInEmail: vi.fn(),
  verifyAdminOtp: vi.fn(),
  verifySuperAdminOtp: vi.fn(),
}));
const apiMocks = vi.hoisted(() => ({ getMe: vi.fn(), getOnboardingStatus: vi.fn() }));
const tokenMocks = vi.hoisted(() => ({
  clearAccessToken: vi.fn(),
  clearEstablishedAccessTokenPrincipal: vi.fn(),
  establishAccessTokenPrincipal: vi.fn(() => true),
  getAccessToken: vi.fn(),
  getAccessTokenClaims: vi.fn(() => ({})),
  isAccessTokenPrincipalTransitionPending: vi.fn(() => false),
  resetAccessTokenPrincipalState: vi.fn(),
  setAccessToken: vi.fn(),
  subscribeToAccessTokenPrincipalChange: vi.fn(),
  principalChangeHandler: null as null | (() => void),
}));

vi.mock("../src/auth/auth-client", () => ({
  authClient: {
    getSession: authMocks.getSession,
    signOut: authMocks.signOut,
    signIn: { email: authMocks.signInEmail, phoneNumber: authMocks.signInEmail },
  },
  getLastAuthResponseMetadata: vi.fn(() => null),
  requestAdminOtp: vi.fn(),
  requestSuperAdminOtp: vi.fn(),
  verifyAdminOtp: authMocks.verifyAdminOtp,
  verifySuperAdminOtp: authMocks.verifySuperAdminOtp,
}));
vi.mock("../src/api/auth", () => ({
  getMe: apiMocks.getMe,
  getOnboardingStatus: apiMocks.getOnboardingStatus,
}));
vi.mock("../src/auth/token-manager", () => tokenMocks);

import { AuthProvider, SessionEstablishmentError, useAuth } from "../src/contexts/AuthContext";
import { RequestError } from "../src/api/client";
import { createAppQueryClient } from "../src/query/QueryProvider";
import { resetSessionQueryCache } from "../src/query/session-cache";

const buyer = {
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
  role: "buyer" as const,
  status: "active" as const,
  language_preference: "en" as const,
};

const superAdmin = {
  ...buyer,
  id: 2,
  email: "super-admin@example.com",
  role: "super_admin" as const,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

let activeQueryClient: QueryClient | undefined;
let refreshIdentity: ((options?: { requireSession?: boolean }) => Promise<void>) | undefined;

function QueryClientCapture() {
  activeQueryClient = useQueryClient();
  return null;
}

function BoundaryHarness() {
  const auth = useAuth();
  const {
    user,
    logout,
    logoutUnconfirmed,
    login,
    verifySuperAdminOtp,
    authReadState,
    refreshUser,
  } = auth;
  refreshIdentity = refreshUser;

  return (
    <>
      <output aria-label="current-user">{user?.email ?? "signed-out"}</output>
      <output aria-label="remote-signout">{logoutUnconfirmed ? "unconfirmed" : "confirmed"}</output>
      <button onClick={() => void login("buyer@example.com", "password")}>Explicit login</button>
      <output aria-label="user-status">{user?.status ?? "none"}</output>
      <output aria-label="auth-read-state">{authReadState}</output>
      <button type="button" onClick={() => void refreshUser()}>
        Retry identity
      </button>
      <button
        type="button"
        onClick={() =>
          void logout().catch(() => {
            document.body.dataset.logoutError = "rejected";
          })
        }
      >
        Logout
      </button>
      <button type="button" onClick={() => void verifySuperAdminOtp("123456")}>
        Elevate
      </button>
    </>
  );
}

function renderBoundary(queryClient = createAppQueryClient()) {
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <QueryClientCapture />
        <BoundaryHarness />
      </AuthProvider>
    </QueryClientProvider>,
  );
}

describe("authenticated session boundary", () => {
  beforeEach(() => {
    clearLogoutIntent();
    sessionStorage.clear();
    authMocks.signInEmail.mockReset().mockResolvedValue({ data: {}, error: null });
    authMocks.getSession.mockReset();
    authMocks.signOut.mockReset().mockResolvedValue({ data: null, error: null });
    authMocks.verifyAdminOtp.mockReset().mockResolvedValue(undefined);
    authMocks.verifySuperAdminOtp.mockReset().mockResolvedValue(undefined);
    apiMocks.getMe.mockReset().mockResolvedValue(buyer);
    apiMocks.getOnboardingStatus.mockReset();
    tokenMocks.clearAccessToken.mockReset();
    tokenMocks.clearEstablishedAccessTokenPrincipal.mockReset();
    tokenMocks.establishAccessTokenPrincipal.mockReset().mockReturnValue(true);
    tokenMocks.getAccessToken.mockReset().mockResolvedValue("header.payload.signature");
    tokenMocks.getAccessTokenClaims.mockReset().mockReturnValue({});
    tokenMocks.isAccessTokenPrincipalTransitionPending.mockReset().mockReturnValue(false);
    tokenMocks.resetAccessTokenPrincipalState.mockReset();
    tokenMocks.setAccessToken.mockReset();
    tokenMocks.principalChangeHandler = null;
    tokenMocks.subscribeToAccessTokenPrincipalChange.mockReset().mockImplementation((handler) => {
      tokenMocks.principalChangeHandler = handler;
      return () => {
        tokenMocks.principalChangeHandler = null;
      };
    });
    activeQueryClient = undefined;
    authMocks.getSession.mockResolvedValue({
      data: { user: { email: buyer.email, name: buyer.name } },
    });
    delete document.body.dataset.logoutError;
  });

  afterEach(() => {
    clearLogoutIntent();
    sessionStorage.clear();
    cleanup();
    refreshIdentity = undefined;
    document.body.removeAttribute("data-logout-error");
    activeQueryClient = undefined;
  });

  it("cancels and clears a session query cache even when sign-out fails", async () => {
    authMocks.signOut.mockRejectedValue(new Error("temporary auth outage"));
    renderBoundary();

    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
    );
    expect(activeQueryClient).toBeDefined();
    activeQueryClient?.setQueryData(["private-data"], "secret");

    fireEvent.click(screen.getByRole("button", { name: "Logout" }));

    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe("signed-out"),
    );
    expect(activeQueryClient?.getQueryData(["private-data"])).toBeUndefined();
    expect(document.body.dataset.logoutError).toBeUndefined();
    expect(tokenMocks.clearAccessToken).toHaveBeenCalled();
  });

  it("keeps a transient identity-read failure recoverable without showing a signed-out state", async () => {
    apiMocks.getMe.mockRejectedValueOnce(new RequestError("Service unavailable", 503));
    renderBoundary();

    await waitFor(() =>
      expect(screen.getByLabelText("auth-read-state").textContent).toBe("unavailable"),
    );
    expect(screen.getByLabelText("current-user").textContent).toBe("signed-out");
    expect(tokenMocks.clearAccessToken).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Retry identity" }));
    await waitFor(() => expect(screen.getByLabelText("auth-read-state").textContent).toBe("ready"));
    expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email);
  });

  it("does not let an older identity-read failure overwrite a newer success", async () => {
    const nextBuyer = { ...buyer, id: 2, email: "buyer-b@example.com", name: "Buyer B" };
    renderBoundary();
    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
    );

    const olderRead = deferred<typeof buyer>();
    const newerRead = deferred<typeof buyer>();
    apiMocks.getMe
      .mockReset()
      .mockImplementationOnce(() => olderRead.promise)
      .mockImplementationOnce(() => newerRead.promise);
    let olderRequest!: Promise<void>;
    let newerRequest!: Promise<void>;
    act(() => {
      olderRequest = refreshIdentity!();
    });
    await waitFor(() => expect(apiMocks.getMe).toHaveBeenCalledTimes(1));
    act(() => {
      newerRequest = refreshIdentity!();
    });
    await waitFor(() => expect(apiMocks.getMe).toHaveBeenCalledTimes(2));

    await act(async () => {
      newerRead.resolve(nextBuyer);
      await newerRequest;
    });
    await act(async () => {
      olderRead.reject(new RequestError("Old identity read failed", 503));
      await olderRequest;
    });

    expect(screen.getByLabelText("current-user").textContent).toBe(nextBuyer.email);
    expect(screen.getByLabelText("auth-read-state").textContent).toBe("ready");
  });

  it("does not let a missing-session response clear a newer identity", async () => {
    const queryClient = createAppQueryClient();
    const cancellation = deferred<void>();
    vi.spyOn(queryClient, "cancelQueries").mockReturnValue(cancellation.promise);
    const nextBuyer = { ...buyer, id: 2, email: "buyer-b@example.com", name: "Buyer B" };
    renderBoundary(queryClient);
    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
    );

    authMocks.getSession.mockResolvedValueOnce({ data: { user: null } });
    let olderRequest!: Promise<void>;
    act(() => {
      olderRequest = refreshIdentity!();
    });
    await waitFor(() => expect(queryClient.cancelQueries).toHaveBeenCalledOnce());

    apiMocks.getMe.mockResolvedValueOnce(nextBuyer);
    let newerRequest!: Promise<void>;
    act(() => {
      newerRequest = refreshIdentity!();
    });
    await act(async () => newerRequest);
    await act(async () => {
      cancellation.resolve();
      await olderRequest;
    });

    expect(screen.getByLabelText("current-user").textContent).toBe(nextBuyer.email);
  });

  it.each([401, 503])(
    "requires an established session after a %s profile failure",
    async (status) => {
      renderBoundary();
      await waitFor(() =>
        expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
      );
      apiMocks.getMe.mockRejectedValueOnce(new RequestError("Profile read failed", status));

      await expect(refreshIdentity!({ requireSession: true })).rejects.toBeInstanceOf(
        SessionEstablishmentError,
      );
    },
  );

  it.each([401, 503])(
    "does not let a superseded %s login failure clear the new identity",
    async (status) => {
      const queryClient = createAppQueryClient();
      const cancellation = deferred<void>();
      vi.spyOn(queryClient, "cancelQueries").mockReturnValue(cancellation.promise);
      const nextBuyer = { ...buyer, id: 2, email: "buyer-b@example.com", name: "Buyer B" };
      renderBoundary(queryClient);
      await waitFor(() =>
        expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
      );
      apiMocks.getMe.mockRejectedValueOnce(new RequestError("Profile read failed", status));

      let olderRequest!: Promise<void>;
      act(() => {
        olderRequest = refreshIdentity!({ requireSession: true });
      });
      await waitFor(() => expect(queryClient.cancelQueries).toHaveBeenCalledOnce());

      apiMocks.getMe.mockResolvedValueOnce(nextBuyer);
      let newerRequest!: Promise<void>;
      act(() => {
        newerRequest = refreshIdentity!();
      });
      await act(async () => newerRequest);
      await act(async () => {
        cancellation.resolve();
        await olderRequest;
      });

      expect(screen.getByLabelText("current-user").textContent).toBe(nextBuyer.email);
    },
  );

  it("keeps a newer identity when a transient failure finishes cache cleanup late", async () => {
    const queryClient = createAppQueryClient();
    const cancellation = deferred<void>();
    vi.spyOn(queryClient, "cancelQueries").mockReturnValue(cancellation.promise);
    const nextBuyer = { ...buyer, id: 2, email: "buyer-b@example.com", name: "Buyer B" };
    renderBoundary(queryClient);
    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
    );
    apiMocks.getMe.mockRejectedValueOnce(new RequestError("Profile read failed", 503));

    let olderRequest!: Promise<void>;
    act(() => {
      olderRequest = refreshIdentity!();
    });
    await waitFor(() => expect(queryClient.cancelQueries).toHaveBeenCalledOnce());

    apiMocks.getMe.mockResolvedValueOnce(nextBuyer);
    let newerRequest!: Promise<void>;
    act(() => {
      newerRequest = refreshIdentity!();
    });
    await act(async () => newerRequest);
    await act(async () => {
      cancellation.resolve();
      await olderRequest;
    });

    expect(screen.getByLabelText("current-user").textContent).toBe(nextBuyer.email);
    expect(screen.getByLabelText("auth-read-state").textContent).toBe("ready");
  });

  it("marks the initial identity unavailable if session cleanup fails", async () => {
    const queryClient = createAppQueryClient();
    vi.spyOn(queryClient, "cancelQueries").mockRejectedValueOnce(new Error("cache cleanup failed"));
    authMocks.getSession.mockResolvedValueOnce({ data: { user: null } });
    renderBoundary(queryClient);

    await waitFor(() =>
      expect(screen.getByLabelText("auth-read-state").textContent).toBe("unavailable"),
    );
    expect(screen.getByLabelText("current-user").textContent).toBe("signed-out");
  });

  it("ignores initial identity completion after the provider unmounts", async () => {
    const identityRead = deferred<typeof buyer>();
    apiMocks.getMe.mockReturnValueOnce(identityRead.promise);
    const view = renderBoundary();
    await waitFor(() => expect(apiMocks.getMe).toHaveBeenCalledOnce());

    view.unmount();
    await act(async () => {
      identityRead.resolve(buyer);
      await identityRead.promise;
    });

    expect(tokenMocks.establishAccessTokenPrincipal).not.toHaveBeenCalled();
  });

  it("does not turn an unrelated profile denial into a synthetic Buyer", async () => {
    apiMocks.getMe.mockRejectedValueOnce(new RequestError("Forbidden", 403, "ROLE_DENIED"));
    renderBoundary();

    await waitFor(() =>
      expect(screen.getByLabelText("auth-read-state").textContent).toBe("denied"),
    );
    expect(screen.getByLabelText("current-user").textContent).toBe("signed-out");
  });

  it("allows verified mobile Buyer onboarding when an optional email is present", async () => {
    const phoneSessionUser = {
      name: "Phone Buyer",
      email: "phone-buyer@example.com",
      emailVerified: false,
      phoneNumber: "+94772049123",
      phoneNumberVerified: true,
    };
    authMocks.getSession.mockResolvedValueOnce({ data: { user: phoneSessionUser } });
    apiMocks.getMe.mockRejectedValueOnce(
      new RequestError("Profile required", 403, "PORTAL_PROFILE_REQUIRED"),
    );
    apiMocks.getOnboardingStatus.mockResolvedValueOnce({
      status: "profile_required",
      profile_required: true,
      status_reason: null,
      status_changed_at: null,
    });
    renderBoundary();

    await waitFor(() =>
      expect(screen.getByLabelText("user-status").textContent).toBe("profile_required"),
    );
    expect(screen.getByLabelText("auth-read-state").textContent).toBe("ready");
    expect(screen.getByLabelText("current-user").textContent).toBe("phone-buyer@example.com");
    expect(apiMocks.getOnboardingStatus).toHaveBeenCalledOnce();
  });

  it("does not synthesize a Buyer when onboarding status says no profile is required", async () => {
    const phoneSessionUser = {
      name: "Phone Buyer",
      email: "phone-buyer@example.com",
      emailVerified: false,
      phoneNumber: "+94772049123",
      phoneNumberVerified: true,
    };
    authMocks.getSession.mockResolvedValueOnce({ data: { user: phoneSessionUser } });
    apiMocks.getMe.mockRejectedValueOnce(
      new RequestError("Profile required", 403, "PORTAL_PROFILE_REQUIRED"),
    );
    apiMocks.getOnboardingStatus.mockResolvedValueOnce({
      status: "active",
      profile_required: false,
      status_reason: null,
      status_changed_at: null,
    });
    renderBoundary();

    await waitFor(() =>
      expect(screen.getByLabelText("auth-read-state").textContent).toBe("denied"),
    );
    expect(screen.getByLabelText("current-user").textContent).toBe("signed-out");
  });

  it("clears old-principal state and rehydrates the new account after a token identity change", async () => {
    const nextBuyer = { ...buyer, id: 2, email: "buyer-b@example.com", name: "Buyer B" };
    renderBoundary();
    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
    );
    activeQueryClient?.setQueryData(["private-data"], "buyer A data");
    const oldIdentityRead = deferred<typeof buyer>();
    apiMocks.getMe.mockImplementationOnce(() => oldIdentityRead.promise);
    let staleRequest!: Promise<void>;
    act(() => {
      staleRequest = refreshIdentity!();
    });
    await waitFor(() => expect(apiMocks.getMe).toHaveBeenCalledTimes(2));
    authMocks.getSession.mockResolvedValueOnce({
      data: { user: { email: nextBuyer.email, name: nextBuyer.name } },
    });
    apiMocks.getMe.mockResolvedValueOnce(nextBuyer);
    tokenMocks.isAccessTokenPrincipalTransitionPending.mockReturnValue(true);

    act(() => tokenMocks.principalChangeHandler?.());

    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe(nextBuyer.email),
    );
    expect(activeQueryClient?.getQueryData(["private-data"])).toBeUndefined();
    expect(tokenMocks.clearEstablishedAccessTokenPrincipal).toHaveBeenCalledOnce();
    expect(tokenMocks.getAccessToken).toHaveBeenLastCalledWith(true, true);
    expect(apiMocks.getMe).toHaveBeenLastCalledWith(true);
    await act(async () => {
      oldIdentityRead.resolve(buyer);
      await staleRequest;
    });
    expect(screen.getByLabelText("current-user").textContent).toBe(nextBuyer.email);
  });

  it("hydrates a support target and logs out only the support session", async () => {
    const supportToken = `header.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 }))}.signature`;
    sessionStorage.setItem(
      "atc.support-session.v1",
      JSON.stringify({ token: supportToken, portal: "buyer", ended: false }),
    );
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"ok":true}'));
    renderBoundary();

    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
    );
    expect(authMocks.getSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe("signed-out"),
    );
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/support/end"),
      expect.objectContaining({ credentials: "omit" }),
    );
    expect(authMocks.signOut).not.toHaveBeenCalled();
  });

  it("clears old-role data before an elevation refresh", async () => {
    apiMocks.getMe.mockResolvedValueOnce(buyer).mockResolvedValueOnce(superAdmin);
    authMocks.getSession.mockResolvedValue({
      data: { user: { email: buyer.email, name: buyer.name } },
    });
    renderBoundary();

    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
    );
    activeQueryClient?.setQueryData(["private-data"], "admin-only");
    fireEvent.click(screen.getByRole("button", { name: "Elevate" }));

    await waitFor(() => expect(apiMocks.getMe).toHaveBeenCalledTimes(2));
    expect(activeQueryClient?.getQueryData(["private-data"])).toBeUndefined();
    expect(tokenMocks.clearAccessToken).toHaveBeenCalled();
  });

  it("cancels an in-flight query before clearing its data", async () => {
    const queryClient = createAppQueryClient();
    let aborted = false;
    const queryPromise = queryClient.fetchQuery({
      queryKey: ["slow-private-data"],
      queryFn: ({ signal }) =>
        new Promise<string>((resolve) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            resolve("aborted");
          });
        }),
    });

    const settled = queryPromise.then(
      () => "resolved",
      () => "cancelled",
    );
    await act(async () => {
      await resetSessionQueryCache(queryClient);
    });
    await expect(settled).resolves.toBe("cancelled");
    expect(aborted).toBe(true);
    expect(queryClient.getQueryData(["slow-private-data"])).toBeUndefined();
  });
  it.each(["resolved-error", "exception"])(
    "retains logout intent across a remount after %s and permits deliberate login",
    async (failure) => {
      if (failure === "resolved-error")
        authMocks.signOut.mockResolvedValue({ error: { message: "unavailable" } });
      else authMocks.signOut.mockRejectedValue(new Error("offline"));
      const view = renderBoundary();
      await waitFor(() =>
        expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
      );
      fireEvent.click(screen.getByRole("button", { name: "Logout" }));
      await waitFor(() =>
        expect(screen.getByLabelText("current-user").textContent).toBe("signed-out"),
      );
      expect(hasLogoutIntent()).toBe(true);
      expect(screen.getByLabelText("remote-signout").textContent).toBe("unconfirmed");
      view.unmount();
      apiMocks.getMe.mockClear();
      authMocks.getSession.mockClear();
      renderBoundary();
      await waitFor(() =>
        expect(screen.getByLabelText("current-user").textContent).toBe("signed-out"),
      );
      expect(authMocks.getSession).not.toHaveBeenCalled();
      expect(apiMocks.getMe).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Explicit login" }));
      await waitFor(() =>
        expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
      );
      expect(hasLogoutIntent()).toBe(false);
    },
  );
  it("ignores a late remote logout completion after a deliberate new login", async () => {
    let finish!: (value: unknown) => void;
    authMocks.signOut.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderBoundary();
    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
    );
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe("signed-out"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Explicit login" }));
    await waitFor(() =>
      expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email),
    );
    await act(async () => finish({ data: null, error: null }));
    expect(screen.getByLabelText("current-user").textContent).toBe(buyer.email);
  });
});

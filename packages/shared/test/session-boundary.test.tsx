import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, useQueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authMocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  signOut: vi.fn(),
  verifyAdminOtp: vi.fn(),
  verifySuperAdminOtp: vi.fn(),
}));
const apiMocks = vi.hoisted(() => ({ getMe: vi.fn() }));
const tokenMocks = vi.hoisted(() => ({
  clearAccessToken: vi.fn(),
  getAccessToken: vi.fn(),
  getAccessTokenClaims: vi.fn(() => ({})),
  setAccessToken: vi.fn(),
}));

vi.mock("../src/auth/auth-client", () => ({
  authClient: {
    getSession: authMocks.getSession,
    signOut: authMocks.signOut,
  },
  getLastAuthResponseMetadata: vi.fn(() => null),
  requestAdminOtp: vi.fn(),
  requestSuperAdminOtp: vi.fn(),
  verifyAdminOtp: authMocks.verifyAdminOtp,
  verifySuperAdminOtp: authMocks.verifySuperAdminOtp,
}));
vi.mock("../src/api/auth", () => ({ getMe: apiMocks.getMe }));
vi.mock("../src/auth/token-manager", () => tokenMocks);

import { AuthProvider, useAuth } from "../src/contexts/AuthContext";
import QueryProvider, { createAppQueryClient } from "../src/query/QueryProvider";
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

let activeQueryClient: QueryClient | undefined;

function QueryClientCapture() {
  activeQueryClient = useQueryClient();
  return null;
}

function BoundaryHarness() {
  const { user, logout, verifySuperAdminOtp } = useAuth();

  return (
    <>
      <output aria-label="current-user">{user?.email ?? "signed-out"}</output>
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

function renderBoundary() {
  return render(
    <QueryProvider>
      <AuthProvider>
        <QueryClientCapture />
        <BoundaryHarness />
      </AuthProvider>
    </QueryProvider>,
  );
}

describe("authenticated session boundary", () => {
  beforeEach(() => {
    sessionStorage.clear();
    authMocks.getSession.mockReset();
    authMocks.signOut.mockReset().mockResolvedValue({ data: null, error: null });
    authMocks.verifyAdminOtp.mockReset().mockResolvedValue(undefined);
    authMocks.verifySuperAdminOtp.mockReset().mockResolvedValue(undefined);
    apiMocks.getMe.mockReset().mockResolvedValue(buyer);
    tokenMocks.clearAccessToken.mockReset();
    tokenMocks.getAccessToken.mockReset().mockResolvedValue("header.payload.signature");
    tokenMocks.getAccessTokenClaims.mockReset().mockReturnValue({});
    tokenMocks.setAccessToken.mockReset();
    activeQueryClient = undefined;
    authMocks.getSession.mockResolvedValue({
      data: { user: { email: buyer.email, name: buyer.name } },
    });
    delete document.body.dataset.logoutError;
  });

  afterEach(() => {
    sessionStorage.clear();
    cleanup();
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
});

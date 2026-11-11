import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/i18n";
import SecurityStepUp from "../src/components/common/SecurityStepUp";
import LogoutNotice from "../src/components/common/LogoutNotice";
import AccessState from "../src/components/common/AccessState";
import PermissionGate from "../src/components/common/PermissionGate";
import { RequestError } from "../src/api/request-error";
const auth = vi.hoisted(() => ({
  role: "admin",
  logoutUnconfirmed: true,
  logout: vi.fn(),
  requestAdminOtp: vi.fn(),
  verifyAdminOtp: vi.fn(),
  requestSuperAdminOtp: vi.fn(),
  verifySuperAdminOtp: vi.fn(),
  support: false,
}));
vi.mock("../src/contexts/AuthContext", () => ({
  useOptionalAuth: () => ({ ...auth, user: { role: auth.role } }),
}));
vi.mock("../src/auth/support-session", () => ({ isSupportSession: () => auth.support }));
vi.mock("../src/hooks/useEffectiveAccess", () => ({
  useEffectiveAccess: () => ({
    can: (key: string) => key === "catalog.read",
    canAll: (...keys: string[]) => keys.every((key) => key === "catalog.read"),
  }),
}));
const wrap = (node: React.ReactNode) =>
  render(<LanguageProvider fixedLanguage="en">{node}</LanguageProvider>);
describe("localized security controls", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.role = "admin";
    auth.support = false;
    auth.logoutUnconfirmed = true;
    auth.logout.mockResolvedValue(undefined);
    for (const fn of [
      auth.requestAdminOtp,
      auth.verifyAdminOtp,
      auth.requestSuperAdminOtp,
      auth.verifySuperAdminOtp,
    ])
      fn.mockResolvedValue(undefined);
  });
  afterEach(() => cleanup());
  it.each(["admin", "super_admin"])(
    "requests and verifies fresh email OTP for %s without auto-submission",
    async (role) => {
      auth.role = role;
      const done = vi.fn();
      wrap(<SecurityStepUp onVerified={done} />);
      fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
      const input = await screen.findByLabelText("Verification code");
      fireEvent.change(input, { target: { value: "12a3456" } });
      fireEvent.click(screen.getByRole("button", { name: "Verify and continue" }));
      await waitFor(() => expect(done).toHaveBeenCalledOnce());
      expect(
        role === "admin" ? auth.verifyAdminOtp : auth.verifySuperAdminOtp,
      ).toHaveBeenCalledWith("123456");
    },
  );
  it("retains a failed verification as an actionable error", async () => {
    auth.requestAdminOtp.mockRejectedValueOnce(new Error("offline"));
    wrap(<SecurityStepUp onVerified={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
  it("signs out when OTP verification reports an expired session", async () => {
    auth.requestAdminOtp.mockResolvedValueOnce({ expiresIn: 300, resendAfterSeconds: 60 });
    auth.verifyAdminOtp.mockRejectedValueOnce(new RequestError("expired", 401));
    wrap(<SecurityStepUp onVerified={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    fireEvent.change(await screen.findByLabelText("Verification code"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify and continue" }));
    await waitFor(() => expect(auth.logout).toHaveBeenCalledOnce());
  });
  it("surfaces unconfirmed logout and retries once without touching support sessions", async () => {
    const view = wrap(<LogoutNotice />);
    fireEvent.click(screen.getByRole("button", { name: "Retry server sign-out" }));
    await waitFor(() => expect(auth.logout).toHaveBeenCalledOnce());
    auth.support = true;
    view.rerender(
      <LanguageProvider fixedLanguage="en">
        <LogoutNotice />
      </LanguageProvider>,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("distinguishes loading, unavailable with retry, and forbidden states", () => {
    const retry = vi.fn();
    const view = wrap(<AccessState state="loading" />);
    expect(screen.getByRole("status")).toBeTruthy();
    view.rerender(
      <LanguageProvider fixedLanguage="en">
        <AccessState state="unavailable" onRetry={retry} />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
    view.rerender(
      <LanguageProvider fixedLanguage="en">
        <AccessState state="denied" />
      </LanguageProvider>,
    );
    expect(screen.getByRole("alert").textContent).toContain("do not have access");
  });
  it("renders only explicitly granted single, any, or all permission controls", () => {
    wrap(
      <>
        <PermissionGate permission="catalog.write">Forbidden</PermissionGate>
        <PermissionGate anyOf={["catalog.read", "catalog.write"]}>
          <span>Any read</span>
        </PermissionGate>
        <PermissionGate allOf={["catalog.read"]}>
          <span>All read</span>
        </PermissionGate>
      </>,
    );
    expect(screen.queryByText("Forbidden")).toBeNull();
    expect(screen.getByText("Any read")).toBeTruthy();
    expect(screen.getByText("All read")).toBeTruthy();
  });
});

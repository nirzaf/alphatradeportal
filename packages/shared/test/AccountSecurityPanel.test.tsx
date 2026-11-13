import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/i18n";
import QueryProvider from "../src/query/QueryProvider";
import AccountSecurityPanel from "../src/components/common/AccountSecurityPanel";
import { RequestError } from "../src/api/client";
import type { SessionPage, SessionResult } from "../src/api/access";
const api = vi.hoisted(() => ({
  list: vi.fn(),
  revoke: vi.fn(),
  others: vi.fn(),
  logout: vi.fn(),
  canRead: true,
  canRevoke: true,
  support: false,
  principal: "user:7",
}));
vi.mock("../src/api/access", () => ({
  getSessions: api.list,
  revokeSession: api.revoke,
  revokeOtherSessions: api.others,
}));
vi.mock("../src/contexts/AuthContext", () => ({
  useOptionalAuth: () => ({ user: { id: 7, role: "admin" }, logout: api.logout }),
}));
vi.mock("../src/auth/support-session", () => ({ isSupportSession: () => api.support }));
vi.mock("../src/hooks/useEffectiveAccess", () => ({
  useEffectiveAccess: () => ({
    principalKey: api.principal,
    can: (key: string) => (key === "staff.sessions.read" ? api.canRead : api.canRevoke),
  }),
}));
const rows: SessionPage = {
  items: [
    {
      id: "safe-id",
      created_at: "2026-10-29T10:00:00Z",
      expires_at: "2026-11-01T10:00:00Z",
      is_current: true,
      portal_access_valid: true,
      verification_state: "otp_verified",
      device_label: "Browser",
    },
  ],
  total: 1,
  active_session_count: 1,
  as_of: "2026-10-29T12:00:00Z",
  page: 1,
  limit: 10,
};
const success: SessionResult = {
  outcome: "success",
  revoked_count: 1,
  current_session_revoked: true,
  cutoff: "2026-10-29T12:00:00Z",
  operation_id: "operation",
};
const mount = (props: React.ComponentProps<typeof AccountSecurityPanel> = {}) =>
  render(
    <LanguageProvider fixedLanguage="en">
      <QueryProvider>
        <AccountSecurityPanel {...props} />
      </QueryProvider>
    </LanguageProvider>,
  );
describe("safe session panel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.list.mockResolvedValue(rows);
    api.revoke.mockResolvedValue(success);
    api.logout.mockResolvedValue(undefined);
    api.canRead = true;
    api.canRevoke = true;
    api.support = false;
    api.principal = "user:7";
  });
  afterEach(() => cleanup());
  it("shows current verification and ends the current own session with a local reset", async () => {
    mount();
    expect(
      await screen.findByText("Email verification completed · Portal access valid"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "End session" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "End session" }));
    await waitFor(() => expect(api.logout).toHaveBeenCalledOnce());
    expect(api.revoke).toHaveBeenCalledWith(
      { kind: "own" },
      "safe-id",
      expect.objectContaining({ operation_id: expect.any(String) }),
    );
    expect(document.body.textContent).not.toContain("safe-id");
  });
  it("never requests staff session inventory without the distinct read permission", () => {
    api.canRead = false;
    mount({ target: { kind: "staff", id: 9 } });
    expect(screen.getByText("Not authorized")).toBeTruthy();
    expect(api.list).not.toHaveBeenCalled();
  });
  it("does not fetch security administration during support access", () => {
    api.support = true;
    mount();
    expect(api.list).not.toHaveBeenCalled();
  });
  it("requires target reason and confirmation and never logs out the actor for target revocation", async () => {
    mount({ target: { kind: "super-admin", id: 9 } });
    fireEvent.click(await screen.findByRole("button", { name: "End session" }));
    const dialog = screen.getByRole("dialog");
    const button = within(dialog).getByRole("button", { name: "End session" });
    fireEvent.click(button);
    expect(within(dialog).getByText("Enter a reason of 10 to 500 characters.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Requested by account owner" },
    });
    fireEvent.click(button);
    expect(within(dialog).getByText("Enter the confirmation exactly as shown.")).toBeTruthy();
    expect(api.revoke).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Type USER 9 to confirm"), {
      target: { value: "USER 9" },
    });
    fireEvent.click(button);
    await waitFor(() => expect(api.revoke).toHaveBeenCalledOnce());
    expect(api.revoke.mock.calls[0][2]).toMatchObject({
      reason: "Requested by account owner",
      confirmation: "USER 9",
    });
    expect(api.logout).not.toHaveBeenCalled();
  });
  it("identifies confirmed validation failure and releases the sealed fields for correction", async () => {
    api.revoke.mockRejectedValueOnce(
      new RequestError("Private validation detail", 422, "VALIDATION_ERROR", {
        errors: [{ field: "reason" }],
      }),
    );
    mount({ target: { kind: "staff", id: 11 } });
    fireEvent.click(await screen.findByRole("button", { name: "End session" }));
    const dialog = within(screen.getByRole("dialog"));
    const reason = dialog.getByLabelText("Reason (10–500 characters)");
    fireEvent.change(reason, { target: { value: "Requested by the account owner" } });
    const submit = dialog.getByRole("button", { name: "End session" });
    fireEvent.click(submit);
    const error = await dialog.findByText("Enter a reason of 10 to 500 characters.");
    expect(reason.getAttribute("aria-describedby")).toBe(error.id);
    expect(reason).toHaveProperty("disabled", false);
    expect(dialog.queryByText(/Termination could not be confirmed/)).toBeNull();
    fireEvent.change(reason, { target: { value: "Confirmed reason for termination" } });
    fireEvent.click(submit);
    await screen.findByText("Session termination confirmed.");
    expect(api.revoke.mock.calls[1][2].operation_id).not.toBe(
      api.revoke.mock.calls[0][2].operation_id,
    );
    expect(api.logout).not.toHaveBeenCalled();
  });
  it("shows the actionable reason message for the auth service validation code", async () => {
    api.revoke.mockRejectedValueOnce(
      new RequestError("Private validation detail", 422, "INVALID_SECURITY_REASON"),
    );
    mount({ target: { kind: "staff", id: 11 } });
    fireEvent.click(await screen.findByRole("button", { name: "End session" }));
    const dialog = within(screen.getByRole("dialog"));
    const reason = dialog.getByLabelText("Reason (10–500 characters)");
    fireEvent.change(reason, { target: { value: "Requested by the account owner" } });
    fireEvent.click(dialog.getByRole("button", { name: "End session" }));
    expect(await dialog.findByText("Enter a reason of 10 to 500 characters.")).toBeTruthy();
    expect(reason).toHaveProperty("disabled", false);
  });
  it("explains a server confirmation rejection and allows correcting the confirmation", async () => {
    api.revoke.mockRejectedValueOnce(
      new RequestError("Private validation detail", 422, "CONFIRMATION_MISMATCH"),
    );
    mount({ target: { kind: "super-admin", id: 9 } });
    fireEvent.click(await screen.findByRole("button", { name: "End session" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Requested by the account owner" },
    });
    const confirmation = dialog.getByLabelText("Type USER 9 to confirm");
    fireEvent.change(confirmation, { target: { value: "USER 9" } });
    fireEvent.click(dialog.getByRole("button", { name: "End session" }));
    expect(await dialog.findByText("Enter the confirmation exactly as shown.")).toBeTruthy();
    expect(confirmation).toHaveProperty("disabled", false);
    expect(api.logout).not.toHaveBeenCalled();
  });
  it("keeps the operation ID and exact reason across unknown outcomes, close and deliberate retry", async () => {
    api.revoke.mockResolvedValueOnce({
      ...success,
      outcome: "unknown",
      current_session_revoked: false,
    });
    mount({ target: { kind: "staff", id: 9 } });
    fireEvent.click(await screen.findByRole("button", { name: "End session" }));
    let dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Requested session termination" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "End session" }));
    await waitFor(() => expect(api.revoke).toHaveBeenCalledOnce());
    await within(dialog).findByText(/Termination could not be confirmed/);
    const body = api.revoke.mock.calls[0][2];
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "End session" }));
    dialog = screen.getByRole("dialog");
    expect(
      (within(dialog).getByLabelText("Reason (10–500 characters)") as HTMLTextAreaElement).value,
    ).toBe("Requested session termination");
    fireEvent.click(within(dialog).getByRole("button", { name: "End session" }));
    await waitFor(() => expect(api.revoke).toHaveBeenCalledTimes(2));
    expect(api.revoke.mock.calls[1][2]).toEqual(body);
  });
  it("stops a pending confirmation if its revoke permission is removed", async () => {
    const view = mount({ target: { kind: "staff", id: 9 } });
    fireEvent.click(await screen.findByRole("button", { name: "End session" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Requested session termination" },
    });
    api.canRevoke = false;
    view.rerender(
      <LanguageProvider fixedLanguage="en">
        <QueryProvider>
          <AccountSecurityPanel target={{ kind: "staff", id: 9 }} />
        </QueryProvider>
      </LanguageProvider>,
    );
    expect(
      (within(dialog).getByRole("button", { name: "End session" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(api.revoke).not.toHaveBeenCalled();
  });
  it("does not report an auth bridge outage as success", async () => {
    api.revoke.mockRejectedValue(new RequestError("Unavailable", 503));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "End session" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "End session" }),
    );
    await waitFor(() => expect(api.revoke).toHaveBeenCalledOnce());
    expect(
      await within(screen.getByRole("dialog")).findByText(/Termination could not be confirmed/),
    ).toBeTruthy();
    expect(api.logout).not.toHaveBeenCalled();
  });
  it("ignores late completion after unmount", async () => {
    let finish!: (value: SessionResult) => void;
    api.revoke.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = mount();
    fireEvent.click(await screen.findByRole("button", { name: "End session" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "End session" }),
    );
    view.unmount();
    await act(async () => finish(success));
    expect(api.logout).not.toHaveBeenCalled();
  });
  it("does not log out a new principal when an old principal's revoke resolves", async () => {
    let finish!: (value: SessionResult) => void;
    api.revoke.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = mount();
    fireEvent.click(await screen.findByRole("button", { name: "End session" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "End session" }),
    );
    api.principal = "user:8";
    view.rerender(
      <LanguageProvider fixedLanguage="en">
        <QueryProvider>
          <AccountSecurityPanel />
        </QueryProvider>
      </LanguageProvider>,
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => finish(success));
    expect(api.logout).not.toHaveBeenCalled();
    expect(screen.queryByText("Session termination confirmed.")).toBeNull();
  });
});

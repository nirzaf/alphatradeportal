import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogStaff } from "@/api/staff";
import StaffSection from "@/components/dashboard/StaffSection";

const staffApi = vi.hoisted(() => ({
  createStaff: vi.fn(),
  listStaff: vi.fn(),
  resendStaffInvitation: vi.fn(),
  resetStaffPassword: vi.fn(),
  updateStaff: vi.fn(),
  listStaffAccessRoles: vi.fn(),
  transitionStaff: vi.fn(),
}));

vi.mock("@/api/staff", () => staffApi);
vi.mock("@alphatrade/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@alphatrade/shared")>();
  return {
    ...actual,
    SecurityStepUp: ({ onVerified }: { onVerified: () => void }) => (
      <button type="button" onClick={onVerified}>
        Complete verification
      </button>
    ),
  };
});

const activeStaff: CatalogStaff = {
  id: 7,
  access_version: 3,
  name: "Catalog Operator",
  email: "operator@example.test",
  role: "catalog_staff",
  status: "active",
  invitation_sent: null,
  password_change_required: false,
};

const disabledStaff: CatalogStaff = { ...activeStaff, id: 8, status: "disabled" };

function RouteTestHarness() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="route-location">
        {location.pathname}
        {location.search}
      </output>
      <button type="button" onClick={() => void navigate(-1)}>
        History back
      </button>
      <button type="button" onClick={() => void navigate(1)}>
        History forward
      </button>
      <StaffSection />
    </>
  );
}

function renderStaff(initialUrl = "/?section=staff") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  render(
    <LanguageProvider fixedLanguage="en">
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[initialUrl]}>
          <RouteTestHarness />
        </MemoryRouter>
      </QueryClientProvider>
    </LanguageProvider>,
  );
}

describe("Catalog Staff account management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    staffApi.listStaff.mockResolvedValue([activeStaff]);
    staffApi.listStaffAccessRoles.mockResolvedValue({
      items: [{ id: 1, key: "system_catalog_staff", name: "Default Catalog Staff", version: 1 }],
      total: 1,
      page: 1,
      limit: 100,
    });
    staffApi.transitionStaff.mockResolvedValue({
      id: 7,
      status: "disabled",
      access_version: 4,
      cleanup_status: "success",
    });
    staffApi.createStaff.mockResolvedValue({ ...activeStaff, id: 9, invitation_sent: true });
    staffApi.updateStaff.mockImplementation(async (id: number, patch: Partial<CatalogStaff>) => ({
      ...(id === disabledStaff.id ? disabledStaff : activeStaff),
      ...patch,
    }));
    staffApi.resetStaffPassword.mockResolvedValue({ ok: true });
    staffApi.resendStaffInvitation.mockResolvedValue({ ok: true });
  });

  afterEach(() => cleanup());

  it("opens Manage by default and preserves other query state across tab history", async () => {
    renderStaff("/?section=staff&catalogSearch=paper&orderStatus=submitted");

    expect(await screen.findByRole("heading", { name: "Manage existing users" })).toBeTruthy();
    expect(screen.queryByLabelText("Initial password")).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Add Catalog Staff" }));
    expect(await screen.findByLabelText("Initial password")).toBeTruthy();
    expect(screen.getByTestId("route-location").textContent).toContain("staffTab=create");
    expect(screen.getByTestId("route-location").textContent).toContain("catalogSearch=paper");
    expect(screen.getByTestId("route-location").textContent).toContain("orderStatus=submitted");

    fireEvent.click(screen.getByRole("button", { name: "History back" }));
    expect(await screen.findByRole("heading", { name: "Manage existing users" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "History forward" }));
    expect(await screen.findByLabelText("Initial password")).toBeTruthy();
  });

  it("searches and filters the loaded account list by name, email, and status", async () => {
    const secondStaff: CatalogStaff = {
      ...disabledStaff,
      id: 9,
      name: "Disabled Operator",
      email: "disabled@example.test",
    };
    staffApi.listStaff.mockResolvedValueOnce([activeStaff, secondStaff]);
    renderStaff();
    expect(await screen.findByText(activeStaff.name, { selector: "h4" })).toBeTruthy();
    expect(screen.getByText(secondStaff.name, { selector: "h4" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Search by name or email"), {
      target: { value: "DISABLED@EXAMPLE.TEST" },
    });
    expect(screen.getByText(secondStaff.name, { selector: "h4" })).toBeTruthy();
    expect(screen.queryByText(activeStaff.name, { selector: "h4" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Search by name or email"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("Filter by status"), {
      target: { value: "disabled" },
    });
    expect(screen.getByText(secondStaff.name, { selector: "h4" })).toBeTruthy();
    expect(screen.queryByText(activeStaff.name, { selector: "h4" })).toBeNull();
  });

  it("requires explicit confirmation before disabling a staff account", async () => {
    renderStaff();
    const row = (await screen.findByText(activeStaff.email!)).closest("article");
    expect(row).not.toBeNull();
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Disable account" }));
    const dialog = screen.getByRole("dialog", { name: "Disable Catalog Staff account?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(staffApi.updateStaff).not.toHaveBeenCalled();

    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Disable account" }));
    const confirmDialog = screen.getByRole("dialog", { name: "Disable Catalog Staff account?" });
    expect(
      (within(confirmDialog).getByRole("button", { name: "Disable account" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.change(within(confirmDialog).getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Operational restriction review" },
    });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Disable account" }));
    await waitFor(() =>
      expect(staffApi.transitionStaff).toHaveBeenCalledWith(7, {
        expected_version: 3,
        status: "disabled",
        reason: "Operational restriction review",
      }),
    );
    expect(
      await screen.findByText(
        "Account disabled. Protected access is blocked; session revocation was attempted.",
      ),
    ).toBeTruthy();
  });

  it("keeps the edit draft and sends only the name when the API rejects the edit", async () => {
    staffApi.updateStaff.mockRejectedValueOnce(
      new RequestError("opaque detail", 503, "AUTH_SERVICE_UNAVAILABLE"),
    );
    renderStaff();
    const row = (await screen.findByText(activeStaff.email!)).closest("article");
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Edit staff account" });
    const nameInput = within(dialog).getByLabelText("Staff name");
    fireEvent.change(nameInput, { target: { value: "Updated Operator" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(staffApi.updateStaff).toHaveBeenCalledWith(7, { name: "Updated Operator" }),
    );
    expect((within(dialog).getByLabelText("Staff name") as HTMLInputElement).value).toBe(
      "Updated Operator",
    );
    expect(within(dialog).getByRole("alert").textContent).toContain("Account service unavailable.");
    expect(screen.getByTestId("route-location").textContent).not.toContain("staffTab=create");
  });

  it("offers fresh verification after an edit is rejected for an expired security check", async () => {
    staffApi.updateStaff.mockRejectedValueOnce(
      new RequestError("verification required", 428, "ADMIN_STEP_UP_REQUIRED"),
    );
    renderStaff();
    const row = (await screen.findByText(activeStaff.email!)).closest("article");
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Edit staff account" });
    const nameInput = within(dialog).getByLabelText("Staff name");
    fireEvent.change(nameInput, { target: { value: "Updated Operator" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(
      await within(dialog).findByText(/Admin verification is required or expired/),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Complete verification" }));
    expect(within(dialog).queryByText(/Admin verification is required or expired/)).toBeNull();
    expect((nameInput as HTMLInputElement).value).toBe("Updated Operator");
  });

  it("uses the password-reset endpoint for disabled accounts and states it will not reactivate them", async () => {
    staffApi.listStaff.mockResolvedValue([disabledStaff]);
    renderStaff();
    const row = (await screen.findByText(disabledStaff.email!)).closest("article");
    fireEvent.click(
      within(row as HTMLElement).getByRole("button", { name: "Send password reset" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Send password-reset email?" });
    expect(
      within(dialog).getByText(
        "This account is disabled. A password reset does not reactivate it.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send password reset" }));

    await waitFor(() => expect(staffApi.resetStaffPassword).toHaveBeenCalledWith(8));
    expect(staffApi.resendStaffInvitation).not.toHaveBeenCalled();
    expect(await screen.findByText("Password reset email requested.")).toBeTruthy();
  });

  it("reports invitation partial failure as possible credential rotation, not a generic failure", async () => {
    staffApi.resendStaffInvitation.mockRejectedValueOnce(
      new RequestError("opaque detail", 503, "STAFF_INVITATION_UNAVAILABLE"),
    );
    renderStaff();
    const row = (await screen.findByText(activeStaff.email!)).closest("article");
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Resend invitation" }));
    const dialog = screen.getByRole("dialog", { name: "Resend invitation?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rotate password and resend" }));

    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "The temporary password may have rotated and sessions may be revoked.",
    );
    expect(staffApi.resendStaffInvitation).toHaveBeenCalledTimes(1);
  });

  it("returns to Manage after a created-but-not-invited response and offers the existing account", async () => {
    const created = {
      ...activeStaff,
      id: 9,
      name: "New Operator",
      email: "new@example.test",
      invitation_sent: false,
    };
    staffApi.listStaff
      .mockResolvedValueOnce([activeStaff])
      .mockResolvedValueOnce([created, activeStaff]);
    staffApi.createStaff.mockResolvedValueOnce(created);
    renderStaff();
    fireEvent.click(await screen.findByRole("link", { name: "Add Catalog Staff" }));
    expect(await screen.findByLabelText("Staff name")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Staff name"), {
      target: { value: created.name },
    });
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: created.email } });
    fireEvent.change(screen.getByLabelText("Initial password"), {
      target: { value: "Temporary123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create staff account" }));

    expect(
      await screen.findByText("Account created; invitation failed.", {
        exact: false,
      }),
    ).toBeTruthy();
    expect(screen.getByTestId("route-location").textContent).not.toContain("staffTab=create");
    const createdRow = (await screen.findByText("New Operator", { selector: "h4" })).closest(
      "article",
    );
    expect(createdRow).not.toBeNull();
    expect(
      within(createdRow as HTMLElement).getByRole("button", { name: "Resend invitation" }),
    ).toBeTruthy();
    expect(staffApi.createStaff).toHaveBeenCalledTimes(1);
  });
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture } = await import("../../../packages/shared/test/accessFixture");
  return { useEffectiveAccess: () => accessFixture() };
});

describe("invitation outcome reconciliation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    staffApi.listStaff.mockResolvedValue([activeStaff]);
    staffApi.listStaffAccessRoles.mockResolvedValue({
      items: [{ id: 1, key: "system_catalog_staff", name: "Default Catalog Staff", version: 1 }],
      total: 1,
      page: 1,
      limit: 100,
    });
  });
  afterEach(() => cleanup());
  it("warns when credential rotation succeeded but invitation delivery failed", async () => {
    staffApi.resendStaffInvitation.mockResolvedValue({
      ok: false,
      credential_rotated: true,
      invitation_sent: false,
    });
    renderStaff();
    const row = (await screen.findByText(activeStaff.email!)).closest("article")!;
    fireEvent.click(within(row).getByRole("button", { name: "Resend invitation" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Rotate password and resend",
      }),
    );
    await waitFor(() => expect(staffApi.resendStaffInvitation).toHaveBeenCalledOnce());
    expect(
      await screen.findByText(
        /The temporary password may have rotated and sessions may be revoked/,
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Invitation sent.")).toBeNull();
  });
  it("blocks a duplicate rotation after an unconfirmed outcome and refreshes current state", async () => {
    staffApi.resendStaffInvitation.mockRejectedValue(
      new RequestError("unknown", 503, "STAFF_INVITATION_OUTCOME_UNCONFIRMED"),
    );
    renderStaff();
    const row = (await screen.findByText(activeStaff.email!)).closest("article")!;
    fireEvent.click(within(row).getByRole("button", { name: "Resend invitation" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Rotate password and resend",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      (within(row).getByRole("button", { name: "Resend invitation" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(staffApi.resendStaffInvitation).toHaveBeenCalledOnce();
    expect(staffApi.listStaff.mock.calls.length).toBeGreaterThan(1);
  });
});

describe("forced reset outcomes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    staffApi.listStaff.mockResolvedValue([activeStaff]);
    staffApi.listStaffAccessRoles.mockResolvedValue({ items: [], total: 0, page: 1, limit: 100 });
  });
  afterEach(() => cleanup());
  it("warns that security committed when its notification was not delivered", async () => {
    staffApi.resetStaffPassword.mockResolvedValue({
      ok: false,
      security_committed: true,
      notification_sent: false,
      revoked_count: 1,
      cutoff: "2026-10-29T12:00:00Z",
    });
    renderStaff();
    const row = (await screen.findByText(activeStaff.email!)).closest("article")!;
    fireEvent.click(within(row).getByRole("button", { name: "Send password reset" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Send password reset" }),
    );
    expect(
      await screen.findByText(
        "Security reset committed. The notification email was not delivered. Review the account before requesting another reset.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Password reset email requested.")).toBeNull();
  });
  it("prevents a second reset after an unknown security outcome", async () => {
    staffApi.resetStaffPassword.mockRejectedValue(
      new RequestError("unknown", 503, "AUTH_SECURITY_OUTCOME_UNCONFIRMED"),
    );
    renderStaff();
    const row = (await screen.findByText(activeStaff.email!)).closest("article")!;
    fireEvent.click(within(row).getByRole("button", { name: "Send password reset" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Send password reset" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      (within(row).getByRole("button", { name: "Send password reset" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(staffApi.resetStaffPassword).toHaveBeenCalledOnce();
  });
});

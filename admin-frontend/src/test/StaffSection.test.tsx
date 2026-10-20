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
}));

vi.mock("@/api/staff", () => staffApi);

const activeStaff: CatalogStaff = {
  id: 7,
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
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Disable account" }));
    await waitFor(() =>
      expect(staffApi.updateStaff).toHaveBeenCalledWith(7, { status: "disabled" }),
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

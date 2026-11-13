import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
import { RequestError, type AccessRole } from "@alphatrade/shared/api";
import AccessRolesSection from "@/components/access/AccessRolesSection";
const api = vi.hoisted(() => ({
  listAccessRoles: vi.fn(),
  getAccessRole: vi.fn(),
  getPermissionCatalog: vi.fn(),
  createAccessRole: vi.fn(),
  patchAccessRole: vi.fn(),
  archiveAccessRole: vi.fn(),
}));
vi.mock("@/api/access", () => api);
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
vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", () => ({
  useEffectiveAccess: () => ({ principalKey: "super:1" }),
}));
const role: AccessRole = {
  id: 3,
  key: "limited",
  name: "Limited catalog",
  version: 2,
  base_role: "catalog_staff",
  description: "Metadata operator",
  is_system: false,
  archived_at: null,
  permissions: ["catalog.read", "catalog.write"],
  assigned_user_count: 2,
};
const dirty = vi.fn();
const mount = (route = "/?section=access-roles&roleId=3") =>
  render(
    <LanguageProvider fixedLanguage="en">
      <QueryProvider>
        <MemoryRouter initialEntries={[route]}>
          <AccessRolesSection onDirtyChange={dirty} />
        </MemoryRouter>
      </QueryProvider>
    </LanguageProvider>,
  );
describe("access role editor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listAccessRoles.mockResolvedValue({ items: [role], total: 1, page: 1, limit: 10 });
    api.getAccessRole.mockResolvedValue(role);
    api.getPermissionCatalog.mockResolvedValue({
      version: 1,
      items: [
        {
          key: "catalog.read",
          description: "Read catalog",
          personas: ["catalog_staff", "admin"],
          prerequisites: [],
          new_capability: false,
        },
        {
          key: "catalog.write",
          description: "Edit metadata",
          personas: ["catalog_staff", "admin"],
          prerequisites: ["catalog.read"],
          new_capability: false,
        },
      ],
    });
    api.patchAccessRole.mockResolvedValue({ ...role, version: 3 });
  });
  afterEach(() => cleanup());
  it("preserves all draft fields on version conflict and requires reload plus a new review", async () => {
    api.patchAccessRole.mockRejectedValueOnce(
      new RequestError("conflict", 409, "ACCESS_VERSION_CONFLICT"),
    );
    mount();
    const name = await screen.findByLabelText("Name");
    fireEvent.change(name, { target: { value: "Reviewed catalog role" } });
    fireEvent.change(screen.getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Restrict access after review" },
    });
    fireEvent.click(screen.getByLabelText("I reviewed the permission changes and affected users."));
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));
    await screen.findByText(/Access changed elsewhere/);
    expect((name as HTMLInputElement).value).toBe("Reviewed catalog role");
    expect(api.patchAccessRole).toHaveBeenCalledWith(
      3,
      expect.objectContaining({
        expected_version: 2,
        permissions: ["catalog.read", "catalog.write"],
      }),
    );
    expect(api.patchAccessRole).toHaveBeenCalledTimes(1);
    api.getAccessRole.mockResolvedValue({ ...role, version: 3 });
    fireEvent.click(
      screen.getByRole("button", { name: "Reload current version and review draft" }),
    );
    await waitFor(() =>
      expect(
        (
          screen.getByLabelText(
            "I reviewed the permission changes and affected users.",
          ) as HTMLInputElement
        ).checked,
      ).toBe(false),
    );
    expect((name as HTMLInputElement).value).toBe("Reviewed catalog role");
    expect((screen.getByRole("button", { name: "Save role" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
  it("preserves the access-role draft when the save outcome is unconfirmed", async () => {
    api.patchAccessRole.mockRejectedValueOnce(
      new RequestError("unavailable", 503, "ROLE_SERVICE_UNAVAILABLE"),
    );
    mount();
    const name = await screen.findByLabelText("Name");
    fireEvent.change(name, { target: { value: "Reviewed catalog role" } });
    fireEvent.change(screen.getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Restrict access after review" },
    });
    fireEvent.click(screen.getByLabelText("I reviewed the permission changes and affected users."));
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));

    expect(await screen.findByText(/The result is unconfirmed/)).toBeTruthy();
    expect((name as HTMLInputElement).value).toBe("Reviewed catalog role");
    expect(
      (
        screen.getByLabelText(
          "I reviewed the permission changes and affected users.",
        ) as HTMLInputElement
      ).checked,
    ).toBe(false);
  });
  it("keeps the draft but requires fresh review after step-up verification", async () => {
    api.patchAccessRole.mockRejectedValueOnce(
      new RequestError("verification required", 428, "ADMIN_STEP_UP_REQUIRED"),
    );
    mount();
    const name = await screen.findByLabelText("Name");
    fireEvent.change(name, { target: { value: "Reviewed catalog role" } });
    fireEvent.change(screen.getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Restrict access after review" },
    });
    fireEvent.click(screen.getByLabelText("I reviewed the permission changes and affected users."));
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));

    expect(await screen.findByText(/Fresh email verification is required/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Complete verification" }));
    expect(screen.queryByText(/Fresh email verification is required/)).toBeNull();
    expect((name as HTMLInputElement).value).toBe("Reviewed catalog role");
    expect(
      (
        screen.getByLabelText(
          "I reviewed the permission changes and affected users.",
        ) as HTMLInputElement
      ).checked,
    ).toBe(false);
  });
  it("prevents a permission save when a prerequisite is unchecked", async () => {
    mount();
    fireEvent.click(await screen.findByRole("checkbox", { name: /catalog.read Read catalog/ }));
    expect(screen.getByRole("alert").textContent).toContain("missing prerequisites");
    expect((screen.getByRole("button", { name: "Save role" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(api.patchAccessRole).not.toHaveBeenCalled();
  });
  it("shows system roles as immutable and clones through create", async () => {
    api.getAccessRole.mockResolvedValue({ ...role, is_system: true });
    mount();
    await screen.findByText("This role is immutable. Clone it to create a custom role.");
    expect((screen.getByLabelText("Name") as HTMLInputElement).closest("fieldset")?.disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Clone as new role" }));
    fireEvent.change(screen.getByLabelText("Reason (10–500 characters)"), {
      target: { value: "Create a bounded custom role" },
    });
    fireEvent.click(screen.getByLabelText("I reviewed the permission changes and affected users."));
    api.createAccessRole.mockResolvedValue({ ...role, id: 4, is_system: false });
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));
    await waitFor(() => expect(api.createAccessRole).toHaveBeenCalledOnce());
    expect(api.createAccessRole.mock.calls[0][0]).toMatchObject({
      name: "Limited catalog copy",
      base_role: "catalog_staff",
    });
    expect(api.patchAccessRole).not.toHaveBeenCalled();
  });
  it("blocks archive while users remain assigned", async () => {
    mount();
    const archive = await screen.findByLabelText("Archive role (requires zero assigned users)");
    expect((archive as HTMLInputElement).disabled).toBe(true);
    expect(api.archiveAccessRole).not.toHaveBeenCalled();
  });
  it("disables a no-op save even with a new command reason", async () => {
    mount();
    await screen.findByLabelText("Name");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: role.name } });
    fireEvent.change(screen.getByLabelText("Reason (10–500 characters)"), {
      target: { value: "A reason cannot turn a no-op into a policy change" },
    });
    fireEvent.click(screen.getByLabelText("I reviewed the permission changes and affected users."));
    expect((screen.getByRole("button", { name: "Save role" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(api.patchAccessRole).not.toHaveBeenCalled();
  });
});

import { QueryClientProvider } from "@tanstack/react-query";
import { createTestQueryClient } from "./queryTestUtils";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/i18n";
import QueryProvider from "../src/query/QueryProvider";
import UserAccessEditor from "../src/components/common/UserAccessEditor";
import { RequestError } from "../src/api/client";
import type { AccessRole, EffectiveAccess } from "../src/api/access";
const api = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  canEdit: true,
  principal: "admin:1",
  accessState: "ready",
}));
vi.mock("../src/api/access", () => ({ getTargetAccess: api.read, replaceTargetAccess: api.save }));
vi.mock("../src/hooks/useEffectiveAccess", () => ({
  useEffectiveAccess: () => ({
    principalKey: api.principal,
    state: api.accessState,
    can: () => api.canEdit,
  }),
}));
vi.mock("../src/components/common/SecurityStepUp", () => ({
  default: ({ onVerified }: { onVerified: () => void }) => (
    <button onClick={onVerified}>Complete fresh verification</button>
  ),
}));
const role: AccessRole = {
  id: 1,
  key: "read",
  name: "Read catalog",
  version: 1,
  base_role: "catalog_staff",
  description: null,
  is_system: false,
  archived_at: null,
  permissions: ["catalog.read"],
  assigned_user_count: 1,
};
const roles = [
  role,
  {
    ...role,
    id: 2,
    key: "write",
    name: "Edit catalog",
    permissions: ["catalog.read", "catalog.write"],
  },
];
const access: EffectiveAccess = {
  portal_role: "catalog_staff",
  access_role: role,
  overrides: [],
  effective_permissions: ["catalog.read"],
  access_version: 4,
  policy_state: "valid",
  restrictions: [],
  as_of: "2026-10-29T12:00:00Z",
};
const dirty = vi.fn();
const mount = (canEdit = true) =>
  render(
    <LanguageProvider fixedLanguage="en">
      <QueryProvider>
        <UserAccessEditor
          target={{ kind: "staff", id: 7 }}
          roles={roles}
          canEdit={canEdit}
          onDirtyChange={dirty}
        />
      </QueryProvider>
    </LanguageProvider>,
  );
function reason() {
  return screen
    .getAllByLabelText("Reason (10–500 characters)")
    .find((el) => el.tagName === "TEXTAREA")!;
}
async function draft() {
  await screen.findByText(/Portal persona/);
  fireEvent.change(screen.getByLabelText("Access role", { exact: true }), {
    target: { value: "2" },
  });
  fireEvent.change(reason(), {
    target: { value: "Reviewed delegation and complete exception replacement" },
  });
  fireEvent.click(screen.getByLabelText("Review changes"));
}
describe("versioned per-user access editor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.canEdit = true;
    api.principal = "admin:1";
    api.accessState = "ready";
    api.read.mockResolvedValue(access);
    api.save.mockResolvedValue({ ...access, access_version: 5 });
  });
  afterEach(() => cleanup());
  it("saves the chosen role and complete reasoned deny exceptions", async () => {
    mount();
    await draft();
    fireEvent.click(screen.getByText("Advanced: explicit exceptions"));
    const selector = screen.getByRole("combobox", { name: "Edit product details" });
    fireEvent.change(selector, { target: { value: "deny" } });
    const row = selector.closest("div")!;
    fireEvent.change(within(row).getByRole("textbox"), {
      target: { value: "Deny metadata edits for this assignment" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Search permissions" }), {
      target: { value: "catalog.write" },
    });
    fireEvent.click(screen.getByLabelText("Review changes"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith(
        { kind: "staff", id: 7 },
        {
          expected_version: 4,
          access_role_id: 2,
          overrides: [
            {
              permission: "catalog.write",
              effect: "deny",
              reason: "Deny metadata edits for this assignment",
            },
          ],
          reason: "Reviewed delegation and complete exception replacement",
        },
      ),
    );
    expect(await screen.findByText("Access saved.")).toBeTruthy();
  });
  it("preserves a stale draft, reloads only its version and requires renewed review", async () => {
    api.save.mockRejectedValueOnce(new RequestError("conflict", 409));
    mount();
    await draft();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findAllByText(/Access changed elsewhere/);
    expect((reason() as HTMLTextAreaElement).value).toContain("Reviewed delegation");
    api.read.mockResolvedValue({ ...access, access_version: 5 });
    fireEvent.click(screen.getByRole("button", { name: "Reload current version" }));
    await waitFor(() =>
      expect((screen.getByLabelText("Review changes") as HTMLInputElement).checked).toBe(false),
    );
    expect((screen.getByLabelText("Access role", { exact: true }) as HTMLSelectElement).value).toBe(
      "2",
    );
  });
  it("keeps the draft through a step-up interruption and never silently resubmits", async () => {
    api.save.mockRejectedValueOnce(new RequestError("verify", 403, "ADMIN_STEP_UP_REQUIRED"));
    mount();
    await draft();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Complete fresh verification" }));
    expect((screen.getByLabelText("Review changes") as HTMLInputElement).checked).toBe(false);
    expect(api.save).toHaveBeenCalledOnce();
    expect((reason() as HTMLTextAreaElement).value).toContain("Reviewed delegation");
  });
  it("renders effective access without edit controls for read-only actors", async () => {
    mount(false);
    expect(await screen.findByText(/Effective permissions/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(api.save).not.toHaveBeenCalled();
  });
  it("does not permit a reasonless exception or an unknown role through manipulated inputs", async () => {
    mount();
    await draft();
    const selector = screen.getByRole("combobox", { name: "Edit product details" });
    fireEvent.change(selector, { target: { value: "allow" } });
    fireEvent.click(screen.getByLabelText("Review changes"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(
      await screen.findByText("Select only available permissions and include every prerequisite."),
    ).toBeTruthy();
    expect(api.save).not.toHaveBeenCalled();
  });
  it("ignores a previous principal's late save result", async () => {
    let finish!: (value: EffectiveAccess) => void;
    api.save.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = mount();
    await draft();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    api.principal = "admin:2";
    view.rerender(
      <LanguageProvider fixedLanguage="en">
        <QueryProvider>
          <UserAccessEditor
            target={{ kind: "staff", id: 7 }}
            roles={roles}
            canEdit
            onDirtyChange={dirty}
          />
        </QueryProvider>
      </LanguageProvider>,
    );
    await act(async () => finish({ ...access, access_version: 5 }));
    expect(screen.queryByText("Access saved.")).toBeNull();
    await screen.findByLabelText("Access role", { exact: true });
    expect((reason() as HTMLTextAreaElement).value).toBe("");
  });
  it("hides cached access details after an authoritative denial or identity-read failure", async () => {
    const client = createTestQueryClient();
    const view = render(
      <LanguageProvider fixedLanguage="en">
        <QueryClientProvider client={client}>
          <UserAccessEditor target={{ kind: "staff", id: 7 }} roles={roles} canEdit />
        </QueryClientProvider>
      </LanguageProvider>,
    );
    await screen.findByText(/Effective permissions/);
    api.read.mockRejectedValueOnce(
      new RequestError("permission removed", 403, "INSUFFICIENT_PERMISSION"),
    );
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["target-access"] });
    });
    await screen.findByText("Not authorized");
    expect(screen.queryByText(/Effective permissions/)).toBeNull();
    expect(screen.queryByLabelText("Access role", { exact: true })).toBeNull();
    api.accessState = "unavailable";
    view.rerender(
      <LanguageProvider fixedLanguage="en">
        <QueryClientProvider client={client}>
          <UserAccessEditor target={{ kind: "staff", id: 7 }} roles={roles} canEdit />
        </QueryClientProvider>
      </LanguageProvider>,
    );
    expect(screen.queryByText(/Portal persona/)).toBeNull();
  });

  it("disables an unchanged access replacement even when the reason changes", async () => {
    mount();
    await screen.findByText(/Portal persona/);
    fireEvent.change(screen.getByLabelText("Access role", { exact: true }), {
      target: { value: "1" },
    });
    fireEvent.change(reason(), { target: { value: "New reason with identical access values" } });
    fireEvent.click(screen.getByLabelText("Review changes"));
    expect(
      (screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(api.save).not.toHaveBeenCalled();
  });
});

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import OpenAsDialog from "@/components/OpenAsDialog";

const { start, users } = vi.hoisted(() => ({ start: vi.fn(), users: vi.fn() }));
vi.mock("@alphatrade/shared/auth", () => ({ startSupportSession: start }));
vi.mock("@/hooks/useSuperAdminData", () => ({ useSuperAdminUsers: users }));
const onClose = vi.fn();
const onStepUp = vi.fn();
beforeEach(() => {
  users.mockReturnValue({
    data: {
      items: [
        {
          id: 7,
          auth_user_id: "buyer-7",
          role: "buyer",
          status: "active",
          name: "Reported Buyer",
          email: "buyer@example.test",
        },
      ],
      nextPage: 2,
    },
  });
  start.mockResolvedValue({ code: "handoff-code", portal: "buyer" });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  onClose.mockReset();
  onStepUp.mockReset();
  start.mockReset();
  users.mockReset();
});

function show(targetRole: "buyer" | "admin" | "catalog_staff" = "buyer") {
  render(
    <LanguageProvider>
      <OpenAsDialog targetRole={targetRole} onClose={onClose} onStepUpRequired={onStepUp} />
    </LanguageProvider>,
  );
}
function confirm() {
  fireEvent.click(screen.getByRole("radio"));
  expect(screen.queryByLabelText("Support reason")).toBeNull();
  expect(screen.queryByLabelText("Type OPEN AS to confirm")).toBeNull();
  expect(screen.getByRole("button", { name: "Open in new tab" })).toHaveProperty("disabled", false);
  fireEvent.click(screen.getByRole("button", { name: "Open in new tab" }));
}

describe("Open as picker", () => {
  it("searches and pages existing users without changing dashboard navigation", () => {
    show();
    fireEvent.click(screen.getByRole("radio"));
    fireEvent.change(screen.getByLabelText("Search users"), { target: { value: "reported" } });
    expect(users).toHaveBeenLastCalledWith({ search: "reported", role: "buyer", page: 1 });
    expect(screen.getByRole("button", { name: "Open in new tab" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(users).toHaveBeenLastCalledWith({ search: "reported", role: "buyer", page: 2 });
    expect(screen.getByRole("button", { name: "Open in new tab" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("reserves a new tab synchronously, detaches its opener and hands off only the selected user", async () => {
    const replace = vi.fn();
    const close = vi.fn();
    const tab = { location: { replace }, close, opener: window };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    show();
    confirm();
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(tab.opener).toBeNull();
    expect(start).toHaveBeenCalledWith({
      targetUserId: 7,
      portal: "buyer",
    });
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(expect.stringContaining("#support=handoff-code")),
    );
    expect(onClose).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
  });

  it("filters Catalog Staff and opens the Admin portal with a separate target role", async () => {
    users.mockReturnValue({
      data: {
        items: [
          {
            id: 17,
            auth_user_id: "staff-17",
            role: "catalog_staff",
            status: "active",
            name: "Catalog Operator",
            email: "staff@example.test",
          },
          {
            id: 18,
            auth_user_id: "admin-18",
            role: "admin",
            status: "active",
            name: "Unrelated Admin",
          },
          {
            id: 19,
            auth_user_id: "",
            role: "catalog_staff",
            status: "active",
            name: "Unlinked Catalog Staff",
          },
        ],
      },
    });
    start.mockResolvedValue({ code: "staff-handoff", portal: "admin" });
    const replace = vi.fn();
    vi.spyOn(window, "open").mockReturnValue({
      location: { replace },
      close: vi.fn(),
      opener: window,
    } as unknown as Window);
    show("catalog_staff");

    expect(screen.getByRole("dialog", { name: "Open as Catalog Staff" })).toBeTruthy();
    expect(users).toHaveBeenCalledWith({ search: "", role: "catalog_staff", page: 1 });
    expect(screen.getByText("Catalog Operator")).toBeTruthy();
    expect(screen.queryByText("Unrelated Admin")).toBeNull();
    expect(screen.queryByText("Unlinked Catalog Staff")).toBeNull();
    fireEvent.click(screen.getByRole("radio"));
    fireEvent.click(screen.getByRole("button", { name: "Open in new tab" }));

    await waitFor(() =>
      expect(start).toHaveBeenCalledWith({
        targetUserId: 17,
        portal: "admin",
        targetRole: "catalog_staff",
      }),
    );
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(expect.stringContaining("#support=staff-handoff")),
    );
  });

  it("handles blocked popups without issuing a support grant", () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    show();
    confirm();
    expect(screen.getByRole("alert").textContent).toContain("Allow pop-ups");
    expect(start).not.toHaveBeenCalled();
  });

  it("shows a recoverable user-list error", () => {
    const refetch = vi.fn();
    users.mockReturnValue({ isError: true, isLoading: false, refetch });
    show();
    expect(screen.getByRole("alert").textContent).toContain("Could not load users");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("closes the placeholder and requests fresh elevation when required", async () => {
    const close = vi.fn();
    vi.spyOn(window, "open").mockReturnValue({ opener: window, close } as unknown as Window);
    start.mockRejectedValue(new Error("SUPER_ADMIN_STEP_UP_REQUIRED"));
    show();
    confirm();
    await waitFor(() => expect(onStepUp).toHaveBeenCalledOnce());
    expect(close).toHaveBeenCalledOnce();
  });
});

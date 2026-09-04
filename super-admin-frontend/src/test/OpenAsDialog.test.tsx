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

function show() {
  render(
    <LanguageProvider>
      <OpenAsDialog portal="buyer" onClose={onClose} onStepUpRequired={onStepUp} />
    </LanguageProvider>,
  );
}
function confirm() {
  fireEvent.click(screen.getByRole("radio"));
  fireEvent.change(screen.getByLabelText("Support reason"), {
    target: { value: "Reproduce reported order issue" },
  });
  fireEvent.change(screen.getByLabelText("Type OPEN AS to confirm"), {
    target: { value: "OPEN AS" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Open in new tab" }));
}

describe("Open as picker", () => {
  it("searches and pages existing users without changing dashboard navigation", () => {
    show();
    fireEvent.change(screen.getByLabelText("Search users"), { target: { value: "reported" } });
    expect(users).toHaveBeenLastCalledWith({ search: "reported", role: "buyer", page: 1 });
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
      reason: "Reproduce reported order issue",
      confirmation: "OPEN AS",
    });
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(expect.stringContaining("#support=handoff-code")),
    );
    expect(onClose).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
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

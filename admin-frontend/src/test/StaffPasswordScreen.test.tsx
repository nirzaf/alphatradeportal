import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import StaffPasswordScreen from "../components/auth/StaffPasswordScreen";
const mocks = vi.hoisted(() => ({ complete: vi.fn(), refresh: vi.fn(), logout: vi.fn() }));
vi.mock("@alphatrade/shared/auth", () => ({
  completeStaffPassword: mocks.complete,
  useAuth: () => ({ refreshUser: mocks.refresh, logout: mocks.logout }),
  PASSWORD_MIN_LENGTH: 8,
  PASSWORD_MAX_LENGTH: 20,
}));
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.complete.mockResolvedValue(undefined);
  mocks.refresh.mockResolvedValue(undefined);
});
function setup(password = "OwnPassword12!", confirmation = password) {
  render(
    <LanguageProvider>
      <StaffPasswordScreen />
    </LanguageProvider>,
  );
  fireEvent.change(screen.getByLabelText("Initial password", { exact: true }), {
    target: { value: "TemporaryPass12!" },
  });
  fireEvent.change(screen.getByLabelText("New password", { exact: true }), {
    target: { value: password },
  });
  fireEvent.change(screen.getByLabelText("Confirm password", { exact: true }), {
    target: { value: confirmation },
  });
  fireEvent.click(screen.getByRole("button", { name: "Set password and open dashboard" }));
}
it("requires matching passwords and rejects reusing the temporary password", () => {
  setup("OwnPassword12!", "DifferentPass12!");
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(mocks.complete).not.toHaveBeenCalled();
  cleanup();
  setup("TemporaryPass12!");
  expect(screen.getByRole("alert").textContent).toContain("different");
  expect(mocks.complete).not.toHaveBeenCalled();
});
it("refreshes account state only after successful setup and clears credential inputs", async () => {
  setup();
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
  expect(mocks.complete).toHaveBeenCalledWith("TemporaryPass12!", "OwnPassword12!");
  expect(
    (screen.getByLabelText("Initial password", { exact: true }) as HTMLInputElement).value,
  ).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Logout" }));
  expect(mocks.logout).toHaveBeenCalled();
});
it("keeps the setup gate visible after failure and allows correction", async () => {
  mocks.complete.mockRejectedValueOnce(new Error("INVALID_CURRENT_PASSWORD"));
  setup();
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("current password"));
  expect(mocks.refresh).not.toHaveBeenCalled();
});

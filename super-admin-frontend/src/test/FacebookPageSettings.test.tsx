import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RequestError } from "@alphatrade/shared/api";
import FacebookPageSettings from "@/components/FacebookPageSettings";
import * as api from "@/api/superAdmin";
vi.mock("@/api/superAdmin", () => ({ facebookMonitors: vi.fn(), verifyFacebookPage: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const now = new Date().toISOString();
const page: api.PageMonitor = {
  pageId: "1234567890123456789",
  pageName: "Example Page",
  connectedAt: "2025-11-01T12:00:00Z",
  connectionUpdatedAt: now,
  hasStoredAuthorization: true,
  verifiedAt: now,
  health: {
    status: "ready",
    pageId: "1234567890123456789",
    checkedAt: now,
    connectionUpdatedAt: now,
    checks: [],
    expiresAt: null,
    dataAccessExpiresAt: "2099-12-13T11:22:00Z",
  },
};
function show() {
  const step = vi.fn();
  render(<FacebookPageSettings onStepUpRequired={step} />);
  fireEvent.click(screen.getByRole("button", { name: "View Page status" }));
  return step;
}
it("distinguishes data expiry, reports last verification and refreshes without OAuth", async () => {
  vi.mocked(api.facebookMonitors)
    .mockResolvedValueOnce([page])
    .mockResolvedValueOnce([
      { ...page, health: { ...page.health!, status: "permission_missing" } },
    ]);
  show();
  expect(await screen.findByText("Verified by Meta")).not.toBeNull();
  expect(screen.getByText(/13 Dec 2099/)).not.toBeNull();
  expect(screen.getByText("Not reported")).not.toBeNull();
  expect(screen.getByText(/01 Nov 2025/)).not.toBeNull();
  expect(
    screen.getByRole("link", { name: "Reconnect in Marketing Hub" }).getAttribute("href"),
  ).toEqual(expect.stringContaining("section=business-content&marketingTab=connections"));
  const button = screen.getByRole("button", { name: "Check access for Example Page" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(await screen.findByText("Review Page publishing permissions")).not.toBeNull();
  expect(api.verifyFacebookPage).toHaveBeenCalledExactlyOnceWith(
    page.pageId,
    expect.any(AbortSignal),
  );
});
it("removes protected results on loss of elevation and never reveals provider text", async () => {
  vi.mocked(api.facebookMonitors)
    .mockResolvedValueOnce([page])
    .mockRejectedValueOnce(
      new RequestError("sensitive", 403, "SUPER_ADMIN_STEP_UP_REQUIRED", null),
    );
  const step = show();
  await screen.findByText("Example Page");
  fireEvent.click(screen.getByText("Refresh Page status"));
  await screen.findByRole("alert");
  expect(step).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Example Page")).toBeNull();
  expect(screen.queryByText(/sensitive/)).toBeNull();
});
it("does not infer success from ciphertext, stale results or expired deadlines", async () => {
  vi.mocked(api.facebookMonitors)
    .mockResolvedValueOnce([{ ...page, health: null }])
    .mockResolvedValueOnce([{ ...page, health: { ...page.health!, checkedAt: page.connectedAt } }])
    .mockResolvedValueOnce([{ ...page, health: { ...page.health!, expiresAt: page.connectedAt } }]);
  show();
  await screen.findByText("Awaiting first check");
  fireEvent.click(screen.getByText("Refresh Page status"));
  await screen.findByText(/Last check is stale/);
  fireEvent.click(screen.getByText("Refresh Page status"));
  await screen.findByText(/deadline passed/);
  expect(screen.queryByText("Verified by Meta")).toBeNull();
});
it("shows the empty state and an explicit connection link", async () => {
  vi.mocked(api.facebookMonitors).mockResolvedValue([]);
  show();
  await screen.findByText("No connected Facebook Pages.");
  expect(screen.getByRole("link", { name: "Connect in Marketing Hub" })).not.toBeNull();
  expect(api.verifyFacebookPage).not.toHaveBeenCalled();
});

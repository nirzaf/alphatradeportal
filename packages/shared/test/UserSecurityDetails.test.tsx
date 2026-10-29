import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import QueryProvider from "../src/query/QueryProvider";
import { LanguageProvider } from "../src/i18n";
import UserSecurityDetails from "../src/components/common/UserSecurityDetails";
import { RequestError } from "../src/api/client";
import type { SecuritySummary } from "../src/api/access";
const api = vi.hoisted(() => ({ summary: vi.fn(), activity: vi.fn(), can: true }));
vi.mock("../src/api/access", () => ({
  getSecuritySummary: api.summary,
  getRecordedActivity: api.activity,
}));
vi.mock("../src/hooks/useEffectiveAccess", () => ({
  useEffectiveAccess: () => ({ principalKey: "admin:7", state: "ready", can: () => api.can }),
}));
vi.mock("../src/components/common/UserAccessEditor", () => ({
  default: ({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) => (
    <button onClick={() => onDirtyChange(true)}>Edit access draft</button>
  ),
}));
vi.mock("../src/components/common/AccountSecurityPanel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/components/common/AccountSecurityPanel")>()),
  default: () => <p>Scoped session panel</p>,
}));
const summary: SecuritySummary = {
  id: 9,
  name: "Operator",
  email: "operator@example.test",
  portal_role: "catalog_staff",
  status: "active",
  access: null,
  last_active_at: null,
  active_session_count: 0,
  sessions_availability: "available",
  audited_actions_30d: 0,
  activity_availability: "available",
  as_of: "2026-10-29T12:00:00Z",
};
const mount = () =>
  render(
    <LanguageProvider fixedLanguage="en">
      <QueryProvider>
        <UserSecurityDetails target={{ kind: "staff", id: 9 }} />
      </QueryProvider>
    </LanguageProvider>,
  );
describe("scoped security details", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.can = true;
    api.summary.mockResolvedValue(summary);
    api.activity.mockResolvedValue({
      items: [
        {
          id: 1,
          event_type: "access_updated",
          source: "business",
          outcome: "success",
          created_at: summary.as_of,
          actor_id: 7,
          target_id: 9,
          reason: "Reviewed delegation",
        },
      ],
      total: 12,
      page: 1,
      limit: 10,
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  it("distinguishes zero recorded activity from unavailable metrics and loads only the selected authorized tab", async () => {
    mount();
    await screen.findByText("Operator");
    expect(api.activity).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sessions" }));
    expect(await screen.findByText("Scoped session panel")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Recorded activity" }));
    expect(await screen.findByText("access_updated")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(api.activity).toHaveBeenLastCalledWith(
        { kind: "staff", id: 9 },
        2,
        expect.any(AbortSignal),
      ),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Previous" }));
    await waitFor(() => expect(api.activity.mock.calls.length).toBeGreaterThan(1));
  });
  it("does not fetch unauthorized session or activity sections", async () => {
    api.can = false;
    api.summary.mockResolvedValue({
      ...summary,
      active_session_count: null,
      audited_actions_30d: null,
      sessions_availability: "not_authorized",
      activity_availability: "not_authorized",
    });
    mount();
    await screen.findByText("Operator");
    fireEvent.click(screen.getByRole("button", { name: "Sessions" }));
    expect(await screen.findByText("Not authorized")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Recorded activity" }));
    expect(api.activity).not.toHaveBeenCalled();
  });
  it("keeps access drafts on cancelled tab navigation and discards only after assent", async () => {
    mount();
    await screen.findByText("Operator");
    fireEvent.click(screen.getByRole("button", { name: "Access" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit access draft" }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    expect(screen.getByRole("button", { name: "Edit access draft" })).toBeTruthy();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    expect(screen.getByText("Operator")).toBeTruthy();
    expect(confirm).toHaveBeenCalledTimes(2);
  });
  it("offers retry for summary failures and reports activity errors safely", async () => {
    api.summary.mockRejectedValueOnce(new RequestError("offline", 503));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByText("Operator");
    api.activity.mockRejectedValueOnce(new RequestError("denied", 403));
    fireEvent.click(screen.getByRole("button", { name: "Recorded activity" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Not authorized");
  });
  it("labels an empty target-security feed separately from actor action metrics", async () => {
    api.activity.mockResolvedValue({ items: [], total: 0, page: 1, limit: 10 });
    mount();
    await screen.findByText("Operator");
    fireEvent.click(screen.getByRole("button", { name: "Recorded activity" }));
    expect(await screen.findByText("No recorded security events for this account.")).toBeTruthy();
    expect(
      screen.getByText(
        "Security events about this account. The 30-day action count measures recorded actions performed by the account.",
      ),
    ).toBeTruthy();
  });
});

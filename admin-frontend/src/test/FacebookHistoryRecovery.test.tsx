import { LanguageProvider } from "@alphatrade/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FacebookPagePublishing from "@/components/dashboard/FacebookPagePublishing";

const api = vi.hoisted(() => ({
  listFacebookPublicationHistory: vi.fn(),
  listFacebookPages: vi.fn(),
  startFacebookOAuth: vi.fn(),
  previewFacebookDraft: vi.fn(),
  publishFacebookPage: vi.fn(),
}));

vi.mock("@/api/facebookPublishing", () => api);
vi.mock("@alphatrade/shared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    state: "ready",
    principalKey: "history-test-admin",
    data: { access_version: 1 },
    can: () => true,
  }),
}));

const attempt = {
  pageId: "111111111111111111",
  pageName: "Synthetic tea page",
  revisionId: "00000000-0000-4000-8000-000000000123",
  revisionVersion: 3,
  operationId: "00000000-0000-4000-8000-000000000456",
  attemptNumber: 1,
  productName: "Ceylon Tea",
  submittedBy: "Marketing Admin",
  language: "ta",
  status: "failed",
  retryable: false,
  errorCode: "session_expired",
  createdAt: "2026-11-07T16:22:03Z",
};

const counts = { published: 1, failed: 1, publishing: 0, unknown: 0 };
const locationSearch = () => new URLSearchParams(screen.getByTestId("search").textContent ?? "");
function CurrentLocation() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function openHistory(filters = "") {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[`/?section=business-content&marketingTab=history${filters}`]}>
        <LanguageProvider fixedLanguage="en">
          <CurrentLocation />
          <FacebookPagePublishing tab="history" language="en" />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
  api.listFacebookPages.mockResolvedValue({
    canConnect: true,
    pages: [{ pageId: attempt.pageId, pageName: attempt.pageName, connectedAt: attempt.createdAt }],
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("Facebook history shortcuts", () => {
  it("toggles server attempt counts without changing other URL filters or sending a post", async () => {
    api.listFacebookPublicationHistory.mockResolvedValue({
      items: [],
      total: 0,
      statusCounts: { published: 0, failed: 0, publishing: 0, unknown: 0 },
    });
    openHistory("&marketingHistorySearch=Tea&marketingHistoryLanguage=ta");
    const status = { name: "Not published: 0" };
    fireEvent.click(await screen.findByRole("button", status));
    const filtered = await screen.findByRole("button", { ...status, pressed: true });
    expect(locationSearch().get("marketingHistoryStatus")).toBe("failed");
    expect(api.listFacebookPublicationHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "failed", language: "ta", productSearch: "Tea" }),
      expect.anything(),
    );
    fireEvent.click(filtered);
    await screen.findByRole("button", { ...status, pressed: false });
    expect(locationSearch().has("marketingHistoryStatus")).toBe(false);
    expect(locationSearch().get("marketingHistoryLanguage")).toBe("ta");
    expect(screen.getByText("No publishing attempts match these filters.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(
      await screen.findByText("No Facebook publication attempts have been recorded."),
    ).toBeTruthy();
    expect(locationSearch().toString()).toBe("section=business-content&marketingTab=history");
    expect(api.publishFacebookPage).not.toHaveBeenCalled();
  });

  it("opens the same Page and revision across hidden statuses without reconnecting or retrying", async () => {
    const older = { ...attempt, retryAvailability: "not_current" };
    const postUrl = "https://www.facebook.com/111111111111111111_123";
    api.listFacebookPublicationHistory
      .mockResolvedValueOnce({ items: [older], total: 1, statusCounts: counts })
      .mockResolvedValueOnce({
        items: [
          { ...attempt, operationId: "newer", attemptNumber: 2, status: "published", postUrl },
          older,
        ],
        total: 2,
        statusCounts: counts,
      });
    openHistory(
      "&marketingHistoryStatus=failed&marketingHistoryLanguage=ta&marketingHistorySearch=Tea&marketingHistoryProductId=12&marketingHistoryFrom=2026-11-01T00:00:00Z",
    );
    const link = await screen.findByRole("link", { name: "View attempts for this post" });
    expect(screen.queryByRole("button", { name: "Refresh Page connection" })).toBeNull();
    fireEvent.click(link);
    expect(
      (await screen.findByRole("link", { name: "Open published post" })).getAttribute("href"),
    ).toBe(postUrl);
    expect(api.listFacebookPublicationHistory).toHaveBeenLastCalledWith(
      { limit: 25, pageId: attempt.pageId, revisionId: attempt.revisionId },
      expect.anything(),
    );
    expect(locationSearch().get("marketingHistoryRevisionId")).toBe(attempt.revisionId);
    expect(screen.queryByRole("link", { name: "View attempts for this post" })).toBeNull();
    expect(api.startFacebookOAuth).not.toHaveBeenCalled();
    expect(api.previewFacebookDraft).not.toHaveBeenCalled();
    expect(api.publishFacebookPage).not.toHaveBeenCalled();
  });

  it.each([
    ["not_authorized", false, false],
    ["eligible", true, false],
    ["reconnect_required", false, true],
  ] as const)(
    "uses current server recovery eligibility for an old expired Page (%s)",
    async (retryAvailability, retryable, reconnect) => {
      api.listFacebookPublicationHistory.mockResolvedValue({
        items: [{ ...attempt, retryAvailability, retryable }],
        total: 1,
      });
      openHistory();
      await screen.findByText("The Page connection had expired at the time of this attempt.");
      await waitFor(() => {
        expect(Boolean(screen.queryByRole("button", { name: "Refresh Page connection" }))).toBe(
          reconnect,
        );
        expect(Boolean(screen.queryByRole("button", { name: "Review and prepare retry" }))).toBe(
          retryable,
        );
      });
      expect(api.publishFacebookPage).not.toHaveBeenCalled();
      expect(api.startFacebookOAuth).not.toHaveBeenCalled();
    },
  );
});

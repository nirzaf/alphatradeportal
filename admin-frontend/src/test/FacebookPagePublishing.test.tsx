import { useState } from "react";
import { saveFacebookOAuthReturn } from "@/components/dashboard/facebookOAuthReturn";
import type { MarketingTab } from "@/components/dashboard/adminDashboardQuery";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FacebookPublication } from "@/api/facebookPublishing";
import useFacebookPublishing from "@/hooks/useFacebookPublishing";
import type { PromotionRevision } from "@/api/promotions";
import FacebookPagePublishing, {
  type QuickReview,
} from "@/components/dashboard/FacebookPagePublishing";

const mocks = vi.hoisted(() => ({
  listPages: vi.fn(),
  startOAuth: vi.fn(),
  candidates: vi.fn(),
  completeOAuth: vi.fn(),
  disconnect: vi.fn(),
  checkPage: vi.fn(),
  getPublication: vi.fn(),
  listHistory: vi.fn(),
  preview: vi.fn(),
  publish: vi.fn(),
  access: vi.fn(),
}));

vi.mock("@/api/facebookPublishing", () => ({
  checkFacebookPage: mocks.checkPage,
  listFacebookPages: mocks.listPages,
  startFacebookOAuth: mocks.startOAuth,
  listFacebookOAuthCandidates: mocks.candidates,
  completeFacebookOAuth: mocks.completeOAuth,
  disconnectFacebookPage: mocks.disconnect,
  getFacebookPublication: mocks.getPublication,
  listFacebookPublicationHistory: mocks.listHistory,
  previewFacebookDraft: mocks.preview,
  publishFacebookPage: mocks.publish,
}));

vi.mock("@alphatrade/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@alphatrade/shared")>();
  return {
    ...actual,
    useEffectiveAccess: () => mocks.access(),
  };
});

const revision: PromotionRevision = {
  draftId: "draft-1",
  revisionId: "00000000-0000-4000-8000-000000000010",
  version: 1,
  createdBy: "2",
  createdAt: "2026-11-01T06:00:00Z",
  productId: 7,
  productName: "Integration tea",
  assetUrl: "https://cdn.example.test/tea.webp",
  destinationUrl: "https://alphatradecentre.com/?product=7",
  captionEn: "Fresh tea",
  captionTa: "புதிய தேநீர்",
  captionSi: "නැවුම් තේ",
  campaignType: "promotional_offers",
  audience: {},
  status: "approved",
  latestReason: "Independent approval",
  contentHash: "a".repeat(64),
};

function historyItem(overrides: Record<string, unknown> = {}) {
  return {
    operationId: "history-op-1",
    pageId: "123",
    revisionId: revision.revisionId,
    language: "en",
    status: "failed",
    postUrl: null,
    errorCode: "provider_rejected",
    retryable: false,
    correlationId: "publish-ref-1234",
    attemptNumber: 1,
    retryOfOperationId: null,
    createdAt: "2026-11-01T06:00:00Z",
    productName: "Integration tea",
    revisionVersion: 3,
    pageName: "AlphaTrade Page",
    submittedBy: "Marketing Admin",
    ...overrides,
  };
}

function RouterLocation() {
  const location = useLocation();
  return (
    <output data-testid="router-location">
      {location.pathname + location.search + location.hash}
    </output>
  );
}

function renderPublishing(initialEntry = "/", selected = revision, tab?: MarketingTab) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LanguageProvider fixedLanguage="en">
          <RouterLocation />
          <FacebookPagePublishing revision={selected} language="en" tab={tab} />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}

function QuickReviewHarness({
  consume,
  overrides,
  editingRevisionId,
}: {
  consume: () => void;
  overrides?: Partial<QuickReview>;
  editingRevisionId?: string;
}) {
  const [review, setReview] = useState<QuickReview>();
  const [saved, setSaved] = useState(false);
  return (
    <FacebookPagePublishing
      tab="quick-publish"
      language="en"
      onLanguageChange={() => {}}
      revision={saved ? { ...revision, status: "draft" } : undefined}
      editingRevisionId={saved ? undefined : editingRevisionId}
      quickReview={review}
      onQuickReviewConsumed={() => {
        consume();
        setReview(undefined);
      }}
      quickPreview={(pageName) => <p aria-label={pageName}>Draft content</p>}
      quickEditor={(target) => (
        <>
          <input aria-label="Editor" />
          {target && !saved && (
            <button
              type="button"
              onClick={() => {
                setSaved(true);
                setReview({ ...target, revisionId: revision.revisionId, ...overrides });
              }}
            >
              Save &amp; preview
            </button>
          )}
        </>
      )}
    />
  );
}

function renderQuick(overrides?: Partial<QuickReview>, editingRevisionId?: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const consume = vi.fn();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter
        initialEntries={[
          "/?section=business-content&marketingTab=quick-publish&marketingHistoryLanguage=ta",
        ]}
      >
        <LanguageProvider fixedLanguage="en">
          <QuickReviewHarness
            consume={consume}
            overrides={overrides}
            editingRevisionId={editingRevisionId}
          />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, queryClient, consume };
}

const signedDetails = {
  pageId: "123",
  pageName: "AlphaTrade Page",
  imageUrl: revision.assetUrl,
  caption: revision.captionEn,
  link: revision.destinationUrl,
  language: "en",
  previewToken: "synthetic-preview",
};

function renderConnectionOnly() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <LanguageProvider fixedLanguage="en">
          <FacebookPagePublishing language="en" />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}

function markReviewedImageLoaded(dialog: HTMLElement) {
  fireEvent.load(within(dialog).getByRole("img"));
}

function ConcurrentPublishHarness() {
  const controller = useFacebookPublishing(revision.revisionId);
  return (
    <button
      type="button"
      onClick={() => {
        void controller.publish({
          operationId: "concurrent-operation-1",
          pageId: "123",
          revisionId: revision.revisionId,
          language: "en",
        });
        void controller.publish({
          operationId: "concurrent-operation-2",
          pageId: "123",
          revisionId: revision.revisionId,
          language: "en",
        });
      }}
    >
      Send concurrent intents
    </button>
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
  mocks.access.mockReturnValue({
    state: "ready",
    principalKey: "test-admin-session",
    data: { access_version: 1 },
    can: () => true,
  });
  mocks.listPages.mockResolvedValue({
    canConnect: true,
    pages: [{ pageId: "123", pageName: "AlphaTrade Page", connectedAt: "2026-11-01T00:00:00Z" }],
  });
  mocks.startOAuth.mockResolvedValue({ authorizeUrl: "https://www.facebook.com/oauth" });
  mocks.candidates.mockResolvedValue({ pages: [{ pageId: "456", pageName: "Second Page" }] });
  mocks.completeOAuth.mockResolvedValue({
    pageId: "456",
    pageName: "Second Page",
    connectedAt: "2026-11-01T00:00:00Z",
  });
  mocks.disconnect.mockResolvedValue(undefined);
  mocks.checkPage.mockResolvedValue({
    pageId: "123",
    connectionUpdatedAt: "2026-11-01T00:00:00Z",
    checkedAt: "2026-11-01T00:01:00Z",
    status: "ready",
    checks: [],
  });
  mocks.getPublication.mockResolvedValue({ publication: null });
  mocks.listHistory.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
  mocks.publish.mockResolvedValue({
    operationId: "operation-1",
    pageId: "123",
    revisionId: revision.revisionId,
    status: "published",
    postUrl: "https://www.facebook.com/123_789",
    errorCode: null,
  });
  vi.stubGlobal("crypto", { randomUUID: () => "operation-1" });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe("Facebook Page publishing", () => {
  it("uses URL-owned history filters, server attempt counts, and cursor reads", async () => {
    mocks.listHistory.mockResolvedValue({
      items: [],
      total: 7,
      limit: 25,
      offset: 0,
      nextCursor: null,
      statusCounts: { published: 2, failed: 3, publishing: 1, unknown: 1 },
    });
    renderPublishing("/?section=business-content&marketingTab=history");

    expect(await screen.findByText(/Published: 2/)).toBeTruthy();
    fireEvent.change(await screen.findByLabelText("Filter by attempt status"), {
      target: { value: "unknown" },
    });
    await waitFor(() =>
      expect(screen.getByTestId("router-location").textContent).toContain(
        "marketingHistoryStatus=unknown",
      ),
    );
    await waitFor(() =>
      expect(mocks.listHistory).toHaveBeenLastCalledWith(
        { limit: 25, status: "unknown" },
        expect.anything(),
      ),
    );
  });

  it("shows saved publishing history and verified post links", async () => {
    mocks.listHistory.mockResolvedValueOnce({
      items: [
        {
          operationId: "history-op-1",
          pageId: "123",
          revisionId: revision.revisionId,
          language: "en",
          status: "published",
          postUrl: "https://www.facebook.com/123_456",
          errorCode: null,
          retryable: false,
          correlationId: "publish-ref-1234",
          attemptNumber: 1,
          retryOfOperationId: null,
          createdAt: "2026-11-01T06:00:00Z",
          productName: "Integration tea",
          revisionVersion: 3,
          pageName: "AlphaTrade Page",
          submittedBy: "Marketing Admin",
        },
      ],
      total: 1,
      limit: 25,
      offset: 0,
    });
    renderConnectionOnly();

    const history = await screen.findByRole("list", { name: "Facebook publishing history" });
    expect(
      within(history).getByRole("heading", { name: /Integration tea · Saved revision 3/ }),
    ).toBeTruthy();
    expect(within(history).getByText("Marketing Admin")).toBeTruthy();
    expect(within(history).getByText("Published")).toBeTruthy();
    expect(
      within(history).getByRole("link", { name: "Open published post" }).getAttribute("href"),
    ).toBe("https://www.facebook.com/123_456");
  });

  it("keeps an unconfirmed attempt blocked and offers status and Page checks only", async () => {
    mocks.listHistory.mockResolvedValueOnce({
      items: [
        {
          operationId: "unknown-op-1",
          pageId: "123",
          revisionId: revision.revisionId,
          language: "en",
          status: "unknown",
          postUrl: null,
          errorCode: "publication_unconfirmed",
          retryable: false,
          correlationId: "publish-ref-unknown",
          attemptNumber: 1,
          retryOfOperationId: null,
          createdAt: "2026-11-01T06:00:00Z",
          productName: "Integration tea",
          revisionVersion: 3,
          pageName: "AlphaTrade Page",
          submittedBy: "Marketing Admin",
        },
      ],
      total: 1,
      limit: 25,
      offset: 0,
    });
    renderConnectionOnly();

    await waitFor(() => expect(mocks.listHistory).toHaveBeenCalled());
    expect(mocks.listHistory).toHaveBeenLastCalledWith({ limit: 25 }, expect.anything());
    await waitFor(() => expect(screen.getAllByText("Publication unconfirmed")).toHaveLength(2));
    expect(screen.getByText(/never sent again automatically/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Page to check" }).getAttribute("href")).toBe(
      "https://www.facebook.com/123",
    );
    expect(screen.getByRole("button", { name: "Check status" })).toBeTruthy();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy reference" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("publish-ref-unknown"));
    expect(await screen.findByText("Reference copied.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Review and prepare retry" })).toBeNull();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("directs a confirmed non-retryable failure to the saved revision list", async () => {
    mocks.listHistory.mockResolvedValueOnce({
      items: [
        {
          operationId: "rejected-op-1",
          pageId: "123",
          revisionId: revision.revisionId,
          language: "en",
          status: "failed",
          postUrl: null,
          errorCode: "media_rejected",
          retryable: false,
          correlationId: "publish-ref-1234",
          attemptNumber: 1,
          retryOfOperationId: null,
          createdAt: "2026-11-01T06:00:00Z",
          productName: "Integration tea",
          revisionVersion: 3,
          pageName: "AlphaTrade Page",
          submittedBy: "Marketing Admin",
        },
      ],
      total: 1,
      limit: 25,
      offset: 0,
    });
    renderConnectionOnly();

    const history = await screen.findByRole("list", { name: "Facebook publishing history" });
    expect(within(history).getByText(/Facebook rejected the image/)).toBeTruthy();
    expect(
      within(history).getByRole("link", { name: "Review saved revisions" }).getAttribute("href"),
    ).toBe(
      `/?section=business-content&marketingTab=history&marketingRevisionId=${revision.revisionId}`,
    );
    expect(within(history).queryByRole("button", { name: "Review and prepare retry" })).toBeNull();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("refreshes once when the server retry wait expires without publishing", async () => {
    mocks.listHistory.mockResolvedValue({
      items: [
        historyItem({
          retryable: false,
          retryAvailability: "wait",
          retryAvailableAt: new Date(Date.now() - 1000).toISOString(),
          errorCode: "rate_limited",
        }),
      ],
      total: 1,
      limit: 25,
      offset: 0,
    });
    renderConnectionOnly();

    expect(await screen.findByText(/The wait has ended/)).toBeTruthy();
    await waitFor(() => expect(mocks.listHistory).toHaveBeenCalledTimes(2));
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Review and prepare retry" })).toBeNull();
  });

  it("explains sanitized provider failure categories and in-progress status", async () => {
    const reasons = [
      ["session_expired", "The Facebook Page session expired."],
      ["permission_missing", "Page publishing permission is missing."],
      ["media_rejected", "Facebook rejected the image."],
      ["rate_limited", "Facebook rate limited this request."],
      ["provider_response_invalid", "Facebook returned an unreadable response."],
      ["provider_unavailable", "Facebook did not confirm the result."],
      ["publication_unconfirmed", "The result could not be confirmed."],
      ["other_sanitized_code", "Facebook rejected the request."],
    ] as const;
    mocks.listHistory.mockResolvedValueOnce({
      items: [
        ...reasons.map(([errorCode], index) =>
          historyItem({ operationId: `failed-${index}`, errorCode }),
        ),
        historyItem({ operationId: "currently-publishing", status: "publishing", errorCode: null }),
      ],
      total: reasons.length + 1,
      limit: 25,
      offset: 0,
    });
    renderConnectionOnly();

    for (const [, expected] of reasons) {
      expect(
        await screen.findByText(new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))),
      ).toBeTruthy();
    }
    expect(screen.getByLabelText("Publishing")).toBeTruthy();
  });

  it.each([
    ["FACEBOOK_PREVIEW_STALE", 409, "This preview is no longer valid"],
    ["FACEBOOK_PAGE_RECONNECT_REQUIRED", 409, "Reconnect the Facebook Page"],
    ["FACEBOOK_RETRY_WAIT", 429, "Wait at least one minute"],
    ["FACEBOOK_RETRY_NOT_AVAILABLE", 409, "no longer eligible for retry"],
    ["FACEBOOK_PUBLICATION_ALREADY_ATTEMPTED", 409, "no longer eligible for retry"],
    ["UNKNOWN_SERVER_ERROR", 503, "No post was sent from this preview."],
    ["UNKNOWN_TIMEOUT", 408, "No post was sent from this preview."],
    ["FACEBOOK_VALIDATION_FAILED", 422, "Could not complete the Facebook Page action"],
  ])("does not publish when retry preparation returns %s", async (code, status, message) => {
    mocks.listHistory.mockResolvedValueOnce({
      items: [historyItem({ retryable: true, errorCode: "rate_limited" })],
      total: 1,
      limit: 25,
      offset: 0,
    });
    mocks.preview.mockRejectedValueOnce(new RequestError("redacted", status, code));
    renderConnectionOnly();

    fireEvent.click(await screen.findByRole("button", { name: "Review and prepare retry" }));

    expect((await screen.findByRole("alert")).textContent).toContain(message);
    expect(mocks.preview).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("refreshes failed history reads and loads older attempts on request", async () => {
    mocks.listHistory
      .mockRejectedValueOnce(new Error("private transport detail"))
      .mockResolvedValueOnce({
        items: [historyItem({ operationId: "newest-attempt" })],
        total: 2,
        limit: 25,
        offset: 0,
        nextCursor: {
          beforeCreatedAt: "2026-12-01T00:00:00Z",
          beforeOperationId: "00000000-0000-4000-8000-000000000010",
        },
      })
      .mockResolvedValueOnce({
        items: [
          historyItem({
            operationId: "older-attempt",
            revisionId: "00000000-0000-4000-8000-000000000020",
            productName: "Older tea",
          }),
        ],
        total: 2,
        limit: 25,
        offset: 0,
        nextCursor: null,
      });
    renderConnectionOnly();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not refresh publishing history",
    );
    expect(screen.getByRole("alert").textContent).not.toContain("private transport detail");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(
      await screen.findByRole("heading", { name: /Integration tea · Saved revision/ }),
    ).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Load older attempts" }));
    await waitFor(() => expect(mocks.listHistory).toHaveBeenCalledTimes(3));
    expect(await screen.findByRole("heading", { name: /Older tea · Saved revision/ })).toBeTruthy();
    expect(mocks.listHistory).toHaveBeenLastCalledWith(
      {
        limit: 25,
        beforeCreatedAt: "2026-12-01T00:00:00Z",
        beforeOperationId: "00000000-0000-4000-8000-000000000010",
      },
      expect.anything(),
    );
  });

  it("keeps a failed retry outcome unconfirmed and never replays it", async () => {
    vi.stubGlobal("crypto", {
      randomUUID: () => "00000000-0000-4000-8000-000000000111",
    });
    mocks.listHistory
      .mockResolvedValueOnce({
        items: [historyItem({ retryable: true, errorCode: "rate_limited" })],
        total: 1,
        limit: 25,
        offset: 0,
      })
      .mockResolvedValueOnce({
        items: [historyItem({ status: "unknown", errorCode: "publication_unconfirmed" })],
        total: 1,
        limit: 25,
        offset: 0,
      });
    mocks.preview.mockResolvedValue({
      pageId: "123",
      pageName: "AlphaTrade Page",
      imageUrl: "https://cdn.example.test/reviewed.webp",
      caption: "Saved caption for retry",
      link: "https://alphatradecentre.com/?product=7",
      language: "en",
      previewToken: "retry-preview-token",
    });
    mocks.publish.mockRejectedValueOnce(new RequestError("redacted", 503, "UPSTREAM_FAILURE"));
    renderConnectionOnly();

    fireEvent.click(await screen.findByRole("button", { name: "Review and prepare retry" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Review this new publishing attempt",
    });
    markReviewedImageLoaded(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish this attempt" }));

    expect((await screen.findByRole("alert")).textContent).toContain("The result is uncertain");
    expect(await screen.findAllByText("Publication unconfirmed")).toHaveLength(2);
    expect(mocks.publish).toHaveBeenCalledOnce();
    const pendingRetry = window.sessionStorage.getItem(
      `alphatrade:facebook-publication-pending:v1:123:${revision.revisionId}`,
    );
    expect(pendingRetry).toContain(mocks.publish.mock.calls[0][0].operationId);
    expect(pendingRetry).not.toContain("previewToken");
    expect(pendingRetry).not.toContain("Saved caption");
  });

  function mockRetryHistory() {
    const source = historyItem({
      retryable: true,
      retryAvailability: "eligible",
      errorCode: "rate_limited",
    });
    const details = {
      pageId: source.pageId,
      pageName: source.pageName,
      imageUrl: revision.assetUrl,
      caption: revision.captionEn,
      link: revision.destinationUrl,
      language: "en",
      previewToken: "retry-preview-token",
    };
    mocks.listHistory.mockResolvedValue({ items: [source], total: 1, limit: 25, offset: 0 });
    mocks.preview.mockResolvedValue(details);
    return { source, details };
  }

  async function openRetryDialog() {
    fireEvent.click(await screen.findByRole("button", { name: "Review and prepare retry" }));
    return screen.findByRole("dialog", { name: "Review this new publishing attempt" });
  }

  it("keeps an uncertain retry blocked even when the previous failed receipt returns again", async () => {
    mockRetryHistory();
    vi.stubGlobal("crypto", {
      randomUUID: () => "00000000-0000-4000-8000-000000000112",
    });
    mocks.publish.mockRejectedValueOnce(new RequestError("redacted", 429, "UPSTREAM_FAILURE"));
    const view = renderConnectionOnly();
    const dialog = await openRetryDialog();
    markReviewedImageLoaded(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish this attempt" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The result is uncertain");
    expect(screen.queryByRole("button", { name: "Review and prepare retry" })).toBeNull();
    view.unmount();
    renderConnectionOnly();
    fireEvent.click(await screen.findByRole("button", { name: "Check status" }));
    expect(await screen.findByRole("link", { name: "Open Page to check" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Review and prepare retry" })).toBeNull();
    expect(mocks.preview).toHaveBeenCalledOnce();
    expect(mocks.publish).toHaveBeenCalledOnce();
  });

  it("requires a loaded image for every retry preview, including after cancellation", async () => {
    mockRetryHistory();
    renderConnectionOnly();
    const initial = await openRetryDialog();
    markReviewedImageLoaded(initial);
    fireEvent.click(within(initial).getByRole("button", { name: "Cancel" }));
    const next = await openRetryDialog();
    const confirm = within(next).getByRole("button", { name: "Publish this attempt" });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.error(within(next).getByRole("img"));
    expect(within(next).getByRole("alert").textContent).toContain("could not be loaded");
    fireEvent.click(confirm);
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("requires another preview after a definitive stale retry rejection", async () => {
    mockRetryHistory();
    mocks.publish.mockRejectedValueOnce(
      new RequestError("redacted", 409, "FACEBOOK_PREVIEW_STALE"),
    );
    renderConnectionOnly();
    const dialog = await openRetryDialog();
    markReviewedImageLoaded(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish this attempt" }));
    expect((await screen.findByRole("alert")).textContent).toContain("preview is no longer valid");
    expect(screen.queryByRole("dialog")).toBeNull();
    const next = await openRetryDialog();
    expect(
      within(next).getByRole("button", { name: "Publish this attempt" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(mocks.preview).toHaveBeenCalledTimes(2);
    expect(mocks.publish).toHaveBeenCalledOnce();
  });

  it.each(["Page connection", "attempt eligibility"])(
    "invalidates a prepared retry when the %s changes",
    async (changed) => {
      const { source } = mockRetryHistory();
      const { queryClient } = renderConnectionOnly();
      const dialog = await openRetryDialog();
      markReviewedImageLoaded(dialog);
      if (changed === "Page connection") {
        mocks.listPages.mockResolvedValueOnce({
          canConnect: true,
          pages: [
            {
              pageId: source.pageId,
              pageName: source.pageName,
              connectionUpdatedAt: "2026-12-10T00:00:00Z",
            },
          ],
        });
      } else {
        mocks.listHistory.mockResolvedValueOnce({
          items: [{ ...source, retryAvailability: "not_current", retryable: false }],
          total: 1,
          limit: 25,
          offset: 0,
        });
      }
      await queryClient.refetchQueries();
      expect(await screen.findByText(/preview is no longer valid/)).toBeTruthy();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(mocks.publish).not.toHaveBeenCalled();
    },
  );

  it("rejects mismatched preview details before displaying the retry confirmation", async () => {
    const { details } = mockRetryHistory();
    mocks.preview.mockResolvedValueOnce({ ...details, pageId: "456", language: "ta" });
    renderConnectionOnly();
    fireEvent.click(await screen.findByRole("button", { name: "Review and prepare retry" }));
    expect(await screen.findByText(/preview is no longer valid/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("pauses a reviewed retry while history is unavailable, and only resumes after refresh", async () => {
    mockRetryHistory();
    const { queryClient } = renderConnectionOnly();
    const dialog = await openRetryDialog();
    markReviewedImageLoaded(dialog);
    const confirm = within(dialog).getByRole("button", { name: "Publish this attempt" });
    mocks.listHistory.mockRejectedValueOnce(new RequestError("private", 503, "UNAVAILABLE"));
    await queryClient.refetchQueries();
    expect((await within(dialog).findByRole("alert")).textContent).toContain("Could not refresh");
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.click(confirm);
    expect(mocks.publish).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Check status" }));
    await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.publish).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.listHistory).toHaveBeenCalledTimes(4);
    expect(mocks.preview).toHaveBeenCalledOnce();
  });

  it("rejects an expired retry even if the browser delayed its timer", async () => {
    mockRetryHistory();
    renderConnectionOnly();
    const dialog = await openRetryDialog();
    markReviewedImageLoaded(dialog);
    const future = Date.now() + 301_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(future);
    try {
      fireEvent.click(within(dialog).getByRole("button", { name: "Publish this attempt" }));
    } finally {
      now.mockRestore();
    }
    expect(await screen.findByText(/preview is no longer valid/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("allows cancelling a prepared retry without sending it", async () => {
    mocks.listHistory.mockResolvedValueOnce({
      items: [historyItem({ retryable: true, errorCode: "rate_limited" })],
      total: 1,
      limit: 25,
      offset: 0,
    });
    mocks.preview.mockResolvedValue({
      pageId: "123",
      pageName: "AlphaTrade Page",
      imageUrl: "https://cdn.example.test/reviewed.webp",
      caption: "Saved caption for retry",
      link: "https://alphatradecentre.com/?product=7",
      language: "en",
      previewToken: "retry-preview-token",
    });
    renderConnectionOnly();

    fireEvent.click(await screen.findByRole("button", { name: "Review and prepare retry" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Review this new publishing attempt",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("offers connection recovery only when the provider session or Page needs it", async () => {
    mocks.listHistory.mockResolvedValueOnce({
      items: [historyItem({ errorCode: "session_expired" })],
      total: 1,
      limit: 25,
      offset: 0,
    });
    mocks.startOAuth.mockRejectedValue(new Error("private provider detail"));
    renderConnectionOnly();

    const reconnectButtons = await screen.findAllByRole("button", {
      name: "Refresh Page connection",
    });
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Refresh Page connection" })).toHaveLength(2),
    );
    fireEvent.click(reconnectButtons[0]);

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Facebook connection setup could not be confirmed",
    );
    expect(screen.getByRole("alert").textContent).not.toContain("private provider detail");
    fireEvent.click(screen.getAllByRole("button", { name: "Refresh Page connection" })[1]!);
    await waitFor(() => expect(mocks.startOAuth).toHaveBeenCalledTimes(2));
  });

  it("requires a fresh saved-revision preview before a separate retry attempt", async () => {
    mocks.listHistory.mockResolvedValue({
      items: [
        {
          operationId: "failed-op-1",
          pageId: "123",
          revisionId: revision.revisionId,
          language: "en",
          status: "failed",
          postUrl: null,
          errorCode: "rate_limited",
          retryable: true,
          correlationId: "publish-ref-rate",
          attemptNumber: 1,
          retryOfOperationId: null,
          createdAt: "2026-11-01T06:00:00Z",
          productName: "Integration tea",
          revisionVersion: 3,
          pageName: "AlphaTrade Page",
          submittedBy: "Marketing Admin",
        },
      ],
      total: 1,
      limit: 25,
      offset: 0,
    });
    vi.stubGlobal("crypto", { randomUUID: () => "retry-operation-1" });
    mocks.preview.mockResolvedValue({
      pageId: "123",
      pageName: "AlphaTrade Page",
      imageUrl: "https://cdn.example.test/reviewed.webp",
      caption: "Saved caption for retry",
      link: "https://alphatradecentre.com/?product=7",
      language: "en",
      previewToken: "retry-preview-token",
    });
    renderConnectionOnly();

    fireEvent.click(await screen.findByRole("button", { name: "Review and prepare retry" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Review this new publishing attempt",
    });
    expect(within(dialog).getByText("Saved caption for retry")).toBeTruthy();
    expect(mocks.publish).not.toHaveBeenCalled();
    markReviewedImageLoaded(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish this attempt" }));
    await waitFor(() =>
      expect(mocks.publish).toHaveBeenCalledWith(
        {
          operationId: "retry-operation-1",
          pageId: "123",
          revisionId: revision.revisionId,
          language: "en",
          retryOfOperationId: "failed-op-1",
          previewToken: "retry-preview-token",
        },
        expect.anything(),
      ),
    );
  });

  it("keeps a stable editor across slow Page reads and presents only relevant connection actions", async () => {
    let resolvePages!: (result: unknown) => void;
    mocks.listPages.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePages = resolve;
        }),
    );
    renderQuick();
    const input = screen.getByLabelText("Editor") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Keep this caption" } });
    expect(screen.queryByRole("button", { name: "Save & preview" })).toBeNull();
    resolvePages({ canConnect: true, pages: [] });
    expect(await screen.findByRole("button", { name: "Connect Facebook Page" })).toBeTruthy();
    expect(screen.getByText(/You can still save a draft/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Manage Pages" }).getAttribute("href")).toContain(
      "marketingTab=connections",
    );
    expect(screen.getByLabelText("Editor")).toBe(input);
    expect(input.value).toBe("Keep this caption");
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("resolves one explicit save into one signed preview and one confirmed post", async () => {
    mocks.preview.mockResolvedValue(signedDetails);
    const { consume } = renderQuick();
    const save = await screen.findByRole("button", { name: "Save & preview" });
    expect(screen.queryByRole("button", { name: "Disconnect Page" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Connect Facebook Page" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Refresh Page connection" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Connected Facebook Page" })).toBeNull();
    expect(screen.getByText("AlphaTrade Page")).toBeTruthy();
    expect(screen.getByText("Draft content").getAttribute("aria-label")).toBe("AlphaTrade Page");
    expect(screen.queryByRole("list", { name: "Connection check details" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Caption language for handoff" })).toBeNull();
    expect(screen.getByText("Draft content")).toBeTruthy();
    expect(mocks.preview).not.toHaveBeenCalled();
    fireEvent.click(save);
    const dialog = await screen.findByRole("dialog", { name: "Publish this post to Facebook?" });
    expect(consume).toHaveBeenCalledOnce();
    expect(mocks.preview).toHaveBeenCalledOnce();
    expect(mocks.preview).toHaveBeenCalledWith({
      operationId: "operation-1",
      pageId: "123",
      revisionId: revision.revisionId,
      language: "en",
    });
    expect(mocks.publish).not.toHaveBeenCalled();
    markReviewedImageLoaded(dialog);
    const confirm = within(dialog).getByRole("button", { name: "Publish to Facebook" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(await screen.findByRole("link", { name: "Open published post" })).toBeTruthy();
    expect(mocks.publish).toHaveBeenCalledOnce();
    expect(mocks.publish).toHaveBeenCalledWith(
      { ...mocks.preview.mock.calls[0][0], previewToken: signedDetails.previewToken },
      expect.anything(),
    );
    expect(screen.getByText("Published")).toBeTruthy();
    const href = screen
      .getByRole("link", { name: "Facebook publishing history" })
      .getAttribute("href")!;
    const query = new URL(href, "https://example.org").searchParams;
    expect(query.get("marketingTab")).toBe("history");
    expect(query.get("marketingHistoryPageId")).toBe("123");
    expect(query.get("marketingHistoryRevisionId")).toBe(revision.revisionId);
    expect(query.has("marketingHistoryLanguage")).toBe(false);
    expect(screen.queryByRole("button", { name: "Preview & publish to Facebook" })).toBeNull();
    expect(mocks.listHistory).not.toHaveBeenCalled();
  });

  it.each([
    { context: "other-session" },
    { pageId: "456" },
    { language: "si" as const },
    { revisionId: "other-revision" },
    { connectionUpdatedAt: "stale-version" },
  ])("drops a stale quick review without opening a preview for %o", async (overrides) => {
    const { consume } = renderQuick(overrides);
    fireEvent.click(await screen.findByRole("button", { name: "Save & preview" }));
    await screen.findByRole("button", { name: "Preview & publish to Facebook" });
    expect(consume).toHaveBeenCalledOnce();
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { publication: { ...historyItem(), pageId: "wrong" } },
    { publication: { ...historyItem(), status: "invalid" } },
  ])(
    "keeps a malformed receipt read blocked until manual refresh, without reopening review",
    async (body) => {
      mocks.getPublication.mockResolvedValueOnce(body);
      const { consume } = renderQuick();
      fireEvent.click(await screen.findByRole("button", { name: "Save & preview" }));
      expect(await screen.findByText(/Could not verify publication status/)).toBeTruthy();
      expect(consume).toHaveBeenCalledOnce();
      fireEvent.click(screen.getByRole("button", { name: "Check status" }));
      expect(
        await screen.findByRole("button", { name: "Preview & publish to Facebook" }),
      ).toBeTruthy();
      expect(mocks.preview).not.toHaveBeenCalled();
      expect(mocks.publish).not.toHaveBeenCalled();
    },
  );

  it.each(["failed", "unknown", "publishing"])(
    "opens only read actions when a saved post is %s",
    async (status) => {
      mocks.getPublication.mockResolvedValue({ publication: historyItem({ status }) });
      const { consume } = renderQuick();
      fireEvent.click(await screen.findByRole("button", { name: "Save & preview" }));
      expect(await screen.findByText("Reference: publish-ref-1234")).toBeTruthy();
      expect(consume).toHaveBeenCalledOnce();
      expect(screen.getByRole("link", { name: "Facebook publishing history" })).toBeTruthy();
      if (status === "unknown") {
        expect(screen.getByRole("link", { name: "Open Page to check" }).getAttribute("href")).toBe(
          "https://www.facebook.com/123",
        );
        fireEvent.click(screen.getByRole("button", { name: "Check status" }));
        await waitFor(() => expect(mocks.getPublication).toHaveBeenCalledTimes(2));
      }
      expect(screen.queryByRole("button", { name: "Preview & publish to Facebook" })).toBeNull();
      expect(mocks.preview).not.toHaveBeenCalled();
      expect(mocks.publish).not.toHaveBeenCalled();
    },
  );

  it.each(["permission_missing", "reconnect_required"])(
    "retains reconnect when %s prevents quick preview",
    async (status) => {
      mocks.checkPage.mockResolvedValue({ pageId: "123", status, checks: [] });
      mocks.startOAuth.mockRejectedValueOnce(new Error("sensitive provider response"));
      renderQuick();
      fireEvent.click(await screen.findByRole("button", { name: "Refresh Page connection" }));
      expect((await screen.findByRole("alert")).textContent).not.toContain(
        "sensitive provider response",
      );
      expect(screen.queryByRole("button", { name: "Save & preview" })).toBeNull();
      expect(mocks.publish).not.toHaveBeenCalled();
    },
  );

  it("rechecks failed health safely and requires explicit acknowledgement when live readiness is unverified", async () => {
    mocks.checkPage
      .mockResolvedValueOnce({ pageId: "another-page", status: "ready", checks: [] })
      .mockResolvedValueOnce({ pageId: "123", status: "unverified", checks: [] });
    renderQuick();
    expect(await screen.findByText(/Connection status could not be checked/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save & preview" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Check saved connection status" }));
    const acknowledgement = await screen.findByRole("checkbox", {
      name: /publishing readiness could not be verified/i,
    });
    expect(screen.queryByRole("button", { name: "Save & preview" })).toBeNull();
    fireEvent.click(acknowledgement);
    expect(await screen.findByRole("button", { name: "Save & preview" })).toBeTruthy();
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it.each([
    ["FACEBOOK_PREVIEW_STALE", 409, /preview is no longer valid/],
    ["FACEBOOK_PAGE_TOKEN_UNAVAILABLE", 503, /Reconnect this Page/],
    ["PROMOTION_PRODUCT_NOT_ACTIVE", 409, /Choose an active product/],
    ["PROMOTION_REVISION_NOT_FOUND", 404, /Review the latest revision/],
    ["UNKNOWN", 500, /Could not complete/],
  ] as const)(
    "gives actionable feedback when direct preview fails with %s",
    async (code, status, expected) => {
      mocks.preview.mockRejectedValue(new RequestError("sensitive provider reply", status, code));
      renderQuick();
      fireEvent.click(await screen.findByRole("button", { name: "Save & preview" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toMatch(expected);
      expect(alert.textContent).not.toContain("sensitive provider reply");
      expect(mocks.publish).not.toHaveBeenCalled();
    },
  );

  it("rejects a mismatched Page in the signed preview", async () => {
    mocks.preview.mockResolvedValue({ ...signedDetails, pageId: "1234" });
    renderQuick();
    fireEvent.click(await screen.findByRole("button", { name: "Save & preview" }));
    expect(await screen.findByText(/preview is no longer valid/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("refuses an expired preview when a throttled tab resumes", async () => {
    mocks.preview.mockResolvedValue(signedDetails);
    renderQuick();
    fireEvent.click(await screen.findByRole("button", { name: "Save & preview" }));
    const dialog = await screen.findByRole("dialog");
    markReviewedImageLoaded(dialog);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 301_000);
    try {
      fireEvent.click(within(dialog).getByRole("button", { name: "Publish to Facebook" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByText(/preview is no longer valid/)).toBeTruthy();
      expect(mocks.publish).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it.each(["failed", "unknown", "publishing"])(
    "checks the original %s receipt while editing and never offers a replacement preview",
    async (status) => {
      mocks.getPublication.mockResolvedValue({ publication: historyItem({ status }) });
      renderQuick(undefined, revision.revisionId);
      const history = await screen.findByRole("link", { name: "Facebook publishing history" });
      expect(history.getAttribute("href")).toContain(
        `marketingHistoryRevisionId=${revision.revisionId}`,
      );
      expect(screen.getByLabelText("Editor")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Save & preview" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Publish approved post" })).toBeNull();
      expect(mocks.preview).not.toHaveBeenCalled();
      expect(mocks.publish).not.toHaveBeenCalled();
    },
  );

  it.each(["absent", "published"])(
    "permits a fresh save after the edited revision's previous receipt is %s, without posting the edits",
    async (status) => {
      mocks.getPublication.mockResolvedValue({
        publication: status === "absent" ? null : historyItem({ status }),
      });
      renderQuick(undefined, revision.revisionId);
      expect(await screen.findByRole("button", { name: "Save & preview" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Publish approved post" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Preview & publish to Facebook" })).toBeNull();
      expect(mocks.publish).not.toHaveBeenCalled();
    },
  );

  it("pauses Save & preview when the previous publication check fails, even with a cached published result", async () => {
    mocks.getPublication
      .mockResolvedValueOnce({ publication: historyItem({ status: "published" }) })
      .mockRejectedValueOnce(new Error("offline"));
    const { queryClient } = renderQuick(undefined, revision.revisionId);
    expect(await screen.findByRole("button", { name: "Save & preview" })).toBeTruthy();
    await queryClient.invalidateQueries({
      predicate: (query) => query.queryKey.includes("publication"),
    });
    const check = await screen.findByRole("button", { name: "Check status" });
    expect(screen.queryByRole("button", { name: "Save & preview" })).toBeNull();
    fireEvent.click(check);
    expect(await screen.findByRole("button", { name: "Save & preview" })).toBeTruthy();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("closes the open confirmation if the Page now requires reconnection", async () => {
    mocks.preview.mockResolvedValue(signedDetails);
    const { queryClient } = renderQuick();
    fireEvent.click(await screen.findByRole("button", { name: "Save & preview" }));
    markReviewedImageLoaded(await screen.findByRole("dialog"));
    mocks.checkPage.mockResolvedValue({ pageId: "123", status: "reconnect_required", checks: [] });
    await queryClient.invalidateQueries({
      predicate: (query) => query.queryKey.includes("pageHealth"),
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByRole("button", { name: "Refresh Page connection" })).toBeTruthy();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("closes confirmation when a newer receipt supersedes it", async () => {
    mocks.preview.mockResolvedValue(signedDetails);
    const { queryClient } = renderQuick();
    fireEvent.click(await screen.findByRole("button", { name: "Save & preview" }));
    const dialog = await screen.findByRole("dialog");
    markReviewedImageLoaded(dialog);
    mocks.getPublication.mockResolvedValue({ publication: historyItem({ status: "unknown" }) });
    await queryClient.invalidateQueries({
      predicate: (query) => query.queryKey.includes("publication"),
    });
    expect(await screen.findByText(/publication outcome is uncertain/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("renders the server preview for a saved draft and sends only its confirmed intent", async () => {
    const draft = { ...revision, status: "draft" as const };
    mocks.preview.mockResolvedValue({
      pageId: "123",
      pageName: "Confirmed Page",
      imageUrl: "https://cdn.example.test/snapshot.webp",
      caption: "Caption from the saved snapshot",
      link: "https://alphatradecentre.com/?product=8",
      language: "en",
      previewToken: "confirmation-token",
    });
    renderPublishing("/", draft);
    fireEvent.click(await screen.findByRole("button", { name: "Preview & publish to Facebook" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish this post to Facebook?" });
    const preview = within(dialog);
    expect(preview.getByText("Confirmed Page (123)")).toBeTruthy();
    expect(preview.getByText("Caption from the saved snapshot")).toBeTruthy();
    expect(preview.getByText("https://alphatradecentre.com/?product=8")).toBeTruthy();
    expect(preview.getByText(/English/)).toBeTruthy();
    expect(preview.getByRole("img").getAttribute("src")).toBe(
      "https://cdn.example.test/snapshot.webp",
    );
    expect(mocks.publish).not.toHaveBeenCalled();
    markReviewedImageLoaded(dialog);
    fireEvent.click(preview.getByRole("button", { name: "Publish to Facebook" }));
    await waitFor(() =>
      expect(mocks.publish).toHaveBeenCalledWith(
        {
          operationId: "operation-1",
          pageId: "123",
          revisionId: revision.revisionId,
          language: "en",
          previewToken: "confirmation-token",
        },
        expect.anything(),
      ),
    );
    expect(await screen.findByRole("link", { name: "Open published post" })).toBeTruthy();
  });

  it("requires a new preview after a stale confirmation instead of retrying the post", async () => {
    mocks.preview.mockResolvedValue({
      pageId: "123",
      pageName: "AlphaTrade Page",
      imageUrl: revision.assetUrl,
      caption: revision.captionEn,
      link: revision.destinationUrl,
      language: "en",
      previewToken: "stale-token",
    });
    mocks.publish.mockRejectedValueOnce(
      new RequestError("Stale preview", 409, "FACEBOOK_PREVIEW_STALE"),
    );
    renderPublishing("/", { ...revision, status: "draft" });
    fireEvent.click(await screen.findByRole("button", { name: "Preview & publish to Facebook" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish this post to Facebook?" });
    markReviewedImageLoaded(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish to Facebook" }));
    expect(await screen.findByText(/preview is no longer valid/)).toBeTruthy();
    expect(mocks.publish).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Preview & publish to Facebook" })).toBeTruthy();
  });

  it("allows Page connection setup without a promotion revision", async () => {
    mocks.listPages.mockResolvedValueOnce({ canConnect: true, pages: [] });
    renderConnectionOnly();

    expect(await screen.findByRole("button", { name: "Connect Facebook Page" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish approved post" })).toBeNull();
  });

  it("discloses healthy Page diagnostics on demand without starting another request", async () => {
    mocks.checkPage.mockResolvedValueOnce({
      pageId: "123",
      status: "ready",
      checkedAt: "2026-11-01T00:00:00Z",
      checks: [{ key: "publish_permission", state: "passed" }],
    });
    renderPublishing(
      "/?section=business-content&marketingTab=connections",
      revision,
      "connections",
    );
    expect(await screen.findByText("Connection checks passed")).toBeTruthy();
    expect(screen.getByText(/Last connection check/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect another Page" })).toBeTruthy();
    const summary = screen.getByText("Connection check details");
    const disclosure = summary.closest("details");
    expect(disclosure?.open).toBe(false);
    fireEvent.click(summary);
    expect(disclosure?.open).toBe(true);
    expect(screen.getByText("Page publishing permission")).toBeTruthy();
    expect(mocks.checkPage).toHaveBeenCalledOnce();
    expect(mocks.startOAuth).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("shows failed checks immediately and keeps connection recovery distinct from adding a Page", async () => {
    mocks.checkPage.mockResolvedValueOnce({
      pageId: "123",
      status: "permission_missing",
      checks: [{ key: "publish_permission", state: "failed" }],
    });
    renderPublishing(
      "/?section=business-content&marketingTab=connections",
      revision,
      "connections",
    );
    const summary = await screen.findByText("Connection check details");
    expect(summary.closest("details")?.open).toBe(true);
    expect(screen.getByRole("button", { name: "Refresh Page connection" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect another Page" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Disconnect Page" })).toBeTruthy();
    expect(mocks.startOAuth).not.toHaveBeenCalled();
  });

  it("keeps selection explicit for multiple Pages and checks only the chosen Page", async () => {
    mocks.listPages.mockResolvedValue({
      canConnect: true,
      pages: [
        { pageId: "123", pageName: "AlphaTrade Page" },
        { pageId: "456", pageName: "Other Page" },
      ],
    });
    renderQuick();
    const picker = await screen.findByRole("combobox", { name: "Connected Facebook Page" });
    expect(mocks.checkPage).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Save & preview" })).toBeNull();
    fireEvent.change(picker, { target: { value: "123" } });
    expect(await screen.findByRole("button", { name: "Save & preview" })).toBeTruthy();
    expect(mocks.checkPage).toHaveBeenCalledOnce();
    expect(mocks.checkPage.mock.calls[0]?.[0]).toBe("123");
    expect(screen.getByText("Draft content").getAttribute("aria-label")).toBe("AlphaTrade Page");
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("requires acknowledgement when the connection check is unverified", async () => {
    mocks.checkPage.mockResolvedValueOnce({
      pageId: "123",
      connectionUpdatedAt: "2026-11-01T00:00:00Z",
      checkedAt: "2026-11-01T00:01:00Z",
      status: "unverified",
      checks: [],
    });
    renderPublishing();

    const publishButton = await screen.findByRole("button", { name: "Publish approved post" });
    expect((publishButton as HTMLButtonElement).disabled).toBe(true);
    const acknowledgement = await screen.findByRole("checkbox", {
      name: /publishing readiness could not be verified/i,
    });
    fireEvent.click(acknowledgement);
    await waitFor(() => expect((publishButton as HTMLButtonElement).disabled).toBe(false));
  });

  it("keeps publish blocked when the connection check fails", async () => {
    mocks.checkPage.mockRejectedValueOnce(new Error("private provider detail"));
    renderPublishing();

    const publishButton = await screen.findByRole("button", { name: "Publish approved post" });
    await screen.findByText(/Connection status could not be checked/);
    expect((publishButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(publishButton);
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(screen.queryByText("private provider detail")).toBeNull();
  });

  it("blocks publish while a saved-connection check is refreshing", async () => {
    renderPublishing();
    const publishButton = await screen.findByRole("button", { name: "Publish approved post" });
    let finishCheck!: (value: {
      pageId: string;
      connectionUpdatedAt: string;
      checkedAt: string;
      status: "ready";
      checks: [];
    }) => void;
    mocks.checkPage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishCheck = resolve;
        }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Check saved connection status" }));
    await waitFor(() => expect(mocks.checkPage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect((publishButton as HTMLButtonElement).disabled).toBe(true));

    finishCheck({
      pageId: "123",
      connectionUpdatedAt: "2026-11-01T00:00:00Z",
      checkedAt: "2026-11-01T00:02:00Z",
      status: "ready",
      checks: [],
    });
    await waitFor(() => expect((publishButton as HTMLButtonElement).disabled).toBe(false));
  });

  it("blocks publish when the reviewed image fails to load", async () => {
    mocks.preview.mockResolvedValue({
      pageId: "123",
      pageName: "AlphaTrade Page",
      imageUrl: "https://cdn.example.test/unavailable.webp",
      caption: "Saved caption from the current revision",
      link: revision.destinationUrl,
      language: "en",
      previewToken: "preview-token",
    });
    renderPublishing("/", { ...revision, status: "draft" });

    fireEvent.click(await screen.findByRole("button", { name: "Preview & publish to Facebook" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish this post to Facebook?" });
    const image = within(dialog).getByRole("img");
    fireEvent.error(image);
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "Publish to Facebook" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(within(dialog).getByRole("img")).not.toBe(image);
    const confirm = within(dialog).getByRole("button", {
      name: "Publish to Facebook",
    }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    markReviewedImageLoaded(dialog);
    expect(confirm.disabled).toBe(false);
    expect(mocks.preview).toHaveBeenCalledOnce();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation and then displays the published post", async () => {
    renderPublishing();

    fireEvent.click(await screen.findByRole("button", { name: "Publish approved post" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish this approved post?" });
    expect(within(dialog).getByText("Fresh tea")).toBeTruthy();
    markReviewedImageLoaded(dialog);
    expect(
      within(dialog).getByText(
        `${new URL(revision.destinationUrl).origin}/p/${revision.revisionId}?product=7&source=facebook`,
      ),
    ).toBeTruthy();
    expect(mocks.publish).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(mocks.publish).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Publish approved post" }));
    const confirmation = await screen.findByRole("dialog", {
      name: "Publish this approved post?",
    });
    expect(
      (
        within(confirmation).getByRole("button", {
          name: "Publish approved post",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    markReviewedImageLoaded(confirmation);
    fireEvent.click(within(confirmation).getByRole("button", { name: "Publish approved post" }));

    await waitFor(() => expect(mocks.publish).toHaveBeenCalledOnce());
    expect(mocks.publish).toHaveBeenCalledWith(
      {
        operationId: "operation-1",
        pageId: "123",
        revisionId: revision.revisionId,
        language: "en",
      },
      expect.anything(),
    );
    expect(
      (await screen.findByRole("link", { name: "Open published post" })).getAttribute("href"),
    ).toBe("https://www.facebook.com/123_789");
  });

  it("uses the one-time OAuth handoff to select and connect the chosen Page", async () => {
    renderPublishing("/?section=business-content#facebook_handoff=handoff-code");

    const pagePicker = await screen.findByRole("combobox", { name: "Choose a Facebook Page" });
    expect(screen.queryByRole("button", { name: "Refresh Page connection" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Disconnect Page" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish approved post" })).toBeNull();
    expect(mocks.candidates).toHaveBeenCalledWith("handoff-code");
    await waitFor(() =>
      expect(screen.getByTestId("router-location").textContent).toBe("/?section=business-content"),
    );
    expect(
      (screen.getByRole("button", { name: "Connect Facebook Page" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(mocks.completeOAuth).not.toHaveBeenCalled();
    fireEvent.change(pagePicker, { target: { value: "456" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect Facebook Page" }));

    await waitFor(() => expect(mocks.completeOAuth).toHaveBeenCalledWith("handoff-code", "456"));
    await waitFor(() => expect(mocks.listPages).toHaveBeenCalledTimes(3));
  });

  it("restores saved Quick Publish context after the Page connection is confirmed", async () => {
    const revisionId = "2bf9dcf4-4b4d-4160-83bb-bdbae8ba8182";
    saveFacebookOAuthReturn({
      scope: JSON.stringify(["test-admin-session", 1, "ready", true, false, null]),
      tab: "quick-publish",
      productId: 7,
      revisionId,
      pageId: null,
      language: "ta",
      flow: "connect",
    });
    const connected = {
      pageId: "456",
      pageName: "Second Page",
      connectionUpdatedAt: "2026-11-01T00:00:00Z",
    };
    mocks.listPages
      .mockResolvedValueOnce({ canConnect: true, pages: [] })
      .mockResolvedValueOnce({ canConnect: true, pages: [] })
      .mockResolvedValue({ canConnect: true, pages: [connected] });
    renderPublishing(
      "/?section=business-content#facebook_handoff=handoff-code",
      revision,
      "overview",
    );
    const picker = await screen.findByRole("combobox", { name: "Choose a Facebook Page" });
    expect(screen.getByTestId("router-location").textContent).not.toContain("handoff-code");
    expect(mocks.completeOAuth).not.toHaveBeenCalled();
    fireEvent.change(picker, { target: { value: "456" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect Facebook Page" }));
    await waitFor(() =>
      expect(screen.getByTestId("router-location").textContent).toContain(
        "marketingTab=quick-publish",
      ),
    );
    const location = screen.getByTestId("router-location");
    expect(location.textContent).toContain(`marketingRevisionId=${revisionId}`);
    expect(location.textContent).toContain("marketingLanguage=ta");
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.candidates).toHaveBeenCalledOnce();
  });

  it("clears and reports a Meta OAuth callback error", async () => {
    renderPublishing("/?section=business-content#facebook_error=not_configured");

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Facebook publishing is not configured",
    );
    await waitFor(() =>
      expect(screen.getByTestId("router-location").textContent).toBe("/?section=business-content"),
    );
  });

  it("maps unknown OAuth callback values to safe localized guidance", async () => {
    renderPublishing("/?section=business-content#facebook_error=unknown%3Cscript%3E");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Facebook connection setup could not be confirmed");
    expect(alert.textContent).not.toContain("unknown");
    expect(alert.textContent).not.toContain("script");
  });

  it("reports page-load and OAuth-candidate failures", async () => {
    mocks.listPages.mockRejectedValueOnce(new Error("offline"));
    renderPublishing();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Facebook connection setup could not be confirmed",
    );

    cleanup();
    mocks.listPages.mockResolvedValue({ canConnect: true, pages: [] });
    mocks.candidates.mockRejectedValueOnce(new Error("expired handoff"));
    renderPublishing("/#facebook_handoff=expired");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Facebook connection setup could not be confirmed",
    );
  });

  it("shows connect failures without navigating away", async () => {
    mocks.listPages.mockResolvedValueOnce({ canConnect: true, pages: [] });
    mocks.startOAuth.mockRejectedValueOnce(new Error("not configured"));
    renderPublishing();

    fireEvent.click(await screen.findByRole("button", { name: "Connect Facebook Page" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Facebook connection setup could not be confirmed",
    );
  });

  it("lets the admin cancel or confirm disconnecting a Page", async () => {
    mocks.listPages
      .mockResolvedValueOnce({
        canConnect: true,
        pages: [
          { pageId: "123", pageName: "AlphaTrade Page", connectedAt: "2026-11-01T00:00:00Z" },
        ],
      })
      .mockResolvedValueOnce({ canConnect: true, pages: [] });
    renderPublishing();

    fireEvent.click(await screen.findByRole("button", { name: "Disconnect Page" }));
    let dialog = await screen.findByRole("dialog", { name: "Disconnect this Facebook Page?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(mocks.disconnect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Disconnect Page" }));
    dialog = await screen.findByRole("dialog", { name: "Disconnect this Facebook Page?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect Page" }));

    await waitFor(() => expect(mocks.disconnect).toHaveBeenCalledWith("123"));
    expect(screen.getByRole("button", { name: "Connect Facebook Page" })).toBeTruthy();
  });

  it("reports disconnect failures and publication lookup failures safely", async () => {
    mocks.getPublication.mockRejectedValueOnce(new Error("offline"));
    mocks.disconnect.mockRejectedValueOnce(new Error("offline"));
    renderPublishing();

    fireEvent.click(await screen.findByRole("button", { name: "Disconnect Page" }));
    const dialog = await screen.findByRole("dialog", { name: "Disconnect this Facebook Page?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect Page" }));

    expect((await screen.findByText(/Could not complete/)).textContent).toContain(
      "Could not complete",
    );
    expect(screen.getByRole("button", { name: "Check status" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish approved post" })).toBeNull();
  });

  it("does not offer a new publish when an uncertain request lookup returns no receipt", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => "00000000-0000-4000-8000-000000000001" });
    mocks.publish.mockRejectedValueOnce(new Error("connection lost"));
    mocks.getPublication
      .mockResolvedValueOnce({ publication: null })
      .mockResolvedValueOnce({ publication: null });
    renderPublishing();

    fireEvent.click(await screen.findByRole("button", { name: "Publish approved post" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish this approved post?" });
    markReviewedImageLoaded(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish approved post" }));

    expect(await screen.findByRole("button", { name: "Check status" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("result is uncertain");
    expect(screen.queryByRole("button", { name: "Publish approved post" })).toBeNull();
    expect(mocks.publish).toHaveBeenCalledTimes(1);

    cleanup();
    renderPublishing();
    expect(await screen.findByRole("button", { name: "Check status" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish approved post" })).toBeNull();
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    const storedMarker = window.sessionStorage.getItem(
      "alphatrade:facebook-publication-pending:v1:123:" + revision.revisionId,
    );
    expect(storedMarker).toContain("00000000-0000-4000-8000-000000000001");
    expect(storedMarker).not.toContain("previewToken");
    expect(storedMarker).not.toContain("caption");
  });

  it("blocks an initial publish from a synchronously restored uncertain marker", async () => {
    const context = JSON.stringify(["test-admin-session", 1, "ready", true, false, null]);
    window.sessionStorage.setItem(
      `alphatrade:facebook-publication-pending:v1:123:${revision.revisionId}`,
      JSON.stringify({
        context,
        pageId: "123",
        revisionId: revision.revisionId,
        operationId: "00000000-0000-4000-8000-000000000099",
        language: "en",
        startedAt: Date.now(),
      }),
    );
    mocks.getPublication.mockResolvedValue({ publication: null });

    renderPublishing();

    expect(await screen.findByRole("button", { name: "Check status" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish approved post" })).toBeNull();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("ignores a late publication lookup after the selected revision changes", async () => {
    let resolveFirstLookup!: (result: { publication: FacebookPublication | null }) => void;
    const firstLookup = new Promise<{ publication: FacebookPublication | null }>((resolve) => {
      resolveFirstLookup = resolve;
    });
    mocks.getPublication.mockImplementation((_pageId: string, requestedRevisionId: string) =>
      requestedRevisionId === revision.revisionId
        ? firstLookup
        : Promise.resolve({ publication: null }),
    );
    const view = renderPublishing();
    await waitFor(() =>
      expect(mocks.getPublication).toHaveBeenCalledWith(
        "123",
        revision.revisionId,
        expect.anything(),
      ),
    );

    const nextRevision = { ...revision, revisionId: "00000000-0000-4000-8000-000000000011" };
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <MemoryRouter initialEntries={["/"]}>
          <LanguageProvider fixedLanguage="en">
            <RouterLocation />
            <FacebookPagePublishing revision={nextRevision} language="en" />
          </LanguageProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("button", { name: "Publish approved post" })).toBeTruthy();

    resolveFirstLookup({
      publication: {
        operationId: "old-operation",
        pageId: "123",
        revisionId: revision.revisionId,
        language: "en",
        status: "published",
        postUrl: "https://www.facebook.com/123_old",
        errorCode: null,
        retryable: false,
        correlationId: null,
        attemptNumber: 1,
        retryOfOperationId: null,
        createdAt: null,
      },
    });
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Open published post" })).toBeNull(),
    );
    expect(screen.getByRole("button", { name: "Publish approved post" })).toBeTruthy();
  });

  it("does not refetch shared Page and history data when the locale changes", async () => {
    const view = renderPublishing();
    expect(await screen.findByRole("button", { name: "Publish approved post" })).toBeTruthy();
    expect(
      await screen.findByText("No Facebook publication attempts have been recorded."),
    ).toBeTruthy();
    expect(mocks.listPages).toHaveBeenCalledTimes(1);
    expect(mocks.listHistory).toHaveBeenCalledTimes(1);
    mocks.listPages.mockClear();
    mocks.listHistory.mockClear();

    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <MemoryRouter initialEntries={["/"]}>
          <LanguageProvider fixedLanguage="ta">
            <RouterLocation />
            <FacebookPagePublishing revision={revision} language="ta" />
          </LanguageProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(mocks.listPages).not.toHaveBeenCalled();
      expect(mocks.listHistory).not.toHaveBeenCalled();
    });
  });

  it("does not reuse publication data after the authorized principal changes", async () => {
    let resolveFirstLookup!: (result: { publication: FacebookPublication | null }) => void;
    const firstLookup = new Promise<{ publication: FacebookPublication | null }>((resolve) => {
      resolveFirstLookup = resolve;
    });
    let publicationReads = 0;
    mocks.getPublication.mockImplementation(() => {
      publicationReads += 1;
      return publicationReads === 1 ? firstLookup : Promise.resolve({ publication: null });
    });
    const view = renderPublishing();
    await waitFor(() => expect(mocks.getPublication).toHaveBeenCalledTimes(1));

    mocks.access.mockReturnValue({
      state: "ready",
      principalKey: "different-admin-session",
      data: { access_version: 1 },
      can: () => true,
    });
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <MemoryRouter initialEntries={["/"]}>
          <LanguageProvider fixedLanguage="en">
            <RouterLocation />
            <FacebookPagePublishing revision={revision} language="en" />
          </LanguageProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("button", { name: "Publish approved post" })).toBeTruthy();

    resolveFirstLookup({
      publication: {
        operationId: "previous-user-operation",
        pageId: "123",
        revisionId: revision.revisionId,
        language: "en",
        status: "published",
        postUrl: "https://www.facebook.com/123_private",
        errorCode: null,
        retryable: false,
        correlationId: null,
        attemptNumber: 1,
        retryOfOperationId: null,
        createdAt: null,
      },
    });
    expect(screen.queryByRole("link", { name: "Open published post" })).toBeNull();
  });

  it("does not query Facebook data when the current access check denies marketing", async () => {
    mocks.access.mockReturnValue({
      state: "ready",
      principalKey: "denied-admin-session",
      data: { access_version: 1 },
      can: () => false,
    });
    renderPublishing();

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(mocks.listPages).not.toHaveBeenCalled();
    expect(mocks.getPublication).not.toHaveBeenCalled();
    expect(mocks.checkPage).not.toHaveBeenCalled();
    expect(mocks.listHistory).not.toHaveBeenCalled();
  });

  it("hides previously cached Page and history data after the server denies access", async () => {
    const { queryClient } = renderConnectionOnly();
    expect(
      await screen.findByText("No Facebook publication attempts have been recorded."),
    ).toBeTruthy();
    expect(screen.getAllByText("AlphaTrade Page").length).toBeGreaterThan(0);

    mocks.listPages.mockRejectedValueOnce(new RequestError("Access denied", 403, "FORBIDDEN"));
    mocks.listHistory.mockRejectedValueOnce(new RequestError("Access denied", 403, "FORBIDDEN"));
    void queryClient.refetchQueries({
      predicate: (query) => query.queryKey.includes("pages"),
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => {
      expect(screen.queryByText("AlphaTrade Page")).toBeNull();
      expect(screen.queryByText("No Facebook publication attempts have been recorded.")).toBeNull();
    });
    expect(
      queryClient
        .getQueryCache()
        .findAll()
        .some((query) => query.state.error !== null),
    ).toBe(true);
  });

  it("ignores OAuth candidate results after the authorized principal changes", async () => {
    let resolveCandidates!: (result: { pages: { pageId: string; pageName: string }[] }) => void;
    mocks.candidates.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCandidates = resolve;
        }),
    );
    const view = renderPublishing("/#facebook_handoff=opaque-handoff");
    await waitFor(() => expect(mocks.candidates).toHaveBeenCalledTimes(1));

    mocks.access.mockReturnValue({
      state: "ready",
      principalKey: "different-admin-session",
      data: { access_version: 1 },
      can: () => true,
    });
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <MemoryRouter initialEntries={["/"]}>
          <LanguageProvider fixedLanguage="en">
            <RouterLocation />
            <FacebookPagePublishing revision={revision} language="en" />
          </LanguageProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    resolveCandidates({ pages: [{ pageId: "456", pageName: "Previous user's Page" }] });

    await waitFor(() => expect(screen.queryByText("Previous user's Page")).toBeNull());
  });

  it("permits only one provider send while concurrent publish intents are in flight", async () => {
    let resolvePublish!: (publication: FacebookPublication) => void;
    mocks.publish.mockImplementation(
      () =>
        new Promise<FacebookPublication>((resolve) => {
          resolvePublish = resolve;
        }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ConcurrentPublishHarness />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Send concurrent intents" }));
    await waitFor(() => expect(mocks.publish).toHaveBeenCalledTimes(1));
    resolvePublish({
      operationId: "concurrent-operation-1",
      pageId: "123",
      revisionId: revision.revisionId,
      language: "en",
      status: "published",
      postUrl: "https://www.facebook.com/123_789",
      errorCode: null,
      retryable: false,
      correlationId: null,
      attemptNumber: 1,
      retryOfOperationId: null,
      createdAt: null,
    });
    await waitFor(() => {
      const publicationQuery = queryClient
        .getQueryCache()
        .findAll()
        .find((query) => query.queryKey.includes("publication") && query.queryKey[4] === "123");
      expect(publicationQuery?.state.data).toMatchObject({
        publication: { status: "published" },
      });
    });
    expect(mocks.publish).toHaveBeenCalledTimes(1);
  });

  it("shows the saved publication for another Page", async () => {
    mocks.listPages.mockResolvedValueOnce({
      canConnect: true,
      pages: [
        { pageId: "123", pageName: "AlphaTrade Page", connectedAt: "2026-11-01T00:00:00Z" },
        { pageId: "456", pageName: "Second Page", connectedAt: "2026-11-01T00:00:00Z" },
      ],
    });
    mocks.getPublication.mockImplementation(async (pageId: string) => ({
      publication:
        pageId === "456"
          ? {
              operationId: "operation-2",
              pageId,
              revisionId: revision.revisionId,
              status: "publishing" as const,
              postUrl: null,
              errorCode: null,
            }
          : null,
    }));
    renderPublishing();

    fireEvent.change(await screen.findByLabelText("Connected Facebook Page"), {
      target: { value: "456" },
    });

    expect(await screen.findByText(/Facebook is processing this publication/)).toBeTruthy();
  });

  it("checks the publication record after a publish request fails", async () => {
    mocks.publish.mockRejectedValueOnce(new Error("connection lost"));
    mocks.getPublication.mockResolvedValueOnce({ publication: null }).mockResolvedValueOnce({
      publication: {
        operationId: "operation-1",
        pageId: "123",
        revisionId: revision.revisionId,
        status: "published",
        postUrl: "https://www.facebook.com/123_789",
        errorCode: null,
      },
    });
    renderPublishing();

    fireEvent.click(await screen.findByRole("button", { name: "Publish approved post" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish this approved post?" });
    markReviewedImageLoaded(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish approved post" }));

    expect(await screen.findByRole("link", { name: "Open published post" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("marks an unresolved publish outcome when the status check also fails", async () => {
    mocks.publish.mockRejectedValueOnce(new Error("connection lost"));
    mocks.getPublication
      .mockResolvedValueOnce({ publication: null })
      .mockRejectedValueOnce(new Error("status unavailable"));
    renderPublishing();

    fireEvent.click(await screen.findByRole("button", { name: "Publish approved post" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish this approved post?" });
    markReviewedImageLoaded(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish approved post" }));

    expect((await screen.findByRole("alert")).textContent).toContain("result is uncertain");
  });
});

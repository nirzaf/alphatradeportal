import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PromotionRevision } from "@/api/promotions";
import FacebookPagePublishing from "@/components/dashboard/FacebookPagePublishing";

const mocks = vi.hoisted(() => ({
  listPages: vi.fn(),
  startOAuth: vi.fn(),
  candidates: vi.fn(),
  completeOAuth: vi.fn(),
  disconnect: vi.fn(),
  getPublication: vi.fn(),
  listHistory: vi.fn(),
  preview: vi.fn(),
  publish: vi.fn(),
}));

vi.mock("@/api/facebookPublishing", () => ({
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

const revision: PromotionRevision = {
  draftId: "draft-1",
  revisionId: "revision-1",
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

function renderPublishing(initialEntry = "/", selected = revision) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <LanguageProvider fixedLanguage="en">
        <RouterLocation />
        <FacebookPagePublishing revision={selected} language="en" />
      </LanguageProvider>
    </MemoryRouter>,
  );
}

function renderConnectionOnly() {
  return render(
    <MemoryRouter>
      <LanguageProvider fixedLanguage="en">
        <FacebookPagePublishing language="en" />
      </LanguageProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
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
    expect(within(history).getByText("Integration tea")).toBeTruthy();
    expect(within(history).getByText("Saved revision 3")).toBeTruthy();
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

    expect(await screen.findByText("Publication unconfirmed")).toBeTruthy();
    expect(screen.getByText(/will not resend this attempt/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Page to check" }).getAttribute("href")).toBe(
      "https://www.facebook.com/123",
    );
    expect(screen.getByRole("button", { name: "Check status" })).toBeTruthy();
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
    ).toBe("#promotion-revisions");
    expect(within(history).queryByRole("button", { name: "Review and prepare retry" })).toBeNull();
    expect(mocks.publish).not.toHaveBeenCalled();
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
    ["UNKNOWN_SERVER_ERROR", 503, "The result is uncertain"],
    ["UNKNOWN_TIMEOUT", 408, "The result is uncertain"],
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
      })
      .mockResolvedValueOnce({
        items: [historyItem({ operationId: "older-attempt", productName: "Older tea" })],
        total: 2,
        limit: 25,
        offset: 1,
      });
    renderConnectionOnly();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not refresh publishing history",
    );
    expect(screen.getByRole("alert").textContent).not.toContain("private transport detail");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("Integration tea")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Load older attempts" }));
    expect(await screen.findByText("Older tea")).toBeTruthy();
    expect(mocks.listHistory).toHaveBeenLastCalledWith({ limit: 25, offset: 1 });
  });

  it("keeps a failed retry outcome unconfirmed and never replays it", async () => {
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
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish this attempt" }));

    expect((await screen.findByRole("alert")).textContent).toContain("The result is uncertain");
    expect(await screen.findByText("Publication unconfirmed")).toBeTruthy();
    expect(mocks.publish).toHaveBeenCalledOnce();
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
    fireEvent.click(reconnectButtons[0]);

    expect((await screen.findByRole("alert")).textContent).toContain("Could not complete");
    expect(screen.getByRole("alert").textContent).not.toContain("private provider detail");
    fireEvent.click(reconnectButtons[1]);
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
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish this attempt" }));
    await waitFor(() =>
      expect(mocks.publish).toHaveBeenCalledWith({
        operationId: "retry-operation-1",
        pageId: "123",
        revisionId: revision.revisionId,
        language: "en",
        retryOfOperationId: "failed-op-1",
        previewToken: "retry-preview-token",
      }),
    );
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
    fireEvent.click(preview.getByRole("button", { name: "Publish to Facebook" }));
    expect(mocks.publish).toHaveBeenCalledWith({
      operationId: "operation-1",
      pageId: "123",
      revisionId: revision.revisionId,
      language: "en",
      previewToken: "confirmation-token",
    });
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
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish to Facebook" }));
    expect((await screen.findByRole("alert")).textContent).toContain("preview is no longer valid");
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

  it("requires explicit confirmation and then displays the published post", async () => {
    renderPublishing();

    fireEvent.click(await screen.findByRole("button", { name: "Publish approved post" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish this approved post?" });
    expect(within(dialog).getByText("Fresh tea")).toBeTruthy();
    expect(within(dialog).getByText(revision.destinationUrl)).toBeTruthy();
    expect(mocks.publish).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(mocks.publish).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Publish approved post" }));
    const confirmation = await screen.findByRole("dialog", {
      name: "Publish this approved post?",
    });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Publish approved post" }));

    await waitFor(() => expect(mocks.publish).toHaveBeenCalledOnce());
    expect(mocks.publish).toHaveBeenCalledWith({
      operationId: "operation-1",
      pageId: "123",
      revisionId: revision.revisionId,
      language: "en",
    });
    expect(
      (await screen.findByRole("link", { name: "Open published post" })).getAttribute("href"),
    ).toBe("https://www.facebook.com/123_789");
  });

  it("uses the one-time OAuth handoff to select and connect the chosen Page", async () => {
    renderPublishing("/?section=business-content#facebook_handoff=handoff-code");

    expect(await screen.findByRole("combobox", { name: "Choose a Facebook Page" })).toBeTruthy();
    expect(mocks.candidates).toHaveBeenCalledWith("handoff-code");
    await waitFor(() =>
      expect(screen.getByTestId("router-location").textContent).toBe("/?section=business-content"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Connect Facebook Page" }));

    await waitFor(() => expect(mocks.completeOAuth).toHaveBeenCalledWith("handoff-code", "456"));
    expect(mocks.listPages).toHaveBeenCalledTimes(2);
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

  it("reports page-load and OAuth-candidate failures", async () => {
    mocks.listPages.mockRejectedValueOnce(new Error("offline"));
    renderPublishing();
    expect((await screen.findByRole("alert")).textContent).toContain("Could not complete");

    cleanup();
    mocks.listPages.mockResolvedValue({ canConnect: true, pages: [] });
    mocks.candidates.mockRejectedValueOnce(new Error("expired handoff"));
    renderPublishing("/#facebook_handoff=expired");
    expect((await screen.findByRole("alert")).textContent).toContain("Could not complete");
  });

  it("shows connect failures without navigating away", async () => {
    mocks.listPages.mockResolvedValueOnce({ canConnect: true, pages: [] });
    mocks.startOAuth.mockRejectedValueOnce(new Error("not configured"));
    renderPublishing();

    fireEvent.click(await screen.findByRole("button", { name: "Connect Facebook Page" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Could not complete");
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

    expect((await screen.findByRole("alert")).textContent).toContain("Could not complete");
    expect(screen.getByRole("button", { name: "Publish approved post" })).toBeTruthy();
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
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish approved post" }));

    expect((await screen.findByRole("alert")).textContent).toContain("result is uncertain");
  });
});

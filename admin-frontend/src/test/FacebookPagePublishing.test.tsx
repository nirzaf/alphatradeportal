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

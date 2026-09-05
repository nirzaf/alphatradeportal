import { BrowserRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LanguageProvider as BaseLanguageProvider, QueryProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import FeedbackPanel from "@/components/FeedbackPanel";
import * as api from "@/api/superAdmin";

function LanguageProvider({
  children,
  fixedLanguage,
}: {
  children: ReactNode;
  fixedLanguage: "en";
}) {
  return (
    <BaseLanguageProvider fixedLanguage={fixedLanguage}>
      <BrowserRouter>
        <QueryProvider>{children}</QueryProvider>
      </BrowserRouter>
    </BaseLanguageProvider>
  );
}

vi.mock("@/api/superAdmin", () => ({
  feedback: vi.fn(),
  feedbackDetail: vi.fn(),
  updateFeedback: vi.fn(),
  feedbackAttachment: vi.fn(),
}));

const feedback = vi.mocked(api.feedback);
const feedbackDetail = vi.mocked(api.feedbackDetail);
const updateFeedback = vi.mocked(api.updateFeedback);
const feedbackAttachment = vi.mocked(api.feedbackAttachment);

const item = {
  id: 7,
  sourcePortal: "buyer" as const,
  category: "bug" as const,
  subject: "Catalog search issue",
  status: "new" as const,
  submitterName: "Trade Buyer",
  submitterEmail: "buyer@example.test",
  submitterBusinessName: "Trade Stores",
  createdAt: "2026-08-23T00:00:00Z",
  updatedAt: "2026-08-23T00:00:00Z",
};

const detail = {
  ...item,
  message: "Search results are stale after changing the category.",
  pagePath: "/catalog?q=tea",
  submitterUserId: 4,
  submitterAuthUserId: "auth-4",
  submitterRole: "buyer",
  internalNotes: "Initial triage",
  resolvedAt: null,
  resolvedByUserId: null,
  artifactStatus: "legacy_missing" as const,
  diagnosticEventCount: 0,
  diagnosticErrorCount: 0,
};

describe("FeedbackPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    feedback.mockResolvedValue({
      items: [item],
      page: 1,
      limit: 25,
      totalCount: 1,
      nextPage: null,
    });
    feedbackDetail.mockResolvedValue(detail);
    updateFeedback.mockResolvedValue({ ...detail, status: "resolved", internalNotes: "Reviewed" });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("filters, opens a feedback detail, and saves status and notes", async () => {
    const onSelectFeedback = vi.fn();
    render(
      <LanguageProvider fixedLanguage="en">
        <FeedbackPanel
          selectedFeedbackId={null}
          onSelectFeedback={onSelectFeedback}
          onStepUpRequired={vi.fn()}
        />
      </LanguageProvider>,
    );

    expect(await screen.findByText("Catalog search issue")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "catalog" } });
    await waitFor(() =>
      expect(feedback).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: "catalog", page: 1 }),
        expect.objectContaining({ signal: expect.anything() }),
      ),
    );
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-08-01" } });
    await waitFor(() =>
      expect(feedback).toHaveBeenLastCalledWith(
        expect.objectContaining({ date_from: "2026-08-01T00:00:00Z", page: 1 }),
        expect.objectContaining({ signal: expect.anything() }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Catalog search issue" }));
    expect(onSelectFeedback).toHaveBeenCalledWith(7);

    cleanup();
    render(
      <LanguageProvider fixedLanguage="en">
        <FeedbackPanel
          selectedFeedbackId={7}
          onSelectFeedback={onSelectFeedback}
          onStepUpRequired={vi.fn()}
        />
      </LanguageProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Catalog search issue" })).toBeTruthy();
    expect(screen.getByText(/\/catalog\?q=tea/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Internal notes"), { target: { value: "Reviewed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save feedback" }));
    await waitFor(() =>
      expect(updateFeedback).toHaveBeenCalledWith(7, { status: "new", internalNotes: "Reviewed" }),
    );
  });

  it("requests a fresh elevated session when saving is rejected", async () => {
    const onStepUpRequired = vi.fn();
    updateFeedback.mockRejectedValue(
      new RequestError("Elevation expired", 403, "SUPER_ADMIN_ELEVATION_EXPIRED"),
    );
    render(
      <LanguageProvider fixedLanguage="en">
        <FeedbackPanel
          selectedFeedbackId={7}
          onSelectFeedback={vi.fn()}
          onStepUpRequired={onStepUpRequired}
        />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Catalog search issue" });
    fireEvent.change(screen.getByLabelText("Internal notes"), { target: { value: "Reviewed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save feedback" }));
    await waitFor(() => expect(onStepUpRequired).toHaveBeenCalledOnce());
  });

  it("refreshes the current filtered list even when the query is still fresh", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <FeedbackPanel
          selectedFeedbackId={null}
          onSelectFeedback={vi.fn()}
          onStepUpRequired={vi.fn()}
        />
      </LanguageProvider>,
    );

    expect(await screen.findByText("Catalog search issue")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "catalog" } });
    await waitFor(() =>
      expect(feedback).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: "catalog", page: 1 }),
        expect.objectContaining({ signal: expect.anything() }),
      ),
    );
    const requestCountBeforeRefresh = feedback.mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    await waitFor(() =>
      expect(feedback.mock.calls.length).toBeGreaterThan(requestCountBeforeRefresh),
    );
    expect(feedback).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: "catalog", page: 1 }),
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(screen.getByText("Catalog search issue")).toBeTruthy();
  });

  it("updates the table status as soon as the save succeeds", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <FeedbackPanel
          selectedFeedbackId={7}
          onSelectFeedback={vi.fn()}
          onStepUpRequired={vi.fn()}
        />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Catalog search issue" });

    fireEvent.change(
      screen.getByRole("dialog").querySelector("#feedback-detail-status") as HTMLSelectElement,
      { target: { value: "resolved" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save feedback" }));

    await waitFor(() =>
      expect(updateFeedback).toHaveBeenCalledWith(
        7,
        expect.objectContaining({ status: "resolved" }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Catalog search issue" })).toBeTruthy(),
    );
  });

  it("opens a screenshot in a large viewer and revokes its object URL", async () => {
    const screenshot = {
      id: 22,
      kind: "screenshot" as const,
      filename: "feedback.png",
      mimeType: "image/png",
      sizeBytes: 128,
      sha256: "sha256",
      width: 1600,
      height: 900,
      createdAt: "2026-08-23T00:00:00Z",
    };
    feedbackDetail.mockResolvedValue({
      ...detail,
      artifactStatus: "complete",
      diagnosticEventCount: 1,
      diagnosticErrorCount: 0,
      attachments: [screenshot],
    });
    feedbackAttachment.mockResolvedValue({
      blob: new Blob(["image"], { type: "image/png" }),
      filename: screenshot.filename,
    });
    const createObjectURL = vi.fn(() => "blob:feedback-preview");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });

    render(
      <LanguageProvider fixedLanguage="en">
        <FeedbackPanel
          selectedFeedbackId={7}
          onSelectFeedback={vi.fn()}
          onStepUpRequired={vi.fn()}
        />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Catalog search issue" });
    fireEvent.click(screen.getByRole("button", { name: "Preview screenshot" }));

    expect(feedbackAttachment).toHaveBeenCalledWith(7, 22, { signal: expect.any(AbortSignal) });
    expect(
      (await screen.findByRole("img", { name: "Sanitized feedback screenshot" })).getAttribute(
        "src",
      ),
    ).toBe("blob:feedback-preview");

    const closeButtons = screen.getAllByRole("button", { name: "Close" });
    fireEvent.click(closeButtons[closeButtons.length - 1]);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:feedback-preview"));
  });
});

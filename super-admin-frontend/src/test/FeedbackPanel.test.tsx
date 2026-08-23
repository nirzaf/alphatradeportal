import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import FeedbackPanel from "@/components/FeedbackPanel";
import * as api from "@/api/superAdmin";

vi.mock("@/api/superAdmin", () => ({
  feedback: vi.fn(),
  feedbackDetail: vi.fn(),
  updateFeedback: vi.fn(),
}));

const feedback = vi.mocked(api.feedback);
const feedbackDetail = vi.mocked(api.feedbackDetail);
const updateFeedback = vi.mocked(api.updateFeedback);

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
};

function renderPanel(onStepUpRequired = vi.fn()) {
  return render(
    <LanguageProvider fixedLanguage="en">
      <FeedbackPanel selectedFeedbackId={null} onSelectFeedback={vi.fn()} onStepUpRequired={onStepUpRequired} />
    </LanguageProvider>,
  );
}

describe("FeedbackPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    feedback.mockResolvedValue({ items: [item], page: 1, limit: 25, totalCount: 1, nextPage: null });
    feedbackDetail.mockResolvedValue(detail);
    updateFeedback.mockResolvedValue({ ...detail, status: "resolved", internalNotes: "Reviewed" });
  });

  afterEach(cleanup);

  it("filters, opens a feedback detail, and saves status and notes", async () => {
    const onSelectFeedback = vi.fn();
    render(
      <LanguageProvider fixedLanguage="en">
        <FeedbackPanel selectedFeedbackId={null} onSelectFeedback={onSelectFeedback} onStepUpRequired={vi.fn()} />
      </LanguageProvider>,
    );

    expect(await screen.findByText("Catalog search issue")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "catalog" } });
    await waitFor(() => expect(feedback).toHaveBeenLastCalledWith(expect.objectContaining({ search: "catalog", page: 1 }), expect.objectContaining({ signal: expect.anything() })));
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-08-01" } });
    await waitFor(() => expect(feedback).toHaveBeenLastCalledWith(expect.objectContaining({ date_from: "2026-08-01T00:00:00Z", page: 1 }), expect.objectContaining({ signal: expect.anything() })));

    fireEvent.click(screen.getByRole("link", { name: "Catalog search issue, New" }));
    expect(onSelectFeedback).toHaveBeenCalledWith(7);

    cleanup();
    render(
      <LanguageProvider fixedLanguage="en">
        <FeedbackPanel selectedFeedbackId={7} onSelectFeedback={onSelectFeedback} onStepUpRequired={vi.fn()} />
      </LanguageProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Catalog search issue" })).toBeTruthy();
    expect(screen.getByText(/\/catalog\?q=tea/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Internal notes"), { target: { value: "Reviewed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save feedback" }));
    await waitFor(() => expect(updateFeedback).toHaveBeenCalledWith(7, { status: "new", internalNotes: "Reviewed" }));
  });

  it("requests a fresh elevated session when saving is rejected", async () => {
    const onStepUpRequired = vi.fn();
    updateFeedback.mockRejectedValue(new RequestError("Elevation expired", 403, "SUPER_ADMIN_ELEVATION_EXPIRED"));
    render(
      <LanguageProvider fixedLanguage="en">
        <FeedbackPanel selectedFeedbackId={7} onSelectFeedback={vi.fn()} onStepUpRequired={onStepUpRequired} />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Catalog search issue" });
    fireEvent.change(screen.getByLabelText("Internal notes"), { target: { value: "Reviewed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save feedback" }));
    await waitFor(() => expect(onStepUpRequired).toHaveBeenCalledOnce());
  });
});

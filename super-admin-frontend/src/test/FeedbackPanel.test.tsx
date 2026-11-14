import { BrowserRouter } from "react-router-dom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import {
  LanguageProvider as BaseLanguageProvider,
  QueryProvider,
  queryKeys,
} from "@alphatrade/shared";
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
  deleteFeedback: vi.fn(),
  feedbackAttachment: vi.fn(),
}));

const feedback = vi.mocked(api.feedback);
const feedbackDetail = vi.mocked(api.feedbackDetail);
const updateFeedback = vi.mocked(api.updateFeedback);
const deleteFeedback = vi.mocked(api.deleteFeedback);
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function renderReview() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onSelectFeedback = vi.fn();
  render(
    <BaseLanguageProvider fixedLanguage="en">
      <BrowserRouter>
        <QueryClientProvider client={client}>
          <FeedbackPanel
            selectedFeedbackId={7}
            onSelectFeedback={onSelectFeedback}
            onStepUpRequired={vi.fn()}
          />
        </QueryClientProvider>
      </BrowserRouter>
    </BaseLanguageProvider>,
  );
  await screen.findByRole("heading", { name: "Catalog search issue" });
  const dialog = screen.getByRole("dialog");
  return {
    client,
    onSelectFeedback,
    dialog,
    notes: within(dialog).getByLabelText("Internal notes") as HTMLTextAreaElement,
    status: within(dialog).getByLabelText("Status") as HTMLSelectElement,
    save: within(dialog).getByRole("button", { name: "Save feedback" }) as HTMLButtonElement,
  };
}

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
    deleteFeedback.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("locks edits and every dialog dismissal through save and list/detail refetch", async () => {
    const pendingSave = deferred<api.FeedbackDetail>();
    updateFeedback.mockReturnValueOnce(pendingSave.promise);
    const { notes, status, save, dialog, onSelectFeedback } = await renderReview();
    const pendingList = deferred<Awaited<ReturnType<typeof api.feedback>>>();
    const pendingDetail = deferred<api.FeedbackDetail>();
    feedback.mockReturnValueOnce(pendingList.promise);
    feedbackDetail.mockReturnValueOnce(pendingDetail.promise);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.change(notes, { target: { value: "Reviewed" } });
    fireEvent.change(status, { target: { value: "resolved" } });
    fireEvent.click(save);

    function expectLocked() {
      expect(notes.disabled).toBe(true);
      expect(status.disabled).toBe(true);
      expect(save.disabled).toBe(true);
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      fireEvent.keyDown(document, { key: "Escape" });
      fireEvent.mouseDown(dialog.previousElementSibling!);
      expect(onSelectFeedback).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
    }
    expectLocked();
    await act(async () =>
      pendingSave.resolve({ ...detail, status: "resolved", internalNotes: "Reviewed" }),
    );
    await waitFor(() => expect(feedbackDetail).toHaveBeenCalledTimes(2));
    expectLocked();
    await act(async () =>
      pendingList.resolve({ items: [item], page: 1, limit: 25, totalCount: 1, nextPage: null }),
    );
    expectLocked();
    // Even a stale refetch cannot replace the successful save's baseline.
    await act(async () => pendingDetail.resolve(detail));
    await waitFor(() => expect(notes.disabled).toBe(false));
    expect(notes.value).toBe("Reviewed");
    expect(status.value).toBe("resolved");
    expect(save.disabled).toBe(true);
    expect(within(dialog).getByRole("status")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(onSelectFeedback).toHaveBeenCalledWith(null);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("preserves dirty notes and status when the detail query refreshes", async () => {
    const { client, notes, status, save, dialog, onSelectFeedback } = await renderReview();
    fireEvent.change(notes, { target: { value: "My unsaved triage" } });
    fireEvent.change(status, { target: { value: "in_review" } });
    feedbackDetail.mockResolvedValueOnce({
      ...detail,
      internalNotes: "Another reviewer",
      status: "dismissed",
    });
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.superAdminFeedbackDetail(7) });
    });
    expect(notes.value).toBe("My unsaved triage");
    expect(status.value).toBe("in_review");
    expect(save.disabled).toBe(false);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(onSelectFeedback).not.toHaveBeenCalled();
  });

  it("accepts fresh detail data while clean", async () => {
    const { client, notes, status, save } = await renderReview();
    feedbackDetail.mockResolvedValueOnce({
      ...detail,
      internalNotes: "Fresh triage",
      status: "in_review",
    });
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.superAdminFeedbackDetail(7) });
    });
    await waitFor(() => expect(notes.value).toBe("Fresh triage"));
    expect(status.value).toBe("in_review");
    expect(save.disabled).toBe(true);
  });

  it("keeps failed drafts editable and reports save errors inside the dialog", async () => {
    updateFeedback.mockRejectedValueOnce(new Error("Offline"));
    const { notes, status, save, dialog } = await renderReview();
    fireEvent.change(notes, { target: { value: "Keep this draft" } });
    fireEvent.change(status, { target: { value: "in_review" } });
    fireEvent.click(save);
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(notes.value).toBe("Keep this draft");
    expect(status.value).toBe("in_review");
    expect(notes.disabled).toBe(false);
    expect(status.disabled).toBe(false);
    expect(save.disabled).toBe(false);
    expect(within(dialog).queryByRole("status")).toBeNull();
  });

  it("keeps list errors outside the open review dialog", async () => {
    feedback.mockRejectedValueOnce(new Error("Offline"));
    const { dialog } = await renderReview();
    const alert = await screen.findByRole("alert");
    expect(dialog.contains(alert)).toBe(false);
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

  it("deletes the selected feedback after simple confirmation", async () => {
    const onSelectFeedback = vi.fn();
    render(
      <LanguageProvider fixedLanguage="en">
        <FeedbackPanel
          selectedFeedbackId={7}
          onSelectFeedback={onSelectFeedback}
          onStepUpRequired={vi.fn()}
        />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Catalog search issue" });
    fireEvent.click(screen.getByRole("button", { name: "Delete feedback" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(deleteFeedback).toHaveBeenCalledWith(7));
    expect(onSelectFeedback).toHaveBeenCalledWith(null);
  });

  it("requests elevation or reports a deletion error", async () => {
    const onStepUpRequired = vi.fn();
    deleteFeedback.mockRejectedValueOnce(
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
    fireEvent.click(screen.getByRole("button", { name: "Delete feedback" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(onStepUpRequired).toHaveBeenCalledOnce());

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    deleteFeedback.mockRejectedValueOnce(new Error("Offline"));
    fireEvent.click(screen.getByRole("button", { name: "Delete feedback" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Feedback deletion failed.");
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

  it.each([
    [1600, 900],
    [null, null],
  ])(
    "opens a screenshot with dimensions %s x %s and revokes its object URL",
    async (width, height) => {
      const screenshot = {
        id: 22,
        kind: "screenshot" as const,
        filename: "feedback.png",
        mimeType: "image/png",
        sizeBytes: 128,
        sha256: "sha256",
        width,
        height,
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
      const preview = screen.getByRole("img", { name: "Sanitized feedback screenshot" });
      expect(preview.getAttribute("width")).toBe(width === null ? null : String(width));
      expect(preview.getAttribute("height")).toBe(height === null ? null : String(height));
      expect(preview.parentElement?.className).toContain("min-h-[min(72dvh,720px)]");

      const closeButtons = screen.getAllByRole("button", { name: "Close" });
      fireEvent.click(closeButtons[closeButtons.length - 1]);
      await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:feedback-preview"));
    },
  );

  it("distinguishes a browser open failure from retrieving a diagnostics attachment", async () => {
    feedbackDetail.mockResolvedValue({
      ...detail,
      attachments: [
        {
          id: 23,
          kind: "diagnostics",
          filename: "diagnostics.json",
          mimeType: "application/json",
          sizeBytes: 40,
          sha256: "hash",
          createdAt: "2026-08-23T00:00:00Z",
        },
      ],
    });
    feedbackAttachment.mockResolvedValue({
      blob: new Blob(['{"events":[]}']),
      filename: "diagnostics.json",
    });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: vi.fn(() => "blob:diagnostics"), revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
      throw new Error("browser refused the download");
    });
    await renderReview();
    fireEvent.click(screen.getByRole("button", { name: "Download diagnostics" }));
    expect(
      await screen.findByText("The attachment was retrieved, but the browser could not open it."),
    ).toBeTruthy();
    expect(feedbackAttachment).toHaveBeenCalledWith(7, 23);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:diagnostics");
  });
});

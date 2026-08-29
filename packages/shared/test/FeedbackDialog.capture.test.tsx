import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const diagnosticsMocks = vi.hoisted(() => ({
  captureFeedbackScreenshot: vi.fn(),
  getFeedbackDiagnosticsSnapshot: vi.fn(),
}));
vi.mock("../src/diagnostics", () => diagnosticsMocks);

import FeedbackDialog from "../src/components/common/FeedbackDialog";
import { LanguageProvider } from "../src/i18n";

afterEach(cleanup);

const response = {
  id: 42,
  sourcePortal: "buyer" as const,
  category: "general" as const,
  subject: "Subject",
  status: "new" as const,
  createdAt: "2026-08-23T00:00:00Z",
};

function renderCaptureDialog() {
  const onClose = vi.fn();
  const createObjectURL = vi.fn(() => "blob:feedback-preview");
  const revokeObjectURL = vi.fn();
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeObjectURL });
  const submitFeedback = vi.fn().mockResolvedValue(response);
  const root = document.createElement("main");
  root.setAttribute("data-feedback-capture-root", "true");
  document.body.appendChild(root);
  const view = render(
    <LanguageProvider fixedLanguage="en">
      <FeedbackDialog open onClose={onClose} submitFeedback={submitFeedback} />
    </LanguageProvider>,
  );
  return { ...view, onClose, submitFeedback, createObjectURL, revokeObjectURL, root };
}

describe("FeedbackDialog screenshot metadata", () => {
  afterEach(() => {
    diagnosticsMocks.captureFeedbackScreenshot.mockReset();
    diagnosticsMocks.getFeedbackDiagnosticsSnapshot.mockReset();
    document.querySelector("[data-feedback-capture-root]")?.remove();
  });

  it("previews a captured screenshot, masks the category fallback, and revokes the preview URL", async () => {
    const screenshot = new Blob(["image"], { type: "image/webp" });
    diagnosticsMocks.captureFeedbackScreenshot.mockResolvedValue(screenshot);
    diagnosticsMocks.getFeedbackDiagnosticsSnapshot.mockReturnValue({
      schemaVersion: 1,
      generatedAt: "2026-08-23T00:00:00Z",
      pagePath: "/catalog",
      client: { releaseSha: "release", appVersion: "1", language: "en" },
      capture: { screenshotStatus: "captured", diagnosticsStatus: "captured" },
      events: [{ kind: "react_error", level: "error", message: "failed", stack: "Error: failed" }],
    });
    const view = renderCaptureDialog();

    await waitFor(() => expect(screen.getByAltText("Sanitized feedback screenshot")).toBeTruthy());
    expect(view.createObjectURL).toHaveBeenCalledWith(screenshot);
    expect(screen.getByText(/1 diagnostic events captured/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "unsupported" } });
    expect((screen.getByLabelText("Category") as HTMLSelectElement).value).toBe("general");

    view.unmount();
    expect(view.revokeObjectURL).toHaveBeenCalledWith("blob:feedback-preview");
  });
});

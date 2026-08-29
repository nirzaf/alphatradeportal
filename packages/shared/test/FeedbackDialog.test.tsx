import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import FeedbackDialog from "../src/components/common/FeedbackDialog";
import { LanguageProvider } from "../src/i18n";

afterEach(cleanup);

const submittedFeedback = {
  id: 42,
  sourcePortal: "buyer" as const,
  category: "general" as const,
  subject: "Checkout issue",
  status: "new" as const,
  createdAt: "2026-08-23T00:00:00Z",
};

function renderDialog(submitFeedback = vi.fn().mockResolvedValue(submittedFeedback)) {
  const onClose = vi.fn();
  const onSubmitted = vi.fn();
  render(
    <LanguageProvider fixedLanguage="en">
      <FeedbackDialog
        open
        onClose={onClose}
        onSubmitted={onSubmitted}
        submitFeedback={submitFeedback}
      />
    </LanguageProvider>,
  );
  return { onClose, onSubmitted };
}

describe("FeedbackDialog", () => {
  it("validates short feedback before making a request", () => {
    const submitFeedback = vi.fn();
    renderDialog(submitFeedback);

    fireEvent.submit(screen.getByRole("button", { name: "Submit feedback" }).closest("form")!);

    expect(screen.getByRole("alert").textContent).toContain(
      "Enter a subject of at least 3 characters.",
    );
    expect(submitFeedback).not.toHaveBeenCalled();
  });

  it("trims and submits feedback with the current page path", async () => {
    window.history.replaceState({}, "", "/orders?status=open");
    const submitFeedback = vi.fn().mockResolvedValue(submittedFeedback);
    const { onClose, onSubmitted } = renderDialog(submitFeedback);

    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "  Checkout issue  " } });
    fireEvent.change(screen.getByRole("textbox", { name: /^Message/ }), {
      target: { value: "  The order summary does not load.  " },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Submit feedback" }).getAttribute("disabled"),
      ).toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Submit feedback" }));

    await waitFor(() =>
      expect(submitFeedback).toHaveBeenCalledWith(
        expect.objectContaining({
          category: "general",
          subject: "Checkout issue",
          message: "The order summary does not load.",
          pagePath: "/orders",
        }),
        expect.objectContaining({ diagnostics: expect.any(Blob) }),
      ),
    );
    expect(onSubmitted).toHaveBeenCalledWith(submittedFeedback);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

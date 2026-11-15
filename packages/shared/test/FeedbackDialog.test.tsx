import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import FeedbackDialog from "../src/components/common/FeedbackDialog";
import { LanguageProvider } from "../src/i18n";
import { RequestError } from "../src/api/client";
import type { SubmitFeedback } from "../src/api/feedback";

afterEach(cleanup);

const submittedFeedback = {
  id: 42,
  sourcePortal: "buyer" as const,
  category: "general" as const,
  subject: "Checkout issue",
  status: "new" as const,
  createdAt: "2026-08-23T00:00:00Z",
};

function renderDialog(
  submitFeedback = vi.fn().mockResolvedValue(submittedFeedback),
  language: "en" | "ta" | "si" = "en",
) {
  const onClose = vi.fn();
  const onSubmitted = vi.fn();
  render(
    <LanguageProvider fixedLanguage={language}>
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

function RetainedDialogHarness({ submitFeedback }: { submitFeedback: SubmitFeedback }) {
  const [open, setOpen] = useState(true);
  const [retained, setRetained] = useState(false);
  return (
    <LanguageProvider fixedLanguage="en">
      {!open && (
        <button type="button" onClick={() => setOpen(true)}>
          Open feedback
        </button>
      )}
      {(open || retained) && (
        <FeedbackDialog
          open={open}
          onClose={() => setOpen(false)}
          onSubmissionUnknown={() => setRetained(true)}
          onStartNewSubmission={() => setRetained(false)}
          submitFeedback={submitFeedback}
        />
      )}
    </LanguageProvider>
  );
}

describe("FeedbackDialog", () => {
  it("keeps the draft and blocks a duplicate submission when the response is lost", async () => {
    const submitFeedback = vi
      .fn()
      .mockRejectedValue(
        new RequestError("Private transport detail", 503, null, null, "feedback-ref"),
      );
    render(<RetainedDialogHarness submitFeedback={submitFeedback} />);
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Checkout issue" } });
    const message = screen.getByRole("textbox", { name: /^Message/ });
    fireEvent.change(message, { target: { value: "The order summary does not load." } });
    fireEvent.click(screen.getByRole("checkbox"));
    const send = screen.getByRole("button", { name: "Submit feedback" });
    await waitFor(() => expect(send).toHaveProperty("disabled", false));
    fireEvent.click(send);
    await screen.findByText(/couldn't confirm whether the server received.*feedback-ref/i);
    expect(send).toHaveProperty("disabled", true);
    expect(message).toHaveProperty("value", "The order summary does not load.");
    expect(screen.getByRole("alert").textContent).not.toContain("Private transport detail");
    expect(submitFeedback).toHaveBeenCalledOnce();

    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    expect(screen.queryByLabelText("Message")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open feedback" }));
    expect(screen.getByRole("textbox", { name: /^Message/ })).toHaveProperty(
      "value",
      "The order summary does not load.",
    );
    expect(screen.getByRole("button", { name: "Submit feedback" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(submitFeedback).toHaveBeenCalledOnce();

    fireEvent.click(
      screen.getByRole("button", { name: "I checked for it; start a new submission" }),
    );
    expect(screen.getByRole("textbox", { name: /^Message/ })).toHaveProperty("value", "");
    expect(screen.queryByText(/could not confirm whether the server received/i)).toBeNull();
  });

  it("keeps correctable attachment failures actionable and preserves the draft", async () => {
    const submitFeedback = vi
      .fn()
      .mockRejectedValue(
        new RequestError("Private validation detail", 422, "SCREENSHOT_TOO_LARGE"),
      );
    renderDialog(submitFeedback);
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Checkout issue" } });
    const message = screen.getByRole("textbox", { name: /^Message/ });
    fireEvent.change(message, { target: { value: "The order summary does not load." } });
    fireEvent.click(screen.getByRole("checkbox"));
    const send = screen.getByRole("button", { name: "Submit feedback" });
    await waitFor(() => expect(send).toHaveProperty("disabled", false));
    fireEvent.click(send);
    await screen.findByText("The screenshot is too large. Retake it and try again.");

    expect(message).toHaveProperty("value", "The order summary does not load.");
    expect(send).toHaveProperty("disabled", false);
    expect(screen.getByRole("alert").textContent).not.toContain("Private validation detail");
    expect(submitFeedback).toHaveBeenCalledOnce();
  });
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

  it.each([
    {
      language: "ta" as const,
      privacy:
        "இந்த பயன்பாட்டின் திரைப்பிடிப்பும் தொழில்நுட்பத் தகவல்களும் Super Admin-க்கு அனுப்பப்படும். கடவுச்சொற்கள், டோக்கன்கள், படிவத்தில் உள்ள மதிப்புகள் மற்றும் தொடர்பு விவரங்கள் மறைக்கப்படும்.",
      acknowledgement:
        "இந்த திரைப்பிடிப்பும் தொழில்நுட்ப அறிக்கையும் அனுப்பப்படுவதைப் புரிந்துகொண்டு ஒப்புக்கொள்கிறேன்.",
      absent: "விரிவான பிழை விவரங்கள் இல்லை",
      contactDetails: "தொடர்பு விவரங்கள்",
    },
    {
      language: "si" as const,
      privacy:
        "මෙම යෙදුමේ තිරපිටපතක් සහ තාක්ෂණික තොරතුරු Super Admin වෙත යවනු ලැබේ. මුරපද, ටෝකන, පෝරම අගයන් සහ සම්බන්ධතා තොරතුරු ආවරණය කරනු ලැබේ.",
      acknowledgement: "මෙම තිරපිටපත සහ තාක්ෂණික වාර්තාව යැවෙන බව තේරුම් ගෙන මම එකඟ වෙමි.",
      absent: "විස්තරාත්මක දෝෂ තොරතුරු නොමැත",
      contactDetails: "සම්බන්ධතා තොරතුරු",
    },
  ])(
    "shows complete $language consent wording",
    async ({ language, privacy, acknowledgement, contactDetails }) => {
      renderDialog(undefined, language);

      expect(await screen.findByText(privacy)).toBeTruthy();
      expect(screen.getByText(new RegExp(contactDetails))).toBeTruthy();
      expect(screen.getByText(acknowledgement)).toBeTruthy();
    },
  );

  it("shows the absent detailed-error label without a misleading zero count", async () => {
    renderDialog(undefined, "ta");

    await waitFor(() => expect(screen.getByText(/விரிவான பிழை விவரங்கள் இல்லை/)).toBeTruthy());
    expect(screen.queryByText(/0 விரிவான பிழை விவரங்கள் இல்லை/)).toBeNull();
  });

  it("focuses the subject field when subject is invalid", () => {
    renderDialog();
    fireEvent.submit(screen.getByRole("button", { name: "Submit feedback" }).closest("form")!);
    expect(document.activeElement).toBe(screen.getByLabelText("Subject"));
  });

  it("focuses the message field when message is invalid", () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Valid Subject" } });
    fireEvent.submit(screen.getByRole("button", { name: "Submit feedback" }).closest("form")!);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: /^Message/ }));
  });

  it("guards against accidental close when draft is entered", () => {
    const { onClose } = renderDialog();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Work in progress" } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: /unsaved.*changes/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

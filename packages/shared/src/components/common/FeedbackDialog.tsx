import { type ChangeEvent, useEffect, useRef, useState } from "react";
import type { SubmitEvent } from "react";
import { Camera, Send } from "lucide-react";
import Dialog from "./Dialog";
import AsyncButton from "./AsyncButton";
import { Select } from "../ui/Select";
import { TextInput } from "../ui/TextInput";
import { localizeErrorCode, useLanguage } from "../../i18n";
import { useUpdateBlocker } from "../../pwa/useUpdateBlocker";
import { RequestError } from "../../api/client";
import type {
  FeedbackCategory,
  FeedbackSubmissionResponse,
  SubmitFeedback,
} from "../../api/feedback";
import { captureFeedbackScreenshot, getFeedbackDiagnosticsSnapshot } from "../../diagnostics";

type Props = {
  open: boolean;
  onClose: () => void;
  submitFeedback: SubmitFeedback;
  onSubmissionUnknown?: () => void;
  onStartNewSubmission?: () => void;
  onSubmitted?: (response: FeedbackSubmissionResponse) => void;
};
const categories: Array<{
  value: FeedbackCategory;
  key:
    | "feedbackCategoryGeneral"
    | "feedbackCategoryBug"
    | "feedbackCategoryFeature"
    | "feedbackCategorySupport"
    | "feedbackCategoryOther";
}> = [
  { value: "general", key: "feedbackCategoryGeneral" },
  { value: "bug", key: "feedbackCategoryBug" },
  { value: "feature_request", key: "feedbackCategoryFeature" },
  { value: "support", key: "feedbackCategorySupport" },
  { value: "other", key: "feedbackCategoryOther" },
];
function parseCategory(value: string): FeedbackCategory {
  return ["general", "bug", "feature_request", "support", "other"].includes(value)
    ? (value as FeedbackCategory)
    : "general";
}

export default function FeedbackDialog({
  open,
  onClose,
  submitFeedback,
  onSubmissionUnknown,
  onStartNewSubmission,
  onSubmitted,
}: Props) {
  const { t, language, formatTime } = useLanguage();
  const [category, setCategory] = useState<FeedbackCategory>("general");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [subjectError, setSubjectError] = useState("");
  const [messageError, setMessageError] = useState("");
  const [pending, setPending] = useState(false);
  const [submissionUnknown, setSubmissionUnknown] = useState(false);
  const [screenshot, setScreenshot] = useState<Blob | null>(null);
  const [screenshotFailureCode, setScreenshotFailureCode] = useState<
    "SCREENSHOT_CAPTURE_FAILED" | "SCREENSHOT_CAPTURE_UNSUPPORTED"
  >();
  const [diagnosticSnapshot, setDiagnosticSnapshot] = useState<ReturnType<
    typeof getFeedbackDiagnosticsSnapshot
  > | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [capturedAt, setCapturedAt] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [discardPromptOpen, setDiscardPromptOpen] = useState(false);
  const subjectRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);

  const feedbackDirty =
    category !== "general" || Boolean(subject) || Boolean(message) || acknowledged;
  useUpdateBlocker(
    submissionUnknown || (open && (feedbackDirty || screenshot !== null || capturing || pending)),
    pending || capturing ? "write_in_flight" : "volatile_work",
    "feedback",
  );

  async function capture(): Promise<void> {
    setCapturing(true);
    setScreenshotFailureCode(undefined);
    setScreenshot(null);
    setCapturedAt(null);
    const root = document.querySelector<HTMLElement>("[data-feedback-capture-root]");
    try {
      if (!root) throw new Error("SCREENSHOT_CAPTURE_UNSUPPORTED");
      const blob = await captureFeedbackScreenshot(root);
      const now = new Date().toISOString();
      setScreenshot(blob);
      setCapturedAt(now);
      setDiagnosticSnapshot(getFeedbackDiagnosticsSnapshot(window.location.pathname, "captured"));
    } catch (cause) {
      const failureCode =
        cause instanceof Error && cause.message === "SCREENSHOT_CAPTURE_UNSUPPORTED"
          ? "SCREENSHOT_CAPTURE_UNSUPPORTED"
          : "SCREENSHOT_CAPTURE_FAILED";
      setScreenshotFailureCode(failureCode);
      setDiagnosticSnapshot(
        getFeedbackDiagnosticsSnapshot(window.location.pathname, "not_available"),
      );
    } finally {
      setCapturing(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    if (submissionUnknown) return;
    setCategory("general");
    setSubject("");
    setMessage("");
    setError("");
    setSubmissionUnknown(false);
    setSubjectError("");
    setMessageError("");
    setAcknowledged(false);
    setDiscardPromptOpen(false);
    setScreenshot(null);
    setDiagnosticSnapshot(null);
    setCapturedAt(null);
    void capture();
  }, [open, submissionUnknown]);

  useEffect(() => {
    if (!screenshot) {
      setPreviewUrl(null);
      return;
    }
    let url: string;
    try {
      url = URL.createObjectURL(screenshot);
    } catch {
      setPreviewUrl(null);
      return;
    }
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      setPreviewUrl(null);
    };
  }, [screenshot]);

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedSubject = subject.trim();
    const trimmedMessage = message.trim();
    setSubjectError("");
    setMessageError("");
    if (trimmedSubject.length < 3) {
      const nextError = t("feedbackSubjectError");
      setSubjectError(nextError);
      setError(nextError);
      subjectRef.current?.focus();
      return;
    }
    if (trimmedMessage.length < 10) {
      const nextError = t("feedbackMessageError");
      setMessageError(nextError);
      setError(nextError);
      messageRef.current?.focus();
      return;
    }
    if (pending || submissionUnknown || capturing || !diagnosticSnapshot || !acknowledged) return;
    setPending(true);
    setError("");
    try {
      const diagnostics = new Blob(
        [
          JSON.stringify({
            ...diagnosticSnapshot,
            capture: {
              ...diagnosticSnapshot.capture,
              screenshotStatus: screenshot ? "captured" : "not_available",
            },
          }),
        ],
        { type: "application/json" },
      );
      const response = await submitFeedback(
        {
          category,
          subject: trimmedSubject,
          message: trimmedMessage,
          pagePath: window.location.pathname.slice(0, 1024),
        },
        {
          screenshot,
          diagnostics,
          screenshotCaptureFailureCode: screenshotFailureCode,
          clientReleaseSha: import.meta.env.VITE_RELEASE_SHA || "unknown",
        },
      );
      onSubmitted?.(response);
      onClose();
    } catch (cause) {
      const request = cause instanceof RequestError ? cause : undefined;
      const knownRejection =
        request && request.status >= 400 && request.status < 500 && request.status !== 408;
      const message = knownRejection
        ? localizeErrorCode(language, request.code, request.requestId) || t("feedbackSubmitError")
        : t("feedbackSubmissionUnknown");
      setSubmissionUnknown(!knownRejection);
      if (!knownRejection) onSubmissionUnknown?.();
      setError(
        request?.requestId && !message.includes(request.requestId)
          ? `${message} ${t("readFailureReference", { requestId: request.requestId })}`
          : message,
      );
    } finally {
      setPending(false);
    }
  }

  const diagnosticEventCount = diagnosticSnapshot?.events.length ?? 0;
  const detailedErrorEventCount =
    diagnosticSnapshot?.events.filter((event) => Boolean(event.stack || event.componentStack))
      .length ?? 0;

  function requestClose() {
    if (pending) return;
    if (submissionUnknown) {
      onClose();
      return;
    }
    if (feedbackDirty) {
      setDiscardPromptOpen(true);
      return;
    }
    onClose();
  }

  if (!open) return null;
  return (
    <>
      <Dialog
        kicker={t("feedbackKicker")}
        title={t("sendFeedback")}
        closeLabel={t("close")}
        onClose={requestClose}
      >
        <form noValidate className="space-y-5" onSubmit={(event) => void handleSubmit(event)}>
          <p className="text-sm leading-6 text-ink-muted">{t("feedbackPrivacyNotice")}</p>
          <div
            className="rounded-xl border border-border bg-surface-subtle p-3 text-xs text-ink-muted"
            aria-live="polite"
          >
            <div className="flex items-center gap-2 font-bold text-ink">
              <Camera size={15} aria-hidden="true" />
              {capturing
                ? t("feedbackScreenshotCapturing")
                : screenshot
                  ? t("feedbackScreenshotReady")
                  : screenshotFailureCode
                    ? t("feedbackScreenshotCaptureFailed")
                    : t("feedbackScreenshotUnavailable")}
            </div>
            {screenshot && previewUrl && (
              <img
                src={previewUrl}
                alt={t("feedbackScreenshotAlt")}
                className="mt-3 max-h-48 w-full rounded-lg border border-border object-contain"
              />
            )}
            {capturedAt && (
              <p className="mt-1">
                {t("feedbackCaptureTimestamp")}: {formatTime(capturedAt)}
              </p>
            )}
            {!capturing && (
              <button
                type="button"
                className="mt-2 text-brand-dark underline"
                onClick={() => void capture()}
                disabled={submissionUnknown}
              >
                {t("feedbackRetakeScreenshot")}
              </button>
            )}
            <p className="mt-1">
              {diagnosticEventCount} {t("feedbackDiagnosticEvents")} ·{" "}
              {detailedErrorEventCount > 0
                ? `${detailedErrorEventCount} ${t("feedbackStacksPresent")}`
                : t("feedbackStacksAbsent")}
            </p>
          </div>
          <Select
            label={t("feedbackCategory")}
            name="feedback-category"
            autoComplete="off"
            value={category}
            disabled={submissionUnknown}
            onChange={(event: ChangeEvent<HTMLSelectElement>) =>
              setCategory(parseCategory(event.target.value))
            }
          >
            {categories.map(({ value, key }) => (
              <option key={value} value={value}>
                {t(key)}
              </option>
            ))}
          </Select>
          <TextInput
            id="feedback-subject"
            ref={subjectRef}
            label={t("feedbackSubject")}
            error={subjectError}
            value={subject}
            disabled={submissionUnknown}
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              setSubject(event.target.value);
              setSubjectError("");
            }}
            maxLength={160}
            placeholder={t("feedbackSubjectPlaceholder")}
            autoComplete="off"
            required
          />
          <label
            className="flex flex-col gap-1.5 w-full text-xs font-bold text-ink tracking-wide"
            htmlFor="feedback-message"
          >
            {t("feedbackMessage")}
            <textarea
              ref={messageRef}
              id="feedback-message"
              name="feedback-message"
              autoComplete="off"
              value={message}
              disabled={submissionUnknown}
              onChange={(event) => {
                setMessage(event.target.value);
                setMessageError("");
              }}
              maxLength={5000}
              minLength={10}
              rows={6}
              placeholder={t("feedbackMessagePlaceholder")}
              aria-describedby={messageError ? "feedback-message-error" : undefined}
              aria-invalid={Boolean(messageError)}
              className="w-full rounded-xl border border-border bg-surface px-3.5 py-3 text-sm font-normal text-ink"
              required
            />
            {messageError && (
              <span id="feedback-message-error" className="text-xs font-medium text-error">
                {messageError}
              </span>
            )}
            <span className="font-normal text-ink-muted">{message.length}/5000</span>
          </label>
          <label className="flex gap-2 text-xs text-ink-muted">
            <input
              type="checkbox"
              name="feedback-privacy-acknowledgement"
              checked={acknowledged}
              disabled={submissionUnknown}
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            {t("feedbackPrivacyAcknowledgement")}
          </label>
          {error && (
            <p
              className="rounded-lg border border-error/20 bg-error-soft px-3 py-2 text-xs font-semibold text-error-text"
              role="alert"
            >
              {error}
            </p>
          )}
          {submissionUnknown && (
            <button
              type="button"
              className="min-h-11 rounded-xl border border-border bg-white px-4 text-sm font-bold text-ink"
              onClick={() => {
                setSubmissionUnknown(false);
                onStartNewSubmission?.();
              }}
            >
              {t("feedbackStartNewSubmission")}
            </button>
          )}
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              className="min-h-11 rounded-xl border border-border bg-white px-4 text-sm font-bold text-ink"
              onClick={requestClose}
              disabled={pending}
            >
              {t(submissionUnknown ? "close" : "cancel")}
            </button>
            <AsyncButton
              type="submit"
              pending={pending}
              disabled={submissionUnknown || capturing || !diagnosticSnapshot || !acknowledged}
              pendingLabel={t("submitting")}
            >
              <Send size={15} aria-hidden="true" />
              <span>{t("submitFeedback")}</span>
            </AsyncButton>
          </div>
        </form>
      </Dialog>
      {discardPromptOpen && (
        <Dialog
          kicker={t("feedbackKicker")}
          title={t("feedbackUnsavedWarning")}
          closeLabel={t("close")}
          onClose={() => setDiscardPromptOpen(false)}
        >
          <div className="space-y-4">
            <p className="text-sm leading-6 text-ink-muted">{t("feedbackUnsavedWarning")}</p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                className="min-h-11 rounded-lg border border-border bg-white px-4 text-xs font-bold text-ink hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                onClick={() => setDiscardPromptOpen(false)}
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                className="min-h-11 rounded-lg border border-error/20 bg-error-soft px-4 text-xs font-bold text-error-text hover:bg-error-soft/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error"
                onClick={() => {
                  setDiscardPromptOpen(false);
                  onClose();
                }}
              >
                {t("discardChanges")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

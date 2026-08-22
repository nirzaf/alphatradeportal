import { type ChangeEvent, type FormEvent, useEffect, useState } from "react";
import { Send } from "lucide-react";
import Dialog from "./Dialog";
import AsyncButton from "./AsyncButton";
import { Select } from "../ui/Select";
import { TextInput } from "../ui/TextInput";
import { useLanguage } from "../../i18n";
import type { FeedbackCategory, FeedbackSubmission, FeedbackSubmissionResponse } from "../../api/feedback";

type Props = { open: boolean; onClose: () => void; submitFeedback: (body: FeedbackSubmission) => Promise<FeedbackSubmissionResponse>; onSubmitted?: (response: FeedbackSubmissionResponse) => void };
const categories: Array<{ value: FeedbackCategory; key: "feedbackCategoryGeneral" | "feedbackCategoryBug" | "feedbackCategoryFeature" | "feedbackCategorySupport" | "feedbackCategoryOther" }> = [
  { value: "general", key: "feedbackCategoryGeneral" },
  { value: "bug", key: "feedbackCategoryBug" },
  { value: "feature_request", key: "feedbackCategoryFeature" },
  { value: "support", key: "feedbackCategorySupport" },
  { value: "other", key: "feedbackCategoryOther" },
];

function parseCategory(value: string): FeedbackCategory {
  switch (value) {
    case "general":
    case "bug":
    case "feature_request":
    case "support":
    case "other":
      return value;
    default:
      return "general";
  }
}

export default function FeedbackDialog({ open, onClose, submitFeedback, onSubmitted }: Props) {
  const { t } = useLanguage();
  const [category, setCategory] = useState<FeedbackCategory>("general");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => { if (open) { setCategory("general"); setSubject(""); setMessage(""); setError(""); } }, [open]);
  if (!open) return null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const trimmedSubject = subject.trim();
    const trimmedMessage = message.trim();
    if (trimmedSubject.length < 3) { setError(t("feedbackSubjectError")); return; }
    if (trimmedMessage.length < 10) { setError(t("feedbackMessageError")); return; }
    setPending(true); setError("");
    try {
      const response = await submitFeedback({ category, subject: trimmedSubject, message: trimmedMessage, pagePath: window.location.pathname.slice(0, 1024) });
      onSubmitted?.(response); onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : t("feedbackSubmitError")); }
    finally { setPending(false); }
  }

  return (
    <Dialog kicker={t("feedbackKicker")} title={t("sendFeedback")} closeLabel={t("close")} onClose={() => !pending && onClose()}>
      <form className="space-y-5" onSubmit={(event) => void handleSubmit(event)}>
        <p className="text-sm leading-6 text-ink-muted">{t("feedbackDescription")}</p>
        <Select label={t("feedbackCategory")} value={category} onChange={(event: ChangeEvent<HTMLSelectElement>) => setCategory(parseCategory(event.target.value))}>
          {categories.map(({ value, key }) => <option key={value} value={value}>{t(key)}</option>)}
        </Select>
        <TextInput label={t("feedbackSubject")} value={subject} onChange={(event: ChangeEvent<HTMLInputElement>) => setSubject(event.target.value)} maxLength={160} placeholder={t("feedbackSubjectPlaceholder")} autoComplete="off" required />
        <label className="flex flex-col gap-1.5 w-full text-xs font-bold text-ink tracking-wide" htmlFor="feedback-message">
          {t("feedbackMessage")}
          <textarea id="feedback-message" name="feedback-message" value={message} onChange={(event) => setMessage(event.target.value)} maxLength={5000} minLength={10} rows={6} placeholder={t("feedbackMessagePlaceholder")} className="w-full rounded-xl border border-border bg-surface px-3.5 py-3 text-sm font-normal text-ink transition-[background-color,border-color,color,box-shadow] focus-visible:outline-none focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand-soft" required />
          <span className="font-normal text-ink-muted">{message.length}/5000</span>
        </label>
        {error && <p className="rounded-lg border border-error/20 bg-error-soft px-3 py-2 text-xs font-semibold text-error-text" role="alert">{error}</p>}
        <div className="flex justify-end gap-2.5">
          <button type="button" className="min-h-11 rounded-xl border border-border bg-white px-4 text-sm font-bold text-ink hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" onClick={onClose} disabled={pending}>{t("cancel")}</button>
          <AsyncButton type="submit" pending={pending} pendingLabel={t("submitting")}><Send size={15} aria-hidden="true" /><span>{t("submitFeedback")}</span></AsyncButton>
        </div>
      </form>
    </Dialog>
  );
}

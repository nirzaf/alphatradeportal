import { useEffect, useState } from "react";
import type { SubmitEvent } from "react";
import { AsyncButton, Dialog, useLanguage, useUpdateBlocker } from "@alphatrade/shared";
import type { Confirmation } from "@/api/superAdmin";

export type PrivilegedAction = {
  title: string;
  confirmation: string;
  validationMessage?: (cause: unknown) => string | undefined;
  successMessage?: (result: unknown) => string;
  unknownOutcomeMessage?: string;
  blockRetryAfterUnknown?: boolean;
  securityTargetId?: number;
  versioned?:
    | { kind: "status" | "role"; id: number; value: string }
    | { kind: "bulk"; ids: number[]; value: string };
  run: (input: Confirmation) => Promise<unknown>;
};

export function ReprocessImageEnhancementsDialog({
  onClose,
  onConfirm,
}: {
  onClose: () => void;
  onConfirm: (ids: number[]) => void;
}) {
  const { t } = useLanguage();
  const [rawIds, setRawIds] = useState("");
  const [validationError, setValidationError] = useState("");
  useUpdateBlocker(Boolean(rawIds.trim()), "volatile_work", "image_reprocessing");

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = rawIds
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    const ids = values.map(Number);
    const valid =
      values.length > 0 &&
      values.every(
        (value, index) => /^\d+$/.test(value) && Number.isSafeInteger(ids[index]) && ids[index] > 0,
      );
    const uniqueIds = [...new Set(ids)];
    if (!valid || uniqueIds.length > 100) {
      setValidationError(t("invalidProductIds"));
      return;
    }
    onConfirm(uniqueIds);
  }

  return (
    <Dialog
      kicker={t("superAdminPortal")}
      title={t("reprocessImageEnhancements")}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <form className="space-y-5" onSubmit={submit}>
        <div className="grid gap-1.5">
          <label htmlFor="reprocess-product-ids" className="text-sm font-bold text-ink">
            {t("productIds")}
          </label>
          <input
            id="reprocess-product-ids"
            name="reprocess-product-ids"
            autoComplete="off"
            inputMode="numeric"
            value={rawIds}
            onChange={(event) => {
              setRawIds(event.target.value);
              setValidationError("");
            }}
            placeholder={t("productIdsPlaceholder")}
            aria-describedby="reprocess-product-ids-hint reprocess-product-ids-error"
            aria-invalid={Boolean(validationError)}
            className="min-h-11 w-full rounded-lg border border-border bg-white px-3 text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/20 aria-invalid:border-error"
          />
          <p id="reprocess-product-ids-hint" className="text-xs leading-5 text-ink-muted">
            {t("productIdsHint")}
          </p>
          {validationError && (
            <p
              id="reprocess-product-ids-error"
              className="text-xs font-semibold text-error-text"
              role="alert"
            >
              {validationError}
            </p>
          )}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-lg border border-border bg-white px-4 text-xs font-bold text-ink-muted hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            {t("cancel")}
          </button>
          <AsyncButton type="submit" className="min-h-11">
            {t("continue")}
          </AsyncButton>
        </div>
      </form>
    </Dialog>
  );
}

export function ConfirmationDialog({
  action,
  pending,
  error,
  onClose,
  onConfirm,
  conflict = false,
  retryBlocked = false,
  onReload,
}: {
  action: PrivilegedAction;
  pending: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: (input: Confirmation) => Promise<void>;
  conflict?: boolean;
  retryBlocked?: boolean;
  onReload?: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [versionReview, setVersionReview] = useState(false);
  const [reviewed, setReviewed] = useState(true);
  useUpdateBlocker(
    Boolean(reason.trim() || confirmation.trim()),
    "volatile_work",
    "super_admin_action",
  );
  useEffect(() => {
    if (conflict) {
      setVersionReview(true);
      setReviewed(false);
    }
  }, [conflict]);
  const valid =
    !conflict &&
    !retryBlocked &&
    reviewed &&
    reason.trim().length >= 10 &&
    reason.trim().length <= 500 &&
    confirmation.trim().toLocaleLowerCase() === action.confirmation.toLocaleLowerCase();
  return (
    <Dialog
      kicker={t("superAdminPortal")}
      title={action.title}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (valid)
            void onConfirm({
              reason: reason.trim(),
              confirmation: confirmation.trim(),
            });
        }}
      >
        <p>{t("confirmAction")}</p>
        {error && (
          <p
            className="mb-4 rounded-lg border border-error/20 bg-error-soft px-3 py-2 text-xs font-semibold text-error-text"
            role="alert"
            aria-live="assertive"
          >
            {error}
          </p>
        )}
        <label className="grid gap-1.5 text-sm font-bold text-ink">
          {t("superAdminReason")}
          <textarea
            name="confirmation-reason"
            autoComplete="off"
            minLength={10}
            maxLength={500}
            required
            disabled={pending}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="w-full resize-y rounded-lg border border-border p-2.5 text-ink bg-white focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_var(--color-brand-soft)] focus-visible:outline-none"
          />
        </label>
        <label className="mt-4 grid gap-1.5 text-sm font-bold text-ink">
          {t("typeConfirmation", { phrase: action.confirmation })}
          <input
            name="typed-confirmation"
            autoComplete="off"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            required
            disabled={pending}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            className="w-full h-11 rounded-lg border border-border p-2.5 text-ink bg-white focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_var(--color-brand-soft)] focus-visible:outline-none"
          />
        </label>
        {conflict && onReload && (
          <button
            type="button"
            className="min-h-11 border rounded-lg px-4"
            onClick={() => void onReload()}
          >
            {t("accessReload")}
          </button>
        )}
        {versionReview && (
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5"
              checked={reviewed}
              disabled={conflict}
              onChange={(event) => setReviewed(event.target.checked)}
            />
            {t("accessReview")}
          </label>
        )}
        <div className="flex justify-end gap-2 border-t border-border pt-[15px]">
          <button
            type="button"
            disabled={pending}
            onClick={onClose}
            className="min-h-11 border border-border bg-white text-ink-muted rounded-md px-3.5 py-2.5 text-xs hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-60"
          >
            {t("cancel")}
          </button>
          <AsyncButton
            className="bg-error-soft text-error-text border border-error/20 rounded-md hover:bg-error-soft/80"
            type="submit"
            disabled={!valid}
            pending={pending}
          >
            {t("confirm")}
          </AsyncButton>
        </div>
      </form>
    </Dialog>
  );
}

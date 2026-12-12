import { useId } from "react";
import { useLanguage } from "@alphatrade/shared";

export function isValidActionReason(input: string) {
  const value = input.trim();
  const length = [...value].length;
  return length === 0 || (length >= 10 && length <= 500 && !value.includes("\0"));
}

type Props = {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  errorId?: string;
};

export default function ActionReason({ value, onChange, disabled, errorId }: Props) {
  const { t } = useLanguage();
  const id = useId();
  const invalid = !isValidActionReason(value);
  const hintId = `${id}-hint`;
  return (
    <div className="grid gap-1.5 text-sm text-ink">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <label className="font-semibold" htmlFor={id}>
          {t("promotionReason")}
        </label>
        <span id={hintId} className="text-xs font-medium text-slate-600">
          {t("optional")}
        </span>
      </div>
      <textarea
        id={id}
        value={value}
        disabled={disabled}
        placeholder={t("quickPostReasonHint")}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${hintId} ${errorId ?? id + "-error"}` : hintId}
        rows={2}
        className="min-h-11 w-full resize-y rounded-xl border border-slate-300 px-3 py-2.5 font-normal focus-visible:outline-2 focus-visible:outline-brand aria-invalid:border-red-600"
      />
      {invalid && !errorId && (
        <p id={id + "-error"} className="text-sm text-red-800">
          {t("optionalActionReasonInvalid")}
        </p>
      )}
    </div>
  );
}

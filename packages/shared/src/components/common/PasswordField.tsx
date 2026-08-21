import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Eye, EyeOff } from "lucide-react";
import { useLanguage } from "../../i18n";

type PasswordFieldProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "type"
> & {
  label: ReactNode;
};

type SelectionSnapshot = {
  start: number | null;
  end: number | null;
  direction: "forward" | "backward" | "none" | null;
};

export default function PasswordField({
  label,
  id,
  disabled,
  ...inputProps
}: PasswordFieldProps) {
  const { t } = useLanguage();
  const [visible, setVisible] = useState(false);
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreSelection = useRef<SelectionSnapshot | null>(null);
  const toggleLabel = visible ? t("hidePassword") : t("showPassword");

  useLayoutEffect(() => {
    const selection = restoreSelection.current;
    const input = inputRef.current;
    if (!selection || !input) return;

    function restoreInputSelection(
      target: HTMLInputElement,
      snapshot: SelectionSnapshot,
    ) {
      target.focus({ preventScroll: true });
      if (snapshot.start !== null && snapshot.end !== null) {
        target.setSelectionRange(
          snapshot.start,
          snapshot.end,
          snapshot.direction ?? undefined,
        );
      }
    }

    restoreInputSelection(input, selection);
    const animationFrame = requestAnimationFrame(() => {
      restoreInputSelection(input, selection);
      restoreSelection.current = null;
    });
    return () => cancelAnimationFrame(animationFrame);
  }, [visible]);

  function preserveFocusedInputSelection(
    event: PointerEvent<HTMLButtonElement>,
  ) {
    const input = inputRef.current;
    if (!input || document.activeElement !== input) return;

    restoreSelection.current = {
      start: input.selectionStart,
      end: input.selectionEnd,
      direction: input.selectionDirection,
    };
    event.preventDefault();
  }

  return (
    <div className="passwordField min-w-0 grid gap-2 text-ink text-sm font-bold">
      <label
        className="block text-ink-muted text-[13px] leading-snug"
        htmlFor={inputId}
      >
        {label}
      </label>
      <div className="relative h-12 w-full min-w-0 pr-[52px] flex items-center rounded-xl border border-border bg-white pl-3.5 gap-2.5 text-ink-subtle focus-within:border-brand-dark focus-within:shadow-[0_0_0_3px_rgba(237,28,36,.15)]">
        <input
          ref={inputRef}
          {...inputProps}
          id={inputId}
          disabled={disabled}
          type={visible ? "text" : "password"}
          className="min-w-0 flex-1 border-0 outline-none bg-transparent text-ink text-[13px] focus-visible:outline-none"
        />
        <button
          className="passwordToggle absolute right-0 top-1/2 -translate-y-1/2 size-11 grid place-items-center rounded-lg border-0 bg-transparent text-ink-muted touch-manipulation hover:not-disabled:bg-surface-muted hover:not-disabled:text-ink aria-pressed:bg-surface-muted aria-pressed:text-ink focus-visible:outline-3 focus-visible:outline-brand/25 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45"
          type="button"
          aria-controls={inputId}
          aria-label={toggleLabel}
          aria-pressed={visible}
          title={toggleLabel}
          disabled={disabled}
          onPointerDown={preserveFocusedInputSelection}
          onClick={() => setVisible((current) => !current)}
        >
          {visible ? (
            <EyeOff size={20} aria-hidden="true" />
          ) : (
            <Eye size={20} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}

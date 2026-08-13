import { useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useLanguage } from "../../i18n";

type PasswordFieldProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & {
  label: ReactNode;
};

type SelectionSnapshot = {
  start: number | null;
  end: number | null;
  direction: "forward" | "backward" | "none" | null;
};

export default function PasswordField({ label, id, disabled, ...inputProps }: PasswordFieldProps) {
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

    function restoreInputSelection(target: HTMLInputElement, snapshot: SelectionSnapshot) {
      target.focus({ preventScroll: true });
      if (snapshot.start !== null && snapshot.end !== null) {
        target.setSelectionRange(snapshot.start, snapshot.end, snapshot.direction ?? undefined);
      }
    }

    restoreInputSelection(input, selection);
    const animationFrame = requestAnimationFrame(() => {
      restoreInputSelection(input, selection);
      restoreSelection.current = null;
    });
    return () => cancelAnimationFrame(animationFrame);
  }, [visible]);

  function preserveFocusedInputSelection(event: PointerEvent<HTMLButtonElement>) {
    const input = inputRef.current;
    if (!input || document.activeElement !== input) return;

    restoreSelection.current = {
      start: input.selectionStart,
      end: input.selectionEnd,
      direction: input.selectionDirection,
    };
    event.preventDefault();
  }

  return <div className="passwordControl">
    <label className="passwordLabel" htmlFor={inputId}>{label}</label>
    <div className="loginInput passwordField">
      <input ref={inputRef} {...inputProps} id={inputId} disabled={disabled} type={visible ? "text" : "password"} />
      <button
        className="passwordToggle"
        type="button"
        aria-controls={inputId}
        aria-label={toggleLabel}
        aria-pressed={visible}
        title={toggleLabel}
        disabled={disabled}
        onPointerDown={preserveFocusedInputSelection}
        onClick={() => setVisible(current => !current)}
      >
        {visible ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
      </button>
    </div>
  </div>;
}

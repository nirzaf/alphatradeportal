import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import IconButton from "./IconButton";

type DialogProps = {
  title: string;
  kicker?: string;
  closeLabel: string;
  onClose: () => void;
  children: React.ReactNode;
  variant?: "modal" | "drawer";
  className?: string;
};

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex=\"-1\"])",
].join(",");

export default function Dialog({ title, kicker, closeLabel, onClose, children, variant = "modal", className = "" }: DialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    previousFocus.current = document.activeElement as HTMLElement | null;
    const frame = window.requestAnimationFrame(() => dialogRef.current?.focus());
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      previousFocus.current?.focus();
    };
  }, []);

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;

    const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? []);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const surfaceClass = variant === "drawer" ? "cartDrawer dialogDrawer" : "productModal dialogSurface";

  return (
    <>
      <div className="scrim" onMouseDown={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        className={`${surfaceClass} ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onMouseDown={event => event.stopPropagation()}
      >
        <div className="drawerHead">
          <div>
            {kicker && <span>{kicker}</span>}
            <h2 id={titleId}>{title}</h2>
          </div>
          <IconButton className="dialogCloseButton" label={closeLabel} icon={<X />} onClick={onClose} />
        </div>
        <div className={variant === "drawer" ? "dialogDrawerBody" : "dialogBody"}>{children}</div>
      </div>
    </>
  );
}

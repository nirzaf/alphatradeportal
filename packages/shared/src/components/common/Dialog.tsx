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

  const surfaceClass = variant === "drawer"
    ? "fixed right-0 top-0 bottom-0 w-full max-w-[440px] bg-white z-[41] flex flex-col shadow-drawer overscroll-contain max-h-dvh overflow-auto"
    : "fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-[42] w-[min(520px,calc(100%-30px))] rounded-[13px] bg-white shadow-modal overflow-hidden max-h-[min(90dvh,760px)] overscroll-contain";

  return (
    <>
      <div className="fixed inset-0 bg-[rgba(6,15,34,.48)] z-40 backdrop-blur-xs" onMouseDown={onClose} aria-hidden="true" />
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
        <div className="flex items-center justify-between gap-2.5 px-6 py-6 border-b border-border bg-gradient-to-r from-white to-[#fff8f8]">
          <div>
            {kicker && <span className="block text-[9px] tracking-[0.16em] text-brand font-extrabold">{kicker}</span>}
            <h2 id={titleId} className="font-display font-extrabold text-[23px] mt-1">{title}</h2>
          </div>
          <IconButton className="rounded-full bg-[#f3f5f8] text-ink hover:bg-brand-soft hover:text-brand-dark" label={closeLabel} icon={<X />} onClick={onClose} />
        </div>
        <div className={variant === "drawer" ? "flex flex-1 min-h-0 flex-col overflow-hidden" : "p-6 grid gap-[18px] overflow-auto"}>{children}</div>
      </div>
    </>
  );
}

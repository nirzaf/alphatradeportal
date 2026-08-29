import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import IconButton from "./IconButton";
import { cn } from "../../utils/cn";

type DialogProps = {
  title: string;
  kicker?: string;
  closeLabel: string;
  onClose: () => void;
  children: React.ReactNode;
  variant?: "modal" | "drawer";
  className?: string;
  contentClassName?: string;
  overlayClassName?: string;
  headerActions?: React.ReactNode;
};

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export default function Dialog({
  title,
  kicker,
  closeLabel,
  onClose,
  children,
  variant = "modal",
  className = "",
  contentClassName = "",
  overlayClassName = "",
  headerActions,
}: DialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    previousFocus.current = document.activeElement as HTMLElement | null;
    const frame = window.requestAnimationFrame(() => {
      // Do not steal focus if the user or an automation client has already
      // moved focus into the newly opened dialog before the initial-focus
      // frame runs.
      if (!dialogRef.current?.contains(document.activeElement)) {
        dialogRef.current?.focus();
      }
    });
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

    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? [],
    );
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

  const defaultSurfaceClass =
    variant === "drawer"
      ? "fixed right-0 top-0 bottom-0 w-full max-w-[440px] bg-white z-[41] flex flex-col shadow-drawer overscroll-contain max-h-dvh overflow-hidden pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]"
      : "fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-[42] w-[min(560px,calc(100%-30px))] rounded-2xl bg-white shadow-modal overflow-hidden max-h-[min(90dvh,820px)] flex flex-col overscroll-contain";

  return (
    <>
      <div
        data-feedback-exclude
        className={cn(
          "fixed inset-0 bg-[rgba(6,15,34,.52)] z-40 backdrop-blur-xs transition-opacity",
          overlayClassName,
        )}
        onMouseDown={onClose}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        className={cn(defaultSurfaceClass, className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onMouseDown={(event) => event.stopPropagation()}
        data-feedback-exclude
      >
        <div className="flex items-center justify-between gap-3 px-6 py-4.5 border-b border-slate-200 bg-gradient-to-r from-white via-white to-red-50/30 shrink-0">
          <div className="min-w-0 flex-1">
            {kicker && (
              <span className="block text-[10px] tracking-[0.14em] text-brand font-extrabold uppercase mb-0.5">
                {kicker}
              </span>
            )}
            <h2
              id={titleId}
              className="font-display font-extrabold text-xl text-slate-900 leading-tight truncate"
            >
              {title}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerActions}
            <IconButton
              className="rounded-full bg-slate-100 text-slate-700 hover:bg-brand-soft hover:text-brand-dark transition-colors"
              label={closeLabel}
              icon={<X size={18} />}
              onClick={onClose}
            />
          </div>
        </div>
        <div
          className={cn(
            variant === "drawer"
              ? "flex flex-1 min-h-0 flex-col overflow-y-auto"
              : "p-6 overflow-y-auto flex-1 min-h-0 space-y-6",
            contentClassName,
          )}
        >
          {children}
        </div>
      </div>
    </>
  );
}

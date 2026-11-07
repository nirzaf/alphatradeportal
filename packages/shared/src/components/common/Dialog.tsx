import { useId, useLayoutEffect, useRef, type RefObject } from "react";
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

const dialogStack: HTMLElement[] = [];
let previousBodyOverflow: string | null = null;

function isActuallyDisabled(element: HTMLElement): boolean {
  return element.matches(":disabled") || Boolean(element.closest("fieldset[disabled]"));
}

function isHiddenFromInteraction(element: HTMLElement): boolean {
  if (
    element.hidden ||
    element.getAttribute("aria-hidden") === "true" ||
    element.closest('[hidden], [inert], [aria-hidden="true"]')
  ) {
    return true;
  }
  if (element instanceof HTMLInputElement && element.type === "hidden") return true;
  if (typeof window === "undefined") return false;
  const styles = window.getComputedStyle(element);
  return styles.display === "none" || styles.visibility === "hidden";
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      element.tabIndex >= 0 && !isActuallyDisabled(element) && !isHiddenFromInteraction(element),
  );
}

export function useModalFocus(
  dialogRef: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
  overlayRef?: RefObject<HTMLElement | null>,
) {
  const previousFocus = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const parentDialog = dialogStack[dialogStack.length - 1];
    const overlay = overlayRef?.current;
    const previousZIndex = dialog.style.zIndex;
    const previousOverlayZIndex = overlay?.style.zIndex ?? "";
    const surfaceLayer = Number.parseInt(window.getComputedStyle(dialog).zIndex, 10) || 42;
    const parentLayer = parentDialog
      ? Number.parseInt(window.getComputedStyle(parentDialog).zIndex, 10) || 42
      : 0;
    const overlayLayer = overlay
      ? Number.parseInt(window.getComputedStyle(overlay).zIndex, 10) || 40
      : 0;
    const layer = Math.max(surfaceLayer, overlayLayer + 1, parentLayer + 2);
    dialog.style.zIndex = String(layer);
    if (overlay) overlay.style.zIndex = String(layer - 1);

    function handleKeyDown(event: KeyboardEvent) {
      if (dialogStack[dialogStack.length - 1] !== dialogRef.current) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const surface = dialogRef.current;
      const focusable = surface ? getFocusableElements(surface) : [];
      if (!focusable.length) {
        event.preventDefault();
        surface?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (document.activeElement === surface || !surface?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        event.stopPropagation();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        event.stopPropagation();
        first.focus();
      }
    }

    previousFocus.current = document.activeElement as HTMLElement | null;
    dialogStack.push(dialog);
    if (dialogStack.length === 1) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }

    const frame = window.requestAnimationFrame(() => {
      // Do not steal focus if the user or an automation client has already
      // moved focus into the newly opened dialog before the initial-focus
      // frame runs.
      if (
        dialogStack[dialogStack.length - 1] === dialog &&
        !dialog.contains(document.activeElement)
      ) {
        dialog.focus();
      }
    });

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      window.cancelAnimationFrame(frame);
      dialog.style.zIndex = previousZIndex;
      if (overlay) overlay.style.zIndex = previousOverlayZIndex;
      const stackIndex = dialogStack.indexOf(dialog);
      if (stackIndex >= 0) dialogStack.splice(stackIndex, 1);
      if (dialogStack.length === 0) {
        document.body.style.overflow = previousBodyOverflow ?? "";
        previousBodyOverflow = null;
      }

      const activeElement = document.activeElement;
      const focusMovedOutside =
        activeElement instanceof HTMLElement &&
        activeElement.isConnected &&
        activeElement !== document.body &&
        !dialog.contains(activeElement);
      if (focusMovedOutside) return;

      const parentDialog = dialogStack[dialogStack.length - 1];
      const restoreTarget = previousFocus.current;
      if (parentDialog) {
        if (restoreTarget?.isConnected && parentDialog.contains(restoreTarget)) {
          restoreTarget.focus();
        } else {
          (getFocusableElements(parentDialog)[0] ?? parentDialog).focus();
        }
      } else if (restoreTarget?.isConnected) {
        restoreTarget.focus();
      }
    };
  }, [dialogRef, open, overlayRef]);
}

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
  const overlayRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModalFocus(dialogRef, true, onClose, overlayRef);

  const defaultSurfaceClass =
    variant === "drawer"
      ? "fixed right-0 top-0 bottom-0 w-full max-w-[440px] bg-white z-[41] flex flex-col shadow-drawer overscroll-contain max-h-dvh overflow-hidden pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]"
      : "fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-[42] w-[min(560px,calc(100%-30px))] rounded-2xl bg-white shadow-modal overflow-hidden max-h-[min(90dvh,820px)] flex flex-col overscroll-contain";

  return (
    <>
      <div
        ref={overlayRef}
        data-feedback-exclude
        className={cn(
          "fixed inset-0 bg-[rgba(6,15,34,.52)] z-40 backdrop-blur-xs transition-opacity",
          overlayClassName,
        )}
        onMouseDown={(event) => {
          // Keep the browser's default pointer focus from overriding restoration
          // after this backdrop is removed by the close handler.
          event.preventDefault();
          if (dialogStack[dialogStack.length - 1] === dialogRef.current) onClose();
        }}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        className={cn(defaultSurfaceClass, className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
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
              className="font-display font-extrabold text-xl text-slate-900 leading-tight break-words"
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

import { createPortal } from "react-dom";
import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactElement,
} from "react";

type TooltipChildProps = { "aria-describedby"?: string };

type TooltipProps = {
  label: string;
  children: ReactElement<TooltipChildProps>;
  disabled?: boolean;
};

type TooltipPlacement = "top" | "bottom";

type TooltipPosition = {
  left: number;
  top: number;
  placement: TooltipPlacement;
};

const VIEWPORT_PADDING = 12;
const TOOLTIP_GAP = 8;

/**
 * A small, accessible tooltip wrapper for compact controls.
 * The label is announced through aria-describedby and shown on hover/focus;
 * callers should still provide a complete accessible name on the control.
 */
export default function Tooltip({
  label,
  children,
  disabled = false,
}: TooltipProps) {
  const generatedId = useId().replace(/:/g, "");
  const tooltipId = `tooltip-${generatedId}`;
  const anchorRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [position, setPosition] = useState<TooltipPosition>({
    left: VIEWPORT_PADDING,
    top: VIEWPORT_PADDING,
    placement: "top",
  });
  const existingDescription = children.props["aria-describedby"];
  const describedBy = disabled
    ? existingDescription
    : [existingDescription, tooltipId].filter(Boolean).join(" ");
  const child = describedBy
    ? cloneElement(children, { "aria-describedby": describedBy })
    : children;

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    const tooltip = tooltipRef.current;
    if (disabled || !visible || !anchor || !tooltip) return;

    const anchorRect = anchor.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const maximumLeft = Math.max(
      VIEWPORT_PADDING,
      viewportWidth - tooltipRect.width - VIEWPORT_PADDING,
    );
    const centeredLeft =
      anchorRect.left + anchorRect.width / 2 - tooltipRect.width / 2;
    const left = Math.min(
      Math.max(centeredLeft, VIEWPORT_PADDING),
      maximumLeft,
    );
    const topCandidate = anchorRect.top - tooltipRect.height - TOOLTIP_GAP;
    const bottomCandidate = anchorRect.bottom + TOOLTIP_GAP;
    const hasRoomAbove = topCandidate >= VIEWPORT_PADDING;
    const hasRoomBelow =
      bottomCandidate + tooltipRect.height <= viewportHeight - VIEWPORT_PADDING;
    const placement: TooltipPlacement =
      hasRoomAbove || !hasRoomBelow ? "top" : "bottom";
    const unclampedTop = placement === "top" ? topCandidate : bottomCandidate;
    const maximumTop = Math.max(
      VIEWPORT_PADDING,
      viewportHeight - tooltipRect.height - VIEWPORT_PADDING,
    );
    const top = Math.min(Math.max(unclampedTop, VIEWPORT_PADDING), maximumTop);

    setPosition((current) =>
      current.left === left &&
      current.top === top &&
      current.placement === placement
        ? current
        : { left, top, placement },
    );
  }, [disabled, visible]);

  useLayoutEffect(() => {
    updatePosition();
  }, [label, updatePosition]);

  useEffect(() => {
    if (disabled) {
      setVisible(false);
      return undefined;
    }
    if (!visible) return undefined;

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [disabled, updatePosition, visible]);

  const isTouchRef = useRef(false);
  const showTooltip = () => {
    if (isTouchRef.current) return;
    setVisible(true);
  };
  const hideTooltip = () => setVisible(false);
  const handleTouchStart = () => {
    isTouchRef.current = true;
    hideTooltip();
  };
  const handleTouchEnd = () => {
    window.setTimeout(() => {
      isTouchRef.current = false;
    }, 500);
  };
  const handleBlur = (event: FocusEvent<HTMLSpanElement>) => {
    const nextTarget = event.relatedTarget;
    if (!nextTarget || !event.currentTarget.contains(nextTarget)) hideTooltip();
  };
  const handleMouseLeave = (_event: MouseEvent<HTMLSpanElement>) =>
    hideTooltip();

  const tooltip =
    !disabled && typeof document !== "undefined"
      ? createPortal(
          <span
            ref={tooltipRef}
            id={tooltipId}
            className="fixed z-[1000] w-max max-w-[min(260px,calc(100vw-24px))] px-2.5 py-1.5 border border-ink/15 rounded-lg bg-ink text-white text-[11px] font-bold leading-[1.35] text-center whitespace-normal pointer-events-none transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] max-md:!hidden [@media(hover:none)]:!hidden [@media(pointer:coarse)]:!hidden data-[visible=true]:opacity-100 data-[visible=true]:visible data-[visible=true]:translate-y-0 opacity-0 invisible translate-y-1 data-[placement=bottom]:-translate-y-1 data-[placement=bottom][data-visible=true]:translate-y-0"
            role="tooltip"
            data-visible={visible ? "true" : "false"}
            data-placement={position.placement}
            style={{ left: `${position.left}px`, top: `${position.top}px` }}
          >
            {label}
          </span>,
          document.body,
        )
      : null;

  return (
    <span
      ref={anchorRef}
      className="relative inline-flex align-middle max-w-full"
      onMouseEnter={showTooltip}
      onMouseLeave={handleMouseLeave}
      onFocusCapture={showTooltip}
      onBlurCapture={handleBlur}
      onTouchStartCapture={handleTouchStart}
      onTouchEndCapture={handleTouchEnd}
    >
      {child}
      {tooltip}
    </span>
  );
}

export type { TooltipProps };

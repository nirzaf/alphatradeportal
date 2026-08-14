import { cloneElement, useId, type ReactElement } from "react";

type TooltipChildProps = { "aria-describedby"?: string };

type TooltipProps = {
  label: string;
  children: ReactElement<TooltipChildProps>;
  disabled?: boolean;
};

/**
 * A small, accessible tooltip wrapper for compact controls.
 * The label is announced through aria-describedby and shown on hover/focus;
 * callers should still provide a complete accessible name on the control.
 */
export default function Tooltip({ label, children, disabled = false }: TooltipProps) {
  const generatedId = useId().replace(/:/g, "");
  const tooltipId = `tooltip-${generatedId}`;
  const existingDescription = children.props["aria-describedby"];
  const describedBy = disabled ? existingDescription : [existingDescription, tooltipId].filter(Boolean).join(" ");
  const child = describedBy ? cloneElement(children, { "aria-describedby": describedBy }) : children;

  return (
    <span className={`uiTooltip${disabled ? " isDisabled" : ""}`}>
      {child}
      {!disabled && <span id={tooltipId} className="uiTooltipBubble" role="tooltip">{label}</span>}
    </span>
  );
}

export type { TooltipProps };

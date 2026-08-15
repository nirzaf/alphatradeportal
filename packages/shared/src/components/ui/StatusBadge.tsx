import React from "react";
import { cn } from "../../utils/cn";

export type StatusVariant = "ok" | "low" | "empty" | "info" | "neutral";

export interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  status: StatusVariant;
  dot?: boolean;
  label?: string;
}

export function StatusBadge({
  status,
  dot = true,
  label,
  children,
  className,
  ...props
}: StatusBadgeProps) {
  const variantStyles = {
    ok: "bg-success-soft text-success-text border-success/20",
    low: "bg-warning-soft text-warning-text border-warning/20",
    empty: "bg-error-soft text-error-text border-error/20",
    info: "bg-brand-soft text-brand-dark border-brand/20",
    neutral: "bg-surface-muted text-ink-muted border-border",
  };

  const dotStyles = {
    ok: "bg-success",
    low: "bg-warning",
    empty: "bg-error",
    info: "bg-brand",
    neutral: "bg-ink-muted",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-full border tracking-wide select-none",
        variantStyles[status],
        className
      )}
      {...props}
    >
      {dot && (
        <span
          className={cn("size-1.5 rounded-full shrink-0", dotStyles[status])}
          aria-hidden="true"
        />
      )}
      <span>{label || children}</span>
    </span>
  );
}

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "brand" | "success" | "warning" | "error" | "neutral" | "sale";
}

export function Badge({
  variant = "brand",
  children,
  className,
  ...props
}: BadgeProps) {
  const variantStyles = {
    brand: "bg-brand-soft text-brand-dark border-brand/20",
    success: "bg-success-soft text-success-text border-success/20",
    warning: "bg-warning-soft text-warning-text border-warning/20",
    error: "bg-error-soft text-error-text border-error/20",
    neutral: "bg-surface-muted text-ink-muted border-border",
    sale: "bg-amber-50 text-amber-800 border-amber-200",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wider rounded-md border select-none",
        variantStyles[variant],
        className
      )}
      {...props}
    >
      {children}
    </span>
  );
}

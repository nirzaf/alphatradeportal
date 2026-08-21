import React, { forwardRef } from "react";
import { cn } from "../../utils/cn";
import { Loader2 } from "lucide-react";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "outline" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = "primary",
      size = "md",
      loading = false,
      disabled,
      children,
      leftIcon,
      rightIcon,
      type = "button",
      ...props
    },
    ref
  ) => {
    const baseStyles =
      "inline-flex items-center justify-center font-display font-bold tracking-tight rounded-xl transition-[background-color,border-color,color,opacity,box-shadow,transform] duration-200 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer select-none active:scale-[0.98]";

    const variantStyles = {
      primary:
        "bg-brand text-white hover:bg-brand-dark focus-visible:ring-brand shadow-sm hover:shadow active:bg-brand-dark",
      secondary:
        "bg-surface text-ink border border-border hover:bg-surface-subtle hover:border-border-dark focus-visible:ring-brand shadow-sm",
      outline:
        "bg-transparent text-ink border border-border hover:bg-surface-subtle hover:border-border-dark focus-visible:ring-brand",
      ghost:
        "bg-transparent text-ink hover:bg-surface-subtle focus-visible:ring-brand",
      danger:
        "bg-error text-white hover:bg-error-dark focus-visible:ring-error shadow-sm",
    };

    const sizeStyles = {
      sm: "min-h-[36px] px-3 py-1.5 text-xs gap-1.5",
      md: "min-h-[44px] px-4 py-2 text-sm gap-2",
      lg: "min-h-[50px] px-6 py-2.5 text-base gap-2.5",
    };

    const isDisabled = disabled || loading;

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading}
        className={cn(baseStyles, variantStyles[variant], sizeStyles[size], className)}
        {...props}
      >
        {loading ? (
          <Loader2 className="size-4 animate-spin shrink-0" aria-hidden="true" />
        ) : (
          leftIcon
        )}
        <span>{children}</span>
        {!loading && rightIcon}
      </button>
    );
  }
);

Button.displayName = "Button";

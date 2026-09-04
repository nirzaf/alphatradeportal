import React, { useId } from "react";
import { cn } from "../../utils/cn";

export type TextInputProps = React.ComponentPropsWithRef<"input"> & {
  label?: string;
  error?: string;
  helperText?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
};

export function TextInput({
  className,
  label,
  error,
  helperText,
  leftIcon,
  rightIcon,
  id,
  ref,
  ...props
}: TextInputProps) {
  const generatedId = useId().replace(/:/g, "");
  const inputId = id || `text-input-${generatedId}`;
  const descriptionId = error ? `${inputId}-error` : helperText ? `${inputId}-hint` : undefined;
  const describedBy = Array.from(
    new Set(
      [props["aria-describedby"], descriptionId]
        .filter(Boolean)
        .flatMap((value) => value?.split(/\s+/) ?? []),
    ),
  ).join(" ");

  return (
    <div className="flex flex-col gap-1.5 w-full">
      {label && (
        <label htmlFor={inputId} className="text-xs font-bold text-ink font-sans tracking-wide">
          {label}
        </label>
      )}
      <div className="relative flex items-center w-full">
        {leftIcon && (
          <div className="absolute left-3.5 flex items-center pointer-events-none text-ink-muted">
            {leftIcon}
          </div>
        )}
        <input
          ref={ref}
          id={inputId}
          aria-invalid={Boolean(error)}
          className={cn(
            "w-full min-h-[44px] px-3.5 py-2 text-sm text-ink bg-surface border border-border rounded-xl transition-[background-color,border-color,color,box-shadow] duration-200",
            "placeholder:text-ink-subtle focus-visible:outline-none focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand-soft",
            "disabled:bg-surface-muted disabled:text-ink-subtle disabled:cursor-not-allowed",
            leftIcon && "pl-10",
            rightIcon && "pr-10",
            error && "border-error focus-visible:border-error focus-visible:ring-error-soft",
            className,
          )}
          {...props}
          aria-describedby={describedBy || undefined}
        />
        {rightIcon && (
          <div className="absolute right-3.5 flex items-center text-ink-muted">{rightIcon}</div>
        )}
      </div>
      {error && (
        <p id={`${inputId}-error`} className="text-xs text-error font-medium">
          {error}
        </p>
      )}
      {helperText && !error && (
        <p id={`${inputId}-hint`} className="text-xs text-ink-muted">
          {helperText}
        </p>
      )}
    </div>
  );
}

TextInput.displayName = "TextInput";

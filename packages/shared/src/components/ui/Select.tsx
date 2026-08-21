import React, { forwardRef } from "react";
import { cn } from "../../utils/cn";
import { ChevronDown } from "lucide-react";

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  helperText?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, label, error, helperText, children, id, ...props }, ref) => {
    const selectId = id || (label ? label.toLowerCase().replace(/\s+/g, "-") : undefined);

    return (
      <div className="flex flex-col gap-1.5 w-full">
        {label && (
          <label htmlFor={selectId} className="text-xs font-bold text-ink font-sans tracking-wide">
            {label}
          </label>
        )}
        <div className="relative flex items-center w-full">
          <select
            ref={ref}
            id={selectId}
            aria-invalid={Boolean(error)}
            className={cn(
              "w-full min-h-[44px] pl-3.5 pr-10 py-2 text-sm text-ink bg-surface border border-border rounded-xl appearance-none transition-[background-color,border-color,color,box-shadow] duration-200 cursor-pointer",
              "focus-visible:outline-none focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand-soft",
              "disabled:bg-surface-muted disabled:text-ink-subtle disabled:cursor-not-allowed",
              error && "border-error focus:border-error focus:ring-error-soft",
              className
            )}
            {...props}
          >
            {children}
          </select>
          <div className="absolute right-3.5 flex items-center pointer-events-none text-ink-muted">
            <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
          </div>
        </div>
        {error && <p className="text-xs text-error font-medium">{error}</p>}
        {helperText && !error && <p className="text-xs text-ink-muted">{helperText}</p>}
      </div>
    );
  }
);

Select.displayName = "Select";

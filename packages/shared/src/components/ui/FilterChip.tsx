import React from "react";
import { cn } from "../../utils/cn";
import { X } from "lucide-react";
import { useLanguage } from "../../i18n";

export interface FilterChipProps {
  label: string;
  onRemove: () => void;
  removeAriaLabel?: string;
  className?: string;
}

export function FilterChip({
  label,
  onRemove,
  removeAriaLabel,
  className,
}: FilterChipProps) {
  const { t } = useLanguage();
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 text-xs font-bold text-brand-dark bg-brand-soft border border-brand/20 rounded-full select-none",
        className
      )}
    >
      <span>{label}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={removeAriaLabel ?? t("removeFilter", { label })}
        className="relative size-11 -mr-2 rounded-full bg-brand/10 hover:bg-brand hover:text-white flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <X className="size-3" aria-hidden="true" />
      </button>
    </span>
  );
}

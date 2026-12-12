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

export function FilterChip({ label, onRemove, removeAriaLabel, className }: FilterChipProps) {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={removeAriaLabel ?? t("removeFilter", { label })}
      className={cn(
        "inline-flex min-h-11 min-w-0 max-w-full cursor-pointer select-none items-center gap-2 rounded-full border border-brand/20 bg-brand-soft px-3 py-1.5 text-left text-xs font-bold text-brand-dark hover:border-brand/50 focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-colors",
        className,
      )}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      <X className="size-4 shrink-0" aria-hidden="true" />
    </button>
  );
}

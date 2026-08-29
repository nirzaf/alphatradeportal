import React, { useState, useEffect } from "react";
import { cn } from "../../utils/cn";
import { Minus, Plus } from "lucide-react";

export interface QuantityStepperProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  onChange: (nextValue: number) => void;
  decreaseLabel?: string;
  increaseLabel?: string;
  inputAriaLabel?: string;
  name?: string;
  className?: string;
}

export function QuantityStepper({
  value,
  min = 1,
  max,
  step = 1,
  disabled = false,
  onChange,
  decreaseLabel = "Decrease quantity",
  increaseLabel = "Increase quantity",
  inputAriaLabel = "Quantity",
  name,
  className,
}: QuantityStepperProps) {
  const [typedValue, setTypedValue] = useState<string>(String(value));

  useEffect(() => {
    setTypedValue(String(value));
  }, [value]);

  const handleDecrease = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = Math.max(min, value - step);
    onChange(next);
  };

  const handleIncrease = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = max !== undefined ? Math.min(max, value + step) : value + step;
    onChange(next);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setTypedValue(raw);
    if (raw === "") return;
    const parsed = parseInt(raw, 10);
    if (!isNaN(parsed) && parsed >= min) {
      if (max === undefined || parsed <= max) {
        onChange(parsed);
      }
    }
  };

  const handleBlur = () => {
    const parsed = parseInt(typedValue, 10);
    if (isNaN(parsed) || parsed < min) {
      setTypedValue(String(min));
      onChange(min);
    } else if (max !== undefined && parsed > max) {
      setTypedValue(String(max));
      onChange(max);
    } else {
      setTypedValue(String(parsed));
      onChange(parsed);
    }
  };

  const canDecrease = !disabled && value > min;
  const canIncrease = !disabled && (max === undefined || value < max);

  return (
    <div
      role="group"
      aria-label={inputAriaLabel}
      className={cn(
        "inline-flex items-center border border-border rounded-xl overflow-hidden bg-surface shadow-xs transition-colors",
        disabled && "opacity-60 cursor-not-allowed",
        className,
      )}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        disabled={!canDecrease}
        onClick={handleDecrease}
        aria-label={decreaseLabel}
        className="size-11 flex items-center justify-center bg-surface-subtle hover:bg-surface-muted active:bg-border text-ink disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:z-10"
      >
        <Minus className="size-4" aria-hidden="true" />
      </button>

      <input
        type="text"
        name={name}
        inputMode="numeric"
        pattern="[0-9]*"
        disabled={disabled}
        aria-label={inputAriaLabel}
        value={typedValue}
        onChange={handleInputChange}
        onBlur={handleBlur}
        className="w-14 h-11 text-center font-display font-bold text-sm text-ink bg-surface border-x border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:z-10 disabled:bg-surface-muted"
      />

      <button
        type="button"
        disabled={!canIncrease}
        onClick={handleIncrease}
        aria-label={increaseLabel}
        className="size-11 flex items-center justify-center bg-surface-subtle hover:bg-surface-muted active:bg-border text-ink disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:z-10"
      >
        <Plus className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

import { useEffect, useId, useRef } from "react";

export type SegmentedOtpInputProps = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  label: string;
  autoComplete?: string;
};

const OTP_LENGTH = 6;

function onlyDigits(value: string) {
  return value.replace(/\D/g, "").slice(0, OTP_LENGTH);
}

export default function SegmentedOtpInput({
  value,
  onChange,
  disabled = false,
  invalid = false,
  label,
  autoComplete = "one-time-code",
}: SegmentedOtpInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const labelId = useId();
  const digits = Array.from({ length: OTP_LENGTH }, (_, index) => value[index] ?? "");

  useEffect(() => {
    if (value.length === OTP_LENGTH) return;
    const firstEmptyIndex = digits.findIndex(digit => !digit);
    if (firstEmptyIndex >= 0) inputRefs.current[firstEmptyIndex]?.focus();
  }, [value, digits]);

  function updateAt(index: number, nextValue: string) {
    const inserted = onlyDigits(nextValue);
    if (!inserted) {
      const nextDigits = [...digits];
      nextDigits[index] = "";
      onChange(nextDigits.join(""));
      return;
    }

    const nextDigits = [...digits];
    inserted.split("").forEach((digit, offset) => {
      if (index + offset < OTP_LENGTH) nextDigits[index + offset] = digit;
    });
    const nextOtp = nextDigits.join("");
    onChange(nextOtp);
    inputRefs.current[Math.min(index + inserted.length, OTP_LENGTH - 1)]?.focus();
  }

  function handleKeyDown(index: number, event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !digits[index] && index > 0) {
      event.preventDefault();
      const nextDigits = [...digits];
      nextDigits[index - 1] = "";
      onChange(nextDigits.join(""));
      inputRefs.current[index - 1]?.focus();
    }
    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      inputRefs.current[index - 1]?.focus();
    }
    if (event.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      event.preventDefault();
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handlePaste(index: number, event: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = onlyDigits(event.clipboardData.getData("text"));
    if (!pasted) return;
    event.preventDefault();
    updateAt(index, pasted);
  }

  return (
    <fieldset className="buyerOtpField" disabled={disabled} aria-invalid={invalid || undefined}>
      <legend id={labelId}>{label}</legend>
      <div className="buyerOtpInputs" data-label-id={labelId}>
        {digits.map((digit, index) => (
          <input
            key={index}
            ref={element => { inputRefs.current[index] = element; }}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={OTP_LENGTH}
            value={digit}
            onChange={event => updateAt(index, event.target.value)}
            onKeyDown={event => handleKeyDown(index, event)}
            onPaste={event => handlePaste(index, event)}
            aria-label={index === 0 ? label : `${label} ${index + 1}`}
            aria-invalid={invalid || undefined}
            autoComplete={index === 0 ? autoComplete : "off"}
            disabled={disabled}
          />
        ))}
      </div>
    </fieldset>
  );
}

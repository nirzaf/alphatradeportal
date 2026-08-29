import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import SegmentedOtpInput from "@/components/auth/SegmentedOtpInput";

function Harness({ disabled = false, invalid = false }: { disabled?: boolean; invalid?: boolean }) {
  const [value, setValue] = useState("");
  return (
    <SegmentedOtpInput
      label="Verification code"
      value={value}
      onChange={setValue}
      disabled={disabled}
      invalid={invalid}
    />
  );
}

describe("SegmentedOtpInput", () => {
  afterEach(cleanup);
  it("renders six labeled numeric inputs and advances through typed digits", () => {
    render(<Harness />);
    const inputs = screen.getAllByRole<HTMLInputElement>("textbox");
    expect(inputs).toHaveLength(6);
    expect(inputs[0].getAttribute("inputmode")).toBe("numeric");
    fireEvent.change(inputs[0], { target: { value: "8" } });
    expect(inputs[0].value).toBe("8");
    expect(document.activeElement).toBe(inputs[1]);
  });

  it("distributes pasted verification codes and supports backspace navigation", () => {
    render(<Harness />);
    const inputs = screen.getAllByRole<HTMLInputElement>("textbox");
    fireEvent.paste(inputs[0], { clipboardData: { getData: () => "123456" } });
    expect(inputs.map((input) => input.value).join("")).toBe("123456");
    fireEvent.change(inputs[5], { target: { value: "" } });
    fireEvent.keyDown(screen.getAllByRole<HTMLInputElement>("textbox")[5], { key: "Backspace" });
    expect(document.activeElement).toBe(screen.getAllByRole<HTMLInputElement>("textbox")[4]);
  });

  it("exposes invalid and disabled state without losing labels", () => {
    render(<Harness disabled invalid />);
    const input = screen.getByLabelText("Verification code");
    expect(input).toHaveProperty("disabled", true);
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });
});
